import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { db, nowIso } from '../db.ts';
import { me, requireUser } from '../auth.ts';
import { MAX_UPLOAD_BYTES } from '../config.ts';
import { HttpError, badRequest, bodyOf, forbidden, notFound, num, str } from '../http.ts';
import { analyzeModel, detectFormat, extensionFor } from '../analysis/index.ts';
import { uploadDir } from '../repo.ts';
import { layersFile, platesWithLayers } from '../layers.ts';
import { slicedFilePath } from '../slicer/index.ts';
import { getMakerWorldModel, imageType, makerWorldAnalysis, parseMakerWorldLink, saveMakerWorldImage } from '../makerworld.ts';
import { DRAFT_DAYS } from '../../shared/presets.ts';
import type { DraftSummary, ModelAnalysis, ModelFormat, PrintDraft, PrintSettings, UploadInfo } from '../../shared/types.ts';

export const uploadsRouter = Router();


export interface UploadRow {
  id: string;
  user_id: number;
  filename: string;
  size: number;
  format: ModelFormat;
  analysis: string;
  created_at: string;
  draft: string | null;
  draft_updated_at: string | null;
}

export const thumbPath = (id: string) => path.join(uploadDir(id), 'thumbnail.png');
/** Marks a thumbnail captured from the 3D preview (replaceable), as opposed to one that came with the file. */
const capturedMarker = (id: string) => path.join(uploadDir(id), 'thumbnail.captured');

function parseDraft(json: string | null): PrintDraft | null {
  if (json === null) return null;
  try {
    return sanitizeDraft(JSON.parse(json));
  } catch {
    return {};
  }
}

/** `viewerId`: the draft is only included for the person who uploaded the file. */
export function toUploadInfo(r: UploadRow, viewerId?: number): UploadInfo {
  const hasThumbnail = fs.existsSync(thumbPath(r.id));
  return {
    id: r.id,
    filename: r.filename,
    size: r.size,
    analysis: JSON.parse(r.analysis) as ModelAnalysis,
    hasThumbnail,
    thumbnailFromFile: hasThumbnail && !fs.existsSync(capturedMarker(r.id)),
    createdAt: r.created_at,
    draft: viewerId === r.user_id ? parseDraft(r.draft) : null,
  };
}

/** Saves a preview captured in the browser. Real PNGs up to 2 MB only; a thumbnail that came with the file is never replaced. */
export function saveThumbnail(uploadId: string, dataUrl: unknown): boolean {
  if (typeof dataUrl !== 'string') return false;
  const m = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return false;
  const buf = Buffer.from(m[1], 'base64');
  const isPng = buf.length > 33 && buf.subarray(1, 4).toString('ascii') === 'PNG' && buf.subarray(12, 16).toString('ascii') === 'IHDR';
  const file = thumbPath(uploadId);
  if (buf.length > 2 * 1024 * 1024 || !isPng) return false;
  if (fs.existsSync(file) && !fs.existsSync(capturedMarker(uploadId))) return false;
  fs.writeFileSync(file, buf);
  fs.writeFileSync(capturedMarker(uploadId), '');
  return true;
}

/** Keeps only well-formed fields; everything is validated again when the print is sent. */
function sanitizeDraft(b: unknown): PrintDraft {
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  const d: PrintDraft = {};
  const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  const within = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  if (typeof o.title === 'string') d.title = o.title.slice(0, 120);
  if (typeof o.notes === 'string') d.notes = o.notes.slice(0, 2000);
  if (typeof o.sourceUrl === 'string') d.sourceUrl = o.sourceUrl.slice(0, 500);
  if (o.printerId === null || int(o.printerId)) d.printerId = o.printerId as number | null;
  if (int(o.quantity)) d.quantity = Math.min(20, Math.max(1, o.quantity));
  const s = (o.settings && typeof o.settings === 'object' ? o.settings : null) as Record<string, unknown> | null;
  if (s && within(s.layerHeight, 0.02, 1) && within(s.infill, 0, 100) && int(s.walls) && within(s.walls, 1, 10) && typeof s.supports === 'boolean') {
    d.settings = { layerHeight: s.layerHeight, infill: s.infill, walls: s.walls, supports: s.supports } satisfies PrintSettings;
  }
  if (Array.isArray(o.filaments)) {
    d.filaments = o.filaments
      .slice(0, 32)
      .filter((f): f is { slot: number; filamentId: number | null } => !!f && int(f.slot) && (f.filamentId === null || int(f.filamentId)))
      .map((f) => ({ slot: f.slot, filamentId: f.filamentId }));
  }
  return d;
}

const isSent = (uploadId: string) => !!db.prepare('SELECT 1 FROM jobs WHERE upload_id = ? LIMIT 1').get(uploadId);

/** An upload the current user uploaded themselves (drafts are private). */
export function ownUpload(id: string, res: Response): UploadRow {
  const row = accessibleUpload(id, res);
  if (row.user_id !== me(res).id) throw notFound('Draft not found.');
  return row;
}

function removeUpload(id: string): void {
  fs.rmSync(uploadDir(id), { recursive: true, force: true });
  db.prepare('DELETE FROM uploads WHERE id = ?').run(id);
}

/** Loads an upload the current user may access: their own, or one that came with a request they received as a Maker. */
export function accessibleUpload(id: string, res: Response): UploadRow {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound('Upload not found.');
  const row = db.prepare('SELECT * FROM uploads WHERE id = ?').get(id) as UploadRow | undefined;
  if (!row) throw notFound('Upload not found.');
  const user = me(res);
  if (row.user_id !== user.id && !db.prepare('SELECT 1 FROM jobs WHERE upload_id = ? AND maker_id = ?').get(id, user.id)) throw forbidden();
  return row;
}

export const originalPath = (r: UploadRow) => path.join(uploadDir(r.id), `original${extensionFor(r.format)}`);

async function saveBody(req: Request, dest: string): Promise<number> {
  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) cb(new HttpError(413, `Files can be up to ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.`));
      else cb(null, chunk);
    },
  });
  await pipeline(req, limiter, fs.createWriteStream(dest));
  return size;
}

// Raw file body: POST /api/uploads?name=model.3mf
uploadsRouter.post('/', requireUser, async (req, res) => {
  const user = me(res);
  const filename = path.basename(String(req.query.name ?? '')).slice(0, 200);
  const format = detectFormat(filename);
  if (!format) throw badRequest('Unsupported file type. Use .3mf, .stl, .obj, .gcode or .gcode.3mf.');
  if (Number(req.headers['content-length'] ?? 0) > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, `Files can be up to ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.`);
  }

  const id = crypto.randomUUID();
  const dir = uploadDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `original${extensionFor(format)}`);
  try {
    const size = await saveBody(req, file);
    if (size === 0) throw badRequest('The file is empty.');
    const started = Date.now();
    const analysis = analyzeModel(file, format, dir);
    console.log(`[upload] ${filename} (${(size / 1048576).toFixed(1)} MB) analysed in ${Date.now() - started} ms`);
    // Every upload starts as a draft, so leaving the page never loses it.
    db.prepare('INSERT INTO uploads (id, user_id, filename, size, format, analysis, draft, draft_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      id,
      user.id,
      filename,
      size,
      format,
      JSON.stringify(analysis),
      '{}',
      nowIso(),
    );
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (err instanceof HttpError) throw err;
    console.error('[upload] analysis failed:', err);
    throw badRequest("Couldn't read this file. It may be damaged or in an unusual format.");
  }
  res.status(201).json(toUploadInfo(db.prepare('SELECT * FROM uploads WHERE id = ?').get(id) as unknown as UploadRow, user.id));
});

// ---------- from a MakerWorld link ----------

const platesOf = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);

/** A picked MakerWorld profile becomes a draft like an uploaded file, without the file. */
export function addMakerWorldUpload(userId: number, analysis: ModelAnalysis, draft: PrintDraft): string {
  const id = crypto.randomUUID();
  fs.mkdirSync(uploadDir(id), { recursive: true });
  db.prepare('INSERT INTO uploads (id, user_id, filename, size, format, analysis, draft, draft_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    id,
    userId,
    analysis.makerworld!.designTitle,
    0,
    'makerworld',
    JSON.stringify(analysis),
    JSON.stringify(sanitizeDraft(draft)),
    nowIso(),
  );
  return id;
}

uploadsRouter.post('/makerworld', requireUser, async (req, res) => {
  const user = me(res);
  const b = bodyOf(req);
  const link = parseMakerWorldLink(str(b.link, 'Link', { max: 2000 }));
  if (!link) throw badRequest('Paste a link to a model on makerworld.com, e.g. https://makerworld.com/en/models/123456.');
  const model = await getMakerWorldModel(link.designId);
  const { analysis, image } = makerWorldAnalysis(model, num(b.profileId, 'Profile', { int: true }), platesOf(b.plates));

  const id = addMakerWorldUpload(user.id, analysis, { title: model.title });
  if (image) await saveMakerWorldImage(image, thumbPath(id));
  console.log(`[makerworld] ${model.id} profile ${analysis.makerworld!.profileId}, plates ${analysis.makerworld!.plates.join(',')}`);
  res.status(201).json(toUploadInfo(db.prepare('SELECT * FROM uploads WHERE id = ?').get(id) as unknown as UploadRow, user.id));
});

/**
 * A new draft with the same file or MakerWorld profile, for printing something again. The model itself
 * is shared on the disk (a second name for the same file, which stays until both are deleted), but the
 * picture is copied, because a draft's can be replaced. What was sliced is sliced again when needed.
 */
export function copyUpload(row: UploadRow, draft: PrintDraft): string {
  const id = crypto.randomUUID();
  const from = uploadDir(row.id);
  const to = uploadDir(id);
  fs.mkdirSync(to, { recursive: true });
  try {
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      const [a, b] = [path.join(from, e.name), path.join(to, e.name)];
      if (!e.name.startsWith('thumbnail.')) {
        try {
          fs.linkSync(a, b);
          continue;
        } catch {
          /* not every disk can do that: copy it */
        }
      }
      fs.copyFileSync(a, b);
    }
    db.prepare('INSERT INTO uploads (id, user_id, filename, size, format, analysis, draft, draft_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      id,
      row.user_id,
      row.filename,
      row.size,
      row.format,
      row.analysis,
      JSON.stringify(sanitizeDraft(draft)),
      nowIso(),
    );
  } catch (err) {
    fs.rmSync(to, { recursive: true, force: true });
    throw err;
  }
  return id;
}

/** Another profile or other plates of the same MakerWorld model, for a draft. */
uploadsRouter.put('/:id/makerworld', requireUser, async (req, res) => {
  const row = ownUpload(String(req.params.id), res);
  if (row.format !== 'makerworld') throw badRequest('This print is from a file, not a MakerWorld link.');
  if (isSent(row.id)) throw new HttpError(409, 'This print was already sent.');
  const b = bodyOf(req);
  const current = (JSON.parse(row.analysis) as ModelAnalysis).makerworld!;
  const model = await getMakerWorldModel(current.designId);
  const { analysis, image } = makerWorldAnalysis(model, num(b.profileId, 'Profile', { int: true }), platesOf(b.plates));
  if (analysis.makerworld!.profileId !== current.profileId) {
    fs.rmSync(thumbPath(row.id), { force: true });
    if (image) await saveMakerWorldImage(image, thumbPath(row.id));
  }
  db.prepare('UPDATE uploads SET analysis = ?, draft_updated_at = ? WHERE id = ?').run(JSON.stringify(analysis), nowIso(), row.id);
  res.json(toUploadInfo(db.prepare('SELECT * FROM uploads WHERE id = ?').get(row.id) as unknown as UploadRow, me(res).id));
});

// ---------- drafts ----------

/** The current user's unsent prints, most recently edited first. */
uploadsRouter.get('/drafts', requireUser, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM uploads u WHERE user_id = ? AND draft IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.upload_id = u.id)
       ORDER BY draft_updated_at DESC`,
    )
    .all(me(res).id) as unknown as UploadRow[];
  const hex = new Map((db.prepare('SELECT id, color_hex FROM filaments').all() as { id: number; color_hex: string }[]).map((f) => [f.id, f.color_hex]));
  const out: DraftSummary[] = rows.map((r) => {
    const d = parseDraft(r.draft) ?? {};
    const updatedAt = r.draft_updated_at ?? r.created_at;
    return {
      uploadId: r.id,
      filename: r.filename,
      title: d.title ?? '',
      hasThumbnail: fs.existsSync(thumbPath(r.id)),
      colors: (d.filaments ?? []).map((f) => (f.filamentId !== null ? hex.get(f.filamentId) : undefined)).filter((c): c is string => !!c),
      updatedAt,
      expiresAt: new Date(Date.parse(updatedAt) + DRAFT_DAYS * 86_400_000).toISOString(),
    };
  });
  res.json(out);
});

/** Autosave from the New print page. Optionally carries a preview capture for the thumbnail. */
uploadsRouter.put('/:id/draft', requireUser, (req, res) => {
  const row = ownUpload(String(req.params.id), res);
  if (isSent(row.id)) throw new HttpError(409, 'This print was already sent.');
  const body = (req.body ?? {}) as Record<string, unknown>;
  const updatedAt = nowIso();
  db.prepare('UPDATE uploads SET draft = ?, draft_updated_at = ? WHERE id = ?').run(JSON.stringify(sanitizeDraft(body.draft)), updatedAt, row.id);
  const thumbnailSaved = body.thumbnail !== undefined ? saveThumbnail(row.id, body.thumbnail) : false;
  res.json({ updatedAt, thumbnailSaved });
});

/** Throws a draft away (and its file, unless a sent print uses it). */
uploadsRouter.delete('/:id/draft', requireUser, (req, res) => {
  const row = ownUpload(String(req.params.id), res);
  if (isSent(row.id)) db.prepare('UPDATE uploads SET draft = NULL, draft_updated_at = NULL WHERE id = ?').run(row.id);
  else removeUpload(row.id);
  res.json({ ok: true });
});

uploadsRouter.get('/:id', requireUser, async (req, res) => {
  const row = accessibleUpload(String(req.params.id), res);
  if (row.format === 'makerworld' && row.draft !== null) await addVersions(row);
  res.json(toUploadInfo(row, me(res).id));
});

/** Drafts from before MakerWorld's numbers for other printers were read get them when they're opened. */
async function addVersions(row: UploadRow): Promise<void> {
  const pick = (JSON.parse(row.analysis) as ModelAnalysis).makerworld;
  if (!pick || pick.versions) return;
  try {
    const { analysis } = makerWorldAnalysis(await getMakerWorldModel(pick.designId), pick.profileId, pick.plates);
    row.analysis = JSON.stringify(analysis);
    db.prepare('UPDATE uploads SET analysis = ? WHERE id = ? AND draft IS NOT NULL').run(row.analysis, row.id);
  } catch (err) {
    console.warn(`[makerworld] draft ${row.id}: ${(err as Error).message}`); // MakerWorld is away or the profile is gone: keep what's there
  }
}

uploadsRouter.get('/:id/preview', requireUser, (req, res) => {
  const row = accessibleUpload(String(req.params.id), res);
  const file = row.format === 'stl' ? originalPath(row) : path.join(uploadDir(row.id), 'preview.stl');
  if (!fs.existsSync(file)) throw notFound('No 3D preview for this file.');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type('application/octet-stream').sendFile(file);
});

/** The sliced file the layer preview reads: the upload itself, or one of its slices (`of`, from the quote). */
function slicedSource(req: Request, res: Response): string {
  const row = accessibleUpload(String(req.params.id), res);
  const of = String(req.query.of ?? '');
  let file: string | null = null;
  if (of === 'file') file = row.format === 'gcode' || row.format === 'gcode.3mf' ? originalPath(row) : null;
  else if (db.prepare("SELECT 1 FROM slices WHERE key = ? AND upload_id = ? AND status = 'done'").get(of, row.id)) file = slicedFilePath(row.id, of);
  if (!file || !fs.existsSync(file)) throw notFound('No sliced file for this print.');
  return file;
}

uploadsRouter.get('/:id/layers', requireUser, (req, res) => {
  res.json({ plates: platesWithLayers(slicedSource(req, res)) });
});

/** One plate's layers (shared/layers.ts). */
uploadsRouter.get('/:id/layers/:plate', requireUser, async (req, res) => {
  const file = await layersFile(slicedSource(req, res), num(req.params.plate, 'Plate', { min: 1, max: 999, int: true }));
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Encoding', 'gzip');
  res.type('application/octet-stream').sendFile(file);
});

uploadsRouter.get('/:id/thumbnail', requireUser, (req, res) => {
  const row = accessibleUpload(String(req.params.id), res);
  const file = path.join(uploadDir(row.id), 'thumbnail.png');
  if (!fs.existsSync(file)) throw notFound('No thumbnail.');
  // A MakerWorld picture may be a JPEG or WebP; captured previews and file thumbnails are PNGs.
  const head = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, head, 0, 16, 0);
  fs.closeSync(fd);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.type(imageType(head) ?? 'image/png').sendFile(file);
});

uploadsRouter.get('/:id/download', requireUser, (req, res) => {
  const row = accessibleUpload(String(req.params.id), res);
  if (row.format === 'makerworld') throw notFound("This print is from MakerWorld, so there's no file here. Open it on MakerWorld.");
  res.download(originalPath(row), row.filename);
});

/**
 * Removes uploads that never became a job: drafts once they've gone untouched for DRAFT_DAYS,
 * anything else (e.g. from before drafts existed) after a day.
 */
export function cleanupOrphanUploads(): void {
  const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
  const draftCutoff = new Date(Date.now() - DRAFT_DAYS * 86_400_000).toISOString();
  const rows = db
    .prepare(
      `SELECT id FROM uploads u
       WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.upload_id = u.id)
         AND ((draft IS NULL AND created_at < ?) OR (draft IS NOT NULL AND draft_updated_at < ?))`,
    )
    .all(dayAgo, draftCutoff) as { id: string }[];
  for (const { id } of rows) removeUpload(id);
  if (rows.length) console.log(`[cleanup] removed ${rows.length} unused upload(s)`);
}
