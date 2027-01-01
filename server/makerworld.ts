// Print profiles from MakerWorld links. Tridi reads only a model's public details: title,
// pictures, and each profile's plates with MakerWorld's print time and filament, both for the
// printer it was made for and for the others MakerWorld sliced it for. The files
// themselves need a MakerWorld login, so the owner opens the profile on MakerWorld (or in
// Bambu Studio) to print it.
//
// The data comes from MakerWorld's JSON API over node:https. MakerWorld sits behind Cloudflare,
// which challenges Node's fetch() (it sends browser-style headers) but not a plain request.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { HttpError, badRequest, notFound } from './http.ts';
import { modelKey } from '../shared/printer-model.ts';
import type { MakerWorldFilament, MakerWorldModel, MakerWorldPick, MakerWorldPlate, MakerWorldProfile, MakerWorldVersion, ModelAnalysis, SlicedInfo } from '../shared/types.ts';

/** MakerWorld's address; tests point it at a local copy. */
const BASE = (process.env.MAKERWORLD_URL || 'https://makerworld.com').replace(/\/+$/, '');
const PUBLIC = 'https://makerworld.com';
const CACHE_MS = 10 * 60_000;
const TIMEOUT_MS = 12_000;
/** For "MakerWorld has a problem". Not 502 or 504: Cloudflare replaces those with a page of its own, so people wouldn't see our message. */
const UPSTREAM_FAILED = 424;
const RETRY_MS = 1500;
const MAX_JSON = 8 * 1024 * 1024;
const MAX_IMAGE = 5 * 1024 * 1024;

/** Finds a MakerWorld model link in pasted text ("Check out … https://makerworld.com/en/models/123-x#profileId-4"). */
export function parseMakerWorldLink(text: string): { designId: number; profileId: number | null } | null {
  const m = text.match(/https?:\/\/(?:www\.)?makerworld\.com\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?models\/(\d+)\S*/i);
  if (!m) return null;
  const profile = m[0].match(/profileId-(\d+)/i);
  return { designId: Number(m[1]), profileId: profile ? Number(profile[1]) : null };
}

function get(url: string, max: number): Promise<{ status: number; type: string; body: Buffer }> {
  const lib = url.startsWith('https:') ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(url, { headers: { accept: 'application/json, image/*' }, timeout: TIMEOUT_MS }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > max) req.destroy(new Error('too large'));
        else chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

/** Asks MakerWorld for a model, with a second try when it says it's briefly unavailable. */
async function readModel(designId: number): Promise<MakerWorldModel> {
  const url = `${BASE}/api/v1/design-service/design/${designId}`;
  let res: Awaited<ReturnType<typeof get>>;
  try {
    res = await get(url, MAX_JSON);
    if (res.status >= 500) {
      await new Promise((r) => setTimeout(r, RETRY_MS));
      res = await get(url, MAX_JSON);
    }
  } catch (err) {
    console.warn(`[makerworld] model ${designId}: ${(err as Error).message}`);
    throw new HttpError(UPSTREAM_FAILED, "Couldn't reach MakerWorld. Try again in a minute, or download the file from MakerWorld and upload it.");
  }
  if (res.status === 404) throw notFound("That MakerWorld model wasn't found. Check the link, or upload the file instead.");
  let raw: unknown = null;
  try {
    if (res.status === 200 && res.type.includes('json')) raw = JSON.parse(res.body.toString('utf8'));
  } catch {
    /* not JSON */
  }
  if (!raw || typeof raw !== 'object') {
    const start = res.body.toString('utf8', 0, 300).replace(/\s+/g, ' ').trim();
    console.warn(`[makerworld] model ${designId}: HTTP ${res.status} ${res.type} ${start}`);
    throw new HttpError(UPSTREAM_FAILED, "MakerWorld didn't share this model's details right now. Try again in a minute, or download the file from MakerWorld and upload it.");
  }
  return normalize(raw as Raw, designId);
}

const cache = new Map<number, { at: number; model: MakerWorldModel }>();

/** Whether a model can be had without asking MakerWorld. */
export const isCached = (designId: number) => Date.now() - (cache.get(designId)?.at ?? 0) < CACHE_MS;

/** The model's details and print profiles (cached for a few minutes, or longer while MakerWorld has a problem). */
export async function getMakerWorldModel(designId: number, linkedProfileId: number | null = null): Promise<MakerWorldModel> {
  const hit = cache.get(designId);
  let model = hit && isCached(designId) ? hit.model : null;
  if (!model) {
    try {
      model = await readModel(designId);
      cache.set(designId, { at: Date.now(), model });
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
    } catch (err) {
      if (!hit || !(err instanceof HttpError) || err.status !== UPSTREAM_FAILED) throw err;
      model = hit.model;
    }
  }
  const linked = linkedProfileId !== null && model.profiles.some((p) => p.id === linkedProfileId) ? linkedProfileId : null;
  return { ...model, linkedProfileId: linked };
}

// ---------- reading MakerWorld's data ----------

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const number = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const link = (v: unknown): string | null => {
  const s = text(v, 1000);
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : null;
};
const hex = (v: unknown): string => {
  const m = text(v).match(/^#?([0-9a-f]{6})/i);
  return m ? `#${m[1].toUpperCase()}` : '';
};

function filament(v: unknown, i: number): MakerWorldFilament {
  const f = obj(v);
  return { id: Math.round(number(f.id)) || i + 1, type: text(f.type, 40) || 'PLA', color: hex(f.color), grams: number(f.usedG), meters: number(f.usedM) };
}

/** A sliced project's plates that have a print time. `v` holds the totals: the profile itself, or its version for another printer. */
function platesFrom(v: Raw, info: Raw): MakerWorldPlate[] {
  let plates: MakerWorldPlate[] = arr(info.plates).map((pv, n) => {
    const p = obj(pv);
    return {
      index: Math.round(number(p.index)) || n + 1,
      name: text(p.name, 80),
      imageUrl: link(obj(p.thumbnail).url) ?? link(obj(p.pick_picture).url),
      timeS: Math.round(number(p.prediction)),
      grams: number(p.weight),
      filaments: arr(p.filaments).map(filament),
    };
  });
  const totals = arr(v.instanceFilaments).map(filament);
  // Without plate details, the profile counts as one plate.
  if (plates.length === 0) {
    plates = [{ index: 1, name: '', imageUrl: null, timeS: Math.round(number(v.prediction)), grams: number(v.weight), filaments: totals }];
  } else if (plates.length === 1 && plates[0].filaments.length === 0) {
    plates[0].filaments = totals;
  }
  return plates.filter((p) => p.timeS > 0);
}

const totalsOf = (plates: MakerWorldPlate[]) => ({
  timeS: plates.reduce((s, p) => s + p.timeS, 0),
  grams: plates.reduce((s, p) => s + (p.grams || p.filaments.reduce((g, f) => g + f.grams, 0)), 0),
});

/** MakerWorld slices a profile for the other printers it works on too, each with its own time and filament. */
function versionsFrom(extension: Raw, own: { printer: string | null; plates: MakerWorldPlate[] }): MakerWorldVersion[] {
  const numbers = (plates: MakerWorldPlate[]) => plates.map((p) => p.index).join();
  return arr(extension.otherCompatibilityModelInfo).flatMap((e) => {
    const v = obj(e);
    const info = obj(v.modelInfo);
    const compat = obj(info.compatibility);
    const printer = text(compat.devProductName, 40) || text(v.devProductName, 40);
    const plates = platesFrom(v, info).map((p) => ({ ...p, imageUrl: null }));
    // Arranged into other plates, the picked plate numbers would mean something else.
    if (!printer || (own.printer && modelKey(printer) === modelKey(own.printer)) || numbers(plates) !== numbers(own.plates)) return [];
    return [{ printer, nozzle: number(compat.nozzleDiameter) || null, ...totalsOf(plates), plates }];
  });
}

function profileFrom(v: unknown, defaultId: number): MakerWorldProfile | null {
  const i = obj(v);
  const id = Math.round(number(i.id));
  if (!id || (i.status !== undefined && i.status !== 1)) return null;
  const extension = obj(i.extention ?? i.extension);
  const info = obj(extension.modelInfo);
  const compat = obj(info.compatibility);
  const project = obj(info.projectSettings);
  const plates = platesFrom(i, info);
  if (plates.length === 0) return null;
  const printer = text(compat.devProductName, 40) || null;
  const pictures = arr(i.pictures).map((p) => link(obj(p).url));
  return {
    id,
    title: text(i.title, 200) || 'Print profile',
    imageUrl: link(i.cover) ?? pictures.find(Boolean) ?? plates[0].imageUrl,
    printer,
    nozzle: number(compat.nozzleDiameter) || null,
    ...totalsOf(plates),
    plates,
    settings: {
      layerHeight: number(project.layerHeight) || null,
      walls: Math.round(number(project.wallLoops)) || null,
      infill: number(project.sparseInfillDensity) || null,
    },
    isDefault: id === defaultId || i.isDefault === true,
    prints: Math.round(number(i.printCount)),
    versions: versionsFrom(extension, { printer, plates }),
  };
}

function normalize(raw: Raw, designId: number): MakerWorldModel {
  const defaultId = Math.round(number(raw.defaultInstanceId));
  const profiles = arr(raw.instances)
    .map((v) => profileFrom(v, defaultId))
    .filter((p): p is MakerWorldProfile => !!p);
  if (profiles.length === 0) {
    throw badRequest("This MakerWorld model has no print profiles Tridi can read. Download the file from MakerWorld and upload it instead.");
  }
  const slug = text(raw.slug, 200).replace(/[^a-z0-9-]/gi, '');
  return {
    id: designId,
    title: text(raw.title, 120) || `MakerWorld model ${designId}`,
    url: `${PUBLIC}/en/models/${designId}${slug ? `-${slug}` : ''}`,
    imageUrl: link(raw.coverUrl),
    designer: text(obj(raw.designCreator).name, 80),
    needsPurchase: obj(raw.paidSetting).isPaid === true || raw.isPointRedeemable === true,
    profiles,
    linkedProfileId: null,
  };
}

// ---------- a picked profile as an upload ----------

/** Grams and metres per filament (by its number in the project) over some plates. */
function usageOf(plates: MakerWorldPlate[]): Map<number, { type: string; color: string; grams: number; meters: number }> {
  const byId = new Map<number, { type: string; color: string; grams: number; meters: number }>();
  for (const plate of plates) {
    for (const f of plate.filaments) {
      const cur = byId.get(f.id) ?? { type: f.type, color: f.color, grams: 0, meters: 0 };
      cur.grams += f.grams;
      cur.meters += f.meters;
      byId.set(f.id, cur);
    }
  }
  return byId;
}

/**
 * The analysis for a picked profile and plates: MakerWorld's time and grams stand in for a sliced
 * file's, and its filaments (renumbered 1…n in project order) become the print's colours.
 */
export function makerWorldAnalysis(model: MakerWorldModel, profileId: number, plateNumbers: number[]): { analysis: ModelAnalysis; image: string | null } {
  const profile = model.profiles.find((p) => p.id === profileId);
  if (!profile) throw badRequest('Pick one of the print profiles.');
  const plates = profile.plates.filter((p) => plateNumbers.includes(p.index));
  if (plates.length === 0) throw badRequest('Pick at least one plate.');

  const used = [...usageOf(plates)].sort((a, b) => a[0] - b[0]);
  let filaments = used.map(([, f], i) => ({ slot: i + 1, ...f }));
  if (filaments.length === 0) {
    filaments = [{ slot: 1, type: 'PLA', color: '', grams: plates.reduce((s, p) => s + p.grams, 0), meters: 0 }];
  }
  const total = filaments.reduce((s, f) => s + f.grams, 0) || 1;
  const printerModel = profile.printer ? `Bambu Lab ${profile.printer}` : undefined;
  const pick: MakerWorldPick = {
    designId: model.id,
    designTitle: model.title,
    profileId: profile.id,
    profileTitle: profile.title,
    printer: profile.printer,
    plates: plates.map((p) => p.index),
    plateCount: profile.plates.length,
    url: `${model.url}#profileId-${profile.id}`,
    settings: profile.settings,
    needsPurchase: model.needsPurchase,
    plateImages: plates.map((p) => p.imageUrl).filter((u): u is string => !!u),
    choices: model.profiles.length > 1 || profile.plates.length > 1,
    versions: profile.versions.map((v) => {
      const picked = v.plates.filter((p) => plateNumbers.includes(p.index));
      const usage = [...usageOf(picked)];
      const sliced: SlicedInfo = {
        timeS: totalsOf(picked).timeS,
        plates: picked.length,
        printerModel: `Bambu Lab ${v.printer}`,
        // The same colours as the profile's own. One it doesn't list there gets slot 0, which counts towards the first colour.
        filaments: usage.length
          ? usage.map(([id, f]) => ({ slot: used.findIndex(([own]) => own === id) + 1, type: f.type, grams: f.grams, meters: f.meters }))
          : [{ slot: 1, grams: totalsOf(picked).grams }],
      };
      return { printer: v.printer, nozzle: v.nozzle, sliced };
    }),
  };
  const analysis: ModelAnalysis = {
    format: 'makerworld',
    mesh: null,
    sliced: {
      timeS: plates.reduce((s, p) => s + p.timeS, 0),
      plates: plates.length,
      printerModel,
      layerHeight: profile.settings.layerHeight ?? undefined,
      filaments: filaments.map((f) => ({ slot: f.slot, type: f.type, color: f.color || undefined, grams: f.grams, meters: f.meters })),
    },
    project: {
      printerModel,
      layerHeight: profile.settings.layerHeight ?? undefined,
      infill: profile.settings.infill ?? undefined,
      walls: profile.settings.walls ?? undefined,
    },
    slots: filaments.map((f) => ({ slot: f.slot, share: f.grams / total, type: f.type, color: f.color || undefined, grams: f.grams })),
    painted: false,
    hasPreview: false,
    warnings: [],
    makerworld: pick,
  };
  return { analysis, image: profile.imageUrl ?? model.imageUrl ?? plates[0].imageUrl };
}

/** Saves a MakerWorld picture (PNG, JPEG or WebP) as the print's thumbnail. False if it couldn't be fetched. */
export async function saveMakerWorldImage(url: string, dest: string): Promise<boolean> {
  try {
    const host = new URL(url).hostname;
    const allowed = /(^|\.)(bblmw\.com|makerworld\.com)$/i.test(host) || host === new URL(BASE).hostname;
    if (!allowed) return false;
    const res = await get(url, MAX_IMAGE);
    if (res.status !== 200 || !imageType(res.body)) return false;
    fs.writeFileSync(dest, res.body);
    return true;
  } catch {
    return false;
  }
}

/** The image type from a file's first bytes. */
export function imageType(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length > 8 && buf.subarray(1, 4).toString('ascii') === 'PNG') return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}
