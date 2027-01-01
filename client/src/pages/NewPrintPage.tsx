import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage, uploadModel } from '../api.ts';
import { useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { autoPickFilaments } from '../lib/color.ts';
import { pct, t, tm, tr } from '../lib/i18n.tsx';
import { clock, decimal, duration, fileSize, grams, mm, money, relative, titleFromFilename } from '../lib/format.ts';
import { LayerViewer } from '../components/LayerViewer.tsx';
import { ModelViewer } from '../components/ModelViewer.tsx';
import { platesFor } from '../../../shared/plates.ts';
import { availabilityText } from '../components/PrinterCard.tsx';
import { byMaker } from '../components/MakerPrinters.tsx';
import { DraftList, announceDraftsChanged, useDrafts } from '../components/DraftList.tsx';
import { Badge, Empty, ErrorNote, Field, Issues, Loading, Meter, Modal, Segmented, Stepper, Swatch, Switch } from '../components/ui.tsx';
import { IconCube, IconInfo, IconLink, IconUpload } from '../components/icons.tsx';
import { LicenceLine, LicenceNotice } from '../components/Licence.tsx';
import { MakerWorldPicker, findMakerWorldLink, initialChoice, nothingToChoose, type MakerWorldChoice } from '../components/MakerWorldPicker.tsx';
import { DEFAULT_PRINT_SETTINGS, DRAFT_DAYS, INFILL_OPTIONS, LAYER_HEIGHTS } from '../../../shared/presets.ts';
import type {
  Filament,
  Job,
  MakerWorldModel,
  MakerWorldPick,
  PrintDraft,
  PrinterWithAvailability,
  PrintSettings,
  Quote,
  QuoteRequest,
  UploadInfo,
  ModelPart,
} from '../../../shared/types.ts';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** Wait this long after the last change before autosaving the draft. */
const SAVE_DELAY_MS = 800;

const ACCEPT = '.3mf,.stl,.obj,.gcode,.gco';

const spoolsOf = (p: PrinterWithAvailability | null | undefined, spools: Filament[]) => spools.filter((f) => f.makerId === p?.makerId);

/** Earliest available printer that has filament and can load enough colours. A Maker's own printers come first. */
function bestPrinter(list: PrinterWithAvailability[], spools: Filament[], colors: number, me: number): PrinterWithAvailability {
  const score = (p: PrinterWithAvailability) =>
    (spoolsOf(p, spools).length ? 0 : 8e13) +
    (p.makerId === me ? 0 : 4e13) +
    (p.availability.available ? 0 : 2e13) + (p.maxColors >= colors ? 0 : 1e13) + Date.parse(p.availability.nextFreeAt ?? '2100-01-01');
  return [...list].sort((a, b) => score(a) - score(b))[0];
}

/** Very rough grams from volume, only used to pre-pick spools with enough stock. */
/** Size of the part that covers the most of a plate. */
function largestPart(parts: ModelPart[]): [number, number, number] {
  const sizes = parts.map((p) => p.max.map((v, i) => v - p.min[i]) as [number, number, number]);
  return sizes.reduce((a, b) => (b[0] * b[1] > a[0] * a[1] ? b : a));
}

const roughGrams = (a: UploadInfo['analysis']) => (a.mesh ? (a.mesh.volume / 1000) * 1.24 * 0.45 : 0);

export function NewPrintPage() {
  const { user } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const printers = useApi<PrinterWithAvailability[]>('/printers');
  const filaments = useApi<Filament[]>('/filaments');
  const drafts = useDrafts();
  // The draft being edited lives in the URL, so refresh, back/forward and links all return to it.
  const [params, setParams] = useSearchParams();
  const draftId = params.get('draft');
  // A pasted MakerWorld link, while its profile is being picked.
  const linkParam = params.get('link');

  const [upload, setUpload] = useState<UploadInfo | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const abortRef = useRef<(() => void) | null>(null);

  const [title, setTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [picks, setPicks] = useState<Record<number, number | null>>({});
  const [ps, setPs] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS);
  const [quantity, setQuantity] = useState(1);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const captureRef = useRef<(() => string | null) | null>(null);
  const [changingProfile, setChangingProfile] = useState(false);
  const [view, setView] = useState<'model' | 'layers' | null>(null);

  // Draft autosave
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveNonce, resave] = useReducer((n: number) => n + 1, 0);
  const [viewerReadyFor, setViewerReadyFor] = useState<string | null>(null);
  /** Change waiting for the debounce (or for the page to be left). */
  const pendingRef = useRef<{ id: string; body: string; thumbHex: string | null } | null>(null);
  /** `${uploadId}|${body}` of the last stored draft. */
  const savedRef = useRef<string | null>(null);
  /** Upload id -> colour of the last captured preview, so it's re-captured only when the colour changes. */
  const thumbHexRef = useRef(new Map<string, string>());

  const analysis = upload?.analysis;
  const mw = analysis?.makerworld ?? null;
  const sliced = !!analysis?.sliced && analysis.sliced.timeS > 0;
  const printer = printers.data?.find((p) => p.id === printerId) ?? null;
  // Spools already loaded in a printer come first: they print without a filament swap.
  const allSpools = useMemo(
    () => [...(filaments.data ?? [])].sort((a, b) => Number(!!b.loadedIn) - Number(!!a.loadedIn)),
    [filaments.data],
  );
  // A printer only prints with its own Maker's spools.
  const spools = useMemo(() => spoolsOf(printer, allSpools), [printer, allSpools]);
  const firstSlot = analysis?.slots[0];
  const primaryHex = spools.find((f) => f.id === picks[firstSlot?.slot ?? -1])?.colorHex ?? firstSlot?.color ?? '#9aa3af';

  /** Fills the form from an upload: a fresh one gets defaults, a resumed draft gets what was saved. */
  function applyUpload(info: UploadInfo, resume: boolean) {
    const d: PrintDraft = (resume && info.draft) || {};
    const proj = info.analysis.project;
    const list = printers.data ?? [];
    const chosen = list.find((p) => p.id === d.printerId) ?? (list.length ? bestPrinter(list, allSpools, info.analysis.slots.length, user.id) : null);
    const spools = spoolsOf(chosen, allSpools);
    setPrinterId(chosen?.id ?? null);
    setUpload(info);
    setQuote(null);
    setQuoteError(null);
    const fallbackTitle = info.analysis.makerworld?.designTitle ?? titleFromFilename(info.filename);
    if (resume) {
      setTitle(d.title?.trim() ? d.title : fallbackTitle);
      setNotes(d.notes ?? '');
      setSourceUrl(d.sourceUrl ?? '');
      setQuantity(d.quantity ?? 1);
    } else {
      setTitle(fallbackTitle);
    }
    setPs(
      d.settings ?? {
        layerHeight: proj?.layerHeight ?? DEFAULT_PRINT_SETTINGS.layerHeight,
        infill: proj?.infill ?? DEFAULT_PRINT_SETTINGS.infill,
        walls: proj?.walls ?? DEFAULT_PRINT_SETTINGS.walls,
        supports: proj?.supports ?? false,
      },
    );
    if (d.filaments) {
      // Spools that were deleted since, or belong to another Maker than the printer, are left unpicked.
      const known = new Set(spools.map((f) => f.id));
      const saved = new Map(d.filaments.map((f) => [f.slot, f.filamentId]));
      setPicks(
        Object.fromEntries(
          info.analysis.slots.map((s) => {
            const id = saved.get(s.slot) ?? null;
            return [s.slot, id !== null && known.has(id) ? id : null];
          }),
        ),
      );
    } else {
      setPicks(autoPickFilaments(info.analysis.slots, spools, roughGrams(info.analysis)));
    }
  }

  /** Another Maker's printer comes with other spools, so the colours are picked again from those. */
  function choosePrinter(p: PrinterWithAvailability) {
    setPrinterId(p.id);
    if (analysis && p.makerId !== printer?.makerId) setPicks(autoPickFilaments(analysis.slots, spoolsOf(p, allSpools), roughGrams(analysis)));
  }

  /** Another profile or other plates: spools picked for colours that are still used stay picked. */
  function applyMakerWorldChange(info: UploadInfo) {
    const before = analysis?.slots ?? [];
    const auto = autoPickFilaments(info.analysis.slots, spools);
    setUpload(info);
    setQuote(null);
    setQuoteError(null);
    setPicks(
      Object.fromEntries(
        info.analysis.slots.map((s) => {
          const same = before.find((o) => o.color === s.color && o.type === s.type);
          return [s.slot, (same ? picks[same.slot] : null) ?? auto[s.slot] ?? null];
        }),
      ),
    );
    setChangingProfile(false);
  }

  function clearForm() {
    setUpload(null);
    setQuote(null);
    setQuoteError(null);
    setUploadError(null);
    setTitle('');
    setNotes('');
    setSourceUrl('');
    setQuantity(1);
    setPicks({});
    setPs(DEFAULT_PRINT_SETTINGS);
    setSaveState('idle');
  }

  async function handleFile(file: File) {
    setUploadError(null);
    setUpload(null);
    setQuote(null);
    setProgress(0);
    const { promise, abort } = uploadModel(file, setProgress);
    abortRef.current = abort;
    try {
      const info = await promise;
      applyUpload(info, false);
      setParams({ draft: info.id }); // a history entry: Back returns to the upload step
    } catch (err) {
      setUploadError(errorMessage(err));
    } finally {
      setProgress(null);
      abortRef.current = null;
    }
  }

  /**
   * Stores the pending change now. `leaving`: the page is going away, so use a keepalive request
   * (capped at 64 KB, hence no preview image).
   */
  function flushDraft(leaving: boolean): Promise<void> {
    const p = pendingRef.current;
    pendingRef.current = null;
    if (!p) return Promise.resolve();
    let thumbnail: string | undefined;
    if (!leaving && p.thumbHex) {
      thumbnail = captureRef.current?.() ?? undefined;
      thumbHexRef.current.set(p.id, p.thumbHex); // even if capture failed: don't retry in a loop
    }
    return fetch(`/api/uploads/${p.id}/draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: `{"draft":${p.body}${thumbnail ? `,"thumbnail":${JSON.stringify(thumbnail)}` : ''}}`,
      credentials: 'same-origin',
      keepalive: leaving,
    })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        savedRef.current = `${p.id}|${p.body}`;
        setSaveState('saved');
        announceDraftsChanged();
      })
      .catch(() => setSaveState('error'));
  }

  // Open the draft named in the URL.
  const loadedId = upload?.id ?? null;
  useEffect(() => {
    if (!draftId || draftId === loadedId || !printers.data || !filaments.data) return;
    let cancelled = false;
    api<UploadInfo>(`/uploads/${draftId}`)
      .then((info) => {
        if (cancelled) return;
        if (!info.draft) throw new Error('Not a draft');
        savedRef.current = null;
        setSaveState('idle');
        applyUpload(info, true);
      })
      .catch(() => {
        if (cancelled) return;
        toast(t("That draft isn't available any more. It may have been sent or deleted."), 'error');
        setParams({}, { replace: true });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, loadedId, printers.data, filaments.data]);

  // The URL lost its draft (New print link, Back, "Use a different file"): save and show the upload step.
  const prevDraftRef = useRef(draftId);
  useEffect(() => {
    if (prevDraftRef.current && !draftId) {
      void flushDraft(false);
      clearForm();
    }
    prevDraftRef.current = draftId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId]);

  // Autosave: what the person picked so far, plus a preview image once the model is on screen.
  const draftBody = useMemo(() => {
    if (!upload) return null;
    const d: PrintDraft = {
      title,
      notes,
      sourceUrl,
      printerId,
      settings: ps,
      quantity,
      filaments: upload.analysis.slots.map((s) => ({ slot: s.slot, filamentId: picks[s.slot] ?? null })),
    };
    return JSON.stringify(d);
  }, [upload, title, notes, sourceUrl, printerId, ps, quantity, picks]);
  const wantThumb =
    !!upload && !!analysis?.hasPreview && !upload.thumbnailFromFile && viewerReadyFor === upload.id && thumbHexRef.current.get(upload.id) !== primaryHex;

  useEffect(() => {
    if (!upload || !draftBody) return;
    if (savedRef.current === `${upload.id}|${draftBody}` && !wantThumb) return;
    if (pendingRef.current && pendingRef.current.id !== upload.id) void flushDraft(false);
    pendingRef.current = { id: upload.id, body: draftBody, thumbHex: wantThumb ? primaryHex : null };
    setSaveState('saving');
    const timer = setTimeout(() => void flushDraft(false), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload, draftBody, wantThumb, primaryHex, saveNonce]);

  // Leaving the page (another page in the app, closing the tab, switching apps on a phone) saves right away.
  useEffect(() => {
    const onHide = () => void flushDraft(true);
    const onVisibility = () => document.visibilityState === 'hidden' && onHide();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      onHide();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fallback default printer (handleFile picks the best one for the uploaded model).
  useEffect(() => {
    if (!printers.data?.length || (printerId && printers.data.some((p) => p.id === printerId))) return;
    choosePrinter(bestPrinter(printers.data, allSpools, analysis?.slots.length ?? 1, user.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printers.data, analysis, printerId]);

  // Re-pick colours if spools load after the upload finished.
  useEffect(() => {
    if (analysis && spools.length && Object.values(picks).every((v) => v == null)) {
      setPicks(autoPickFilaments(analysis.slots, spools, roughGrams(analysis)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spools.length, analysis]);

  const quoteBody: QuoteRequest | null = useMemo(
    () =>
      upload && printerId
        ? {
            uploadId: upload.id,
            printerId,
            settings: ps,
            quantity,
            filaments: (analysis?.slots ?? []).map((s) => ({ slot: s.slot, filamentId: picks[s.slot] ?? null })),
          }
        : null,
    [upload, printerId, ps, quantity, picks, analysis],
  );

  // Fetch the quote (debounced), then keep polling while the server slices for exact numbers.
  useEffect(() => {
    if (!quoteBody) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    setQuoting(true);
    const load = async (attempt: number) => {
      try {
        const q = await api<Quote>('/quote', { body: quoteBody });
        if (cancelled) return;
        setQuote(q);
        setQuoteError(null);
        setQuoting(false);
        const pending = q.slicing.status === 'queued' || q.slicing.status === 'running';
        if (pending && attempt < 300) timer = setTimeout(() => load(attempt + 1), attempt < 10 ? 800 : 2000);
      } catch (err) {
        if (!cancelled) {
          setQuoteError(errorMessage(err));
          setQuoting(false);
        }
      }
    };
    timer = setTimeout(() => load(0), 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [quoteBody, refreshKey]);

  // Any change to the price needs a fresh confirmation.
  useEffect(() => setAgreed(false), [quote?.cost.total]);

  async function submit() {
    if (!quoteBody || !quote || !upload) return;
    setSubmitting(true);
    try {
      // The final view replaces a preview captured for the draft (never a thumbnail from the file).
      const thumbnail = upload.thumbnailFromFile ? undefined : (captureRef.current?.() ?? undefined);
      const job = await api<Job>('/jobs', { body: { ...quoteBody, title, notes, sourceUrl, thumbnail, expectedTotal: quote.cost.total } });
      pendingRef.current = null; // sent: the server has dropped the draft
      toast(t('Print request sent.'));
      navigate(`/prints?new=${job.id}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
      filaments.reload();
      printers.reload();
      setRefreshKey((k) => k + 1);
      resave();
    } finally {
      setSubmitting(false);
    }
  }

  /** Back to the upload step; this one stays in the drafts list. */
  function reset() {
    abortRef.current?.();
    navigate('/new');
  }

  async function discardDraft() {
    if (!upload || !confirm(t('Delete this draft? Its uploaded file is removed too.'))) return;
    pendingRef.current = null;
    try {
      await api(`/uploads/${upload.id}/draft`, { method: 'DELETE' });
      announceDraftsChanged();
      toast(t('Draft deleted.'));
      navigate('/new');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  if (printers.loading || filaments.loading) return <Loading />;

  if (!printers.data?.length) {
    return (
      <div className="card">
        <Empty title={t('No printers available yet')}>{t('A Maker needs to add a printer before you can send prints.')}</Empty>
      </div>
    );
  }

  // Opening a draft from the URL.
  if (draftId && draftId !== loadedId) return <Loading />;

  // ---------- Step 1b: pick a profile from a MakerWorld link ----------
  if (!upload && linkParam) {
    return (
      <MakerWorldStep
        link={linkParam}
        printers={printers.data}
        onBack={() => navigate('/new')}
        onCreated={(info) => {
          applyUpload(info, false);
          setParams({ draft: info.id }, { replace: true }); // Back from the details returns to the start
        }}
      />
    );
  }

  // ---------- Step 1: a MakerWorld link or a file ----------
  if (!upload) {
    return (
      <>
        <div className="page-header">
          <div>
            <h1>{t('New print')}</h1>
            <p>{t("Paste a MakerWorld link or upload a file. You'll see the time, filament and price before you send it.")}</p>
          </div>
        </div>
        {!!drafts.data?.length && (
          <section className="card drafts-card">
            <div className="section-head">
              <h2>{t('Continue where you left off')}</h2>
              <span className="small muted">{t('Kept for {days} days', { days: DRAFT_DAYS })}</span>
            </div>
            <DraftList drafts={drafts.data} onChange={drafts.reload} />
          </section>
        )}
        <div className="grid grid-2" style={{ alignItems: 'start' }}>
          <LinkCard onLink={(link) => setParams({ link })} />
          <div className="card stack">
            <div>
              <h2>{t('Or upload a file')}</h2>
              <p className="card-sub" style={{ marginBottom: 0 }}>
                {tr(
                  'Designed it yourself? Export it as <b>.3mf</b> or <b>.stl</b> from your CAD app. Sliced files (<b>.gcode.3mf</b>, <b>.gcode</b>) give the most accurate time and price.',
                )}
              </p>
            </div>
            <UploadBox onFile={handleFile} progress={progress} error={uploadError} onCancel={() => abortRef.current?.()} />
          </div>
        </div>
      </>
    );
  }

  // ---------- Step 2: configure & quote ----------
  const slots = analysis!.slots;
  const makers = byMaker(printers.data).sort((a, b) => Number(b.maker.id === user.id) - Number(a.maker.id === user.id));
  const multi = slots.length > 1;
  const layerOptions = (
    LAYER_HEIGHTS.some((l) => Math.abs(l.value - ps.layerHeight) < 1e-6)
      ? LAYER_HEIGHTS
      : [...LAYER_HEIGHTS, { value: ps.layerHeight, label: 'From file', hint: `${ps.layerHeight} mm` }].sort((a, b) => a.value - b.value)
  ).map((o) => ({ ...o, label: t(o.label), hint: `${decimal(o.value, 2)} mm` }));
  const infillOptions = INFILL_OPTIONS.map((o) => ({ ...o, label: t(o.label), hint: pct(o.value) }));
  const mesh = analysis!.mesh;
  const layout = printer ? platesFor(mesh, printer.buildX, printer.buildY) : null;
  // Across several plates the overall size says nothing; the largest part does.
  const size = mesh && (layout ? largestPart(mesh.partList!) : mesh.size);
  const slicing = quote?.slicing.status === 'queued' || quote?.slicing.status === 'running';
  // Once it's sliced, the preview can show the layers too. A file with no picture of its own starts with them.
  const hasPicture = analysis!.hasPreview || upload.hasThumbnail;
  const canShowLayers = !mw && !!printer && (!!quote?.layers || slicing);
  const showLayers = canShowLayers && (view ?? (hasPicture ? 'model' : 'layers')) === 'layers';
  const toolColors = Array.from({ length: Math.max(1, ...slots.map((s) => s.slot)) }, (_, i) => {
    const slot = slots.find((s) => s.slot === i + 1);
    return (slot && (spools.find((f) => f.id === picks[slot.slot])?.colorHex ?? slot.color)) || primaryHex;
  });
  const estimate = !quote
    ? '—'
    : quote.approximate
      ? slicing
        ? t('Slicing…')
        : t('Approximate')
      : quote.source === 'makerworld'
        ? t('From MakerWorld')
        : t('Exact');

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('New print')}</h1>
          <p>
            {t('Check the details, then send the request.')} <SaveNote state={saveState} />
          </p>
        </div>
        <div className="row" style={{ gap: 'var(--space-2)' }}>
          <button className="btn btn-ghost" onClick={discardDraft}>
            {t('Delete draft')}
          </button>
          <button className="btn" onClick={reset}>
            {mw ? t('Use a different link') : t('Use a different file')}
          </button>
        </div>
      </div>

      <div className="new-layout">
        <div className="left">
          {mw ? (
            <MakerWorldPanel upload={upload} pick={mw} colours={analysis!.slots.length} estimate={estimate} onChange={() => setChangingProfile(true)} />
          ) : (
            <>
              {canShowLayers && hasPicture && (
                <Segmented
                  value={showLayers ? 'layers' : 'model'}
                  options={[
                    { value: 'model', label: analysis!.hasPreview ? t('Model') : t('Picture') },
                    { value: 'layers', label: t('Layers') },
                  ]}
                  onChange={setView}
                  label={t('Preview')}
                />
              )}
              <div className="preview-stack">
                <div className={showLayers ? 'covered' : undefined}>
                  {analysis!.hasPreview ? (
                    <ModelViewer
                      url={`/api/uploads/${upload.id}/preview`}
                      color={primaryHex}
                      plate={printer ? { x: printer.buildX, y: printer.buildY } : undefined}
                      layout={layout}
                      parts={mesh?.partList}
                      captureRef={captureRef}
                      onReady={() => setViewerReadyFor(upload.id)}
                      paused={showLayers}
                    />
                  ) : upload.hasThumbnail ? (
                    <div className="viewer-thumb">
                      <img src={`/api/uploads/${upload.id}/thumbnail`} alt={t('Plate preview')} />
                    </div>
                  ) : (
                    <div className="viewer-thumb muted stack" style={{ alignItems: 'center' }}>
                      <IconCube size={40} />
                      <span>{t('No 3D preview for G-code files')}</span>
                    </div>
                  )}
                </div>
                {showLayers && (
                  <LayerViewer key={upload.id} uploadId={upload.id} of={quote?.layers ?? null} colors={toolColors} bed={{ x: printer.buildX, y: printer.buildY }} />
                )}
              </div>
              <div className="card card-tight stack">
                <div className="row-between">
                  <span className="fig-sm" style={{ overflowWrap: 'anywhere' }}>
                    {upload.filename}
                  </span>
                  <span className="fig-sm muted nowrap">{fileSize(upload.size)}</span>
                </div>
                <div className="facts">
                  {size && (
                    <div className="fact">
                      <div className="label">{layout ? t('Largest part (mm)') : t('Size (mm)')}</div>
                      <div className="value fig">
                        {mm(size[0])} × {mm(size[1])} × {mm(size[2])}
                      </div>
                    </div>
                  )}
                  {layout && (
                    <div className="fact">
                      <div className="label">{t('Plates')}</div>
                      <div className="value fig">{layout.plates.length}</div>
                    </div>
                  )}
                  {mesh && mesh.parts > 1 && (
                    <div className="fact">
                      <div className="label">{t('Parts')}</div>
                      <div className="value fig">{mesh.parts}</div>
                    </div>
                  )}
                  <div className="fact">
                    <div className="label">{t('Colours')}</div>
                    <div className="value fig">{slots.length}</div>
                  </div>
                  <div className="fact">
                    <div className="label">{t('Estimate')}</div>
                    <div className="value">
                      {estimate}
                    </div>
                  </div>
                </div>
                {analysis!.warnings.length > 0 && <Issues issues={analysis!.warnings.map((message) => ({ level: 'warning' as const, message }))} />}
              </div>
            </>
          )}
        </div>

        <div className="stack-lg">
          <section className="card stack">
            <h2>{t('About this print')}</h2>
            <Field label={t('Name')}>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
            </Field>
            {!mw && (
              <Field label={t('Link (optional)')} hint={t('MakerWorld, Printables or wherever it came from.')}>
                <input type="url" placeholder="https://makerworld.com/en/models/…" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
              </Field>
            )}
          </section>

          <section className="card">
            <h2>{t('Printer')}</h2>
            <p className="card-sub">{t('Pick who prints it and on which printer. You see when each one could start.')}</p>
            <div className="stack-lg">
              {makers.map(({ maker, printers: theirs }) => (
                <div key={maker.id}>
                  <h3 className="maker-head maker-head-sm">{maker.id === user.id ? t('{name} (you)', { name: maker.name }) : maker.name}</h3>
                  {maker.note && maker.id === printer?.makerId && (
                    <p className="maker-note">
                      <IconInfo />
                      <span>{maker.note}</span>
                    </p>
                  )}
                  <div className="option-list">
                    {theirs.map((p) => (
                      <button key={p.id} type="button" className={`option-card ${p.id === printerId ? 'on' : ''}`} onClick={() => choosePrinter(p)}>
                        <span className="radio" />
                        <span className="grow">
                          <b>{p.name}</b> {p.model && <span className="small muted">· {p.model}</span>}
                          <span className="small muted" style={{ display: 'block' }}>
                            {availabilityText(p)}
                            {p.maxColors > 1 ? ` · ${t('up to {n} colours', { n: p.maxColors })}` : ''}
                          </span>
                        </span>
                        {p.availability.freeNow && <Badge tone="done">{t('Free')}</Badge>}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <h2>{multi ? t('Colours') : t('Filament')}</h2>
            <p className="card-sub">
              {multi ? t('This model uses {n} filaments. Pick a spool for each.', { n: slots.length }) : t('Pick the colour you want. Greyed-out spools have run out.')}
              {spools.some((f) => f.loadedIn) && ` ${t('Spools marked AMS are loaded right now.')}`}
            </p>
            {spools.length === 0 ? (
              <p className="muted">{t('{maker} hasn’t listed any filament yet. Pick another printer, or try again later.', { maker: printer?.maker.name ?? t('The Maker') })}</p>
            ) : (
              slots.map((slot) => {
                const need = quote?.slots.find((s) => s.slot === slot.slot)?.grams ?? 0;
                return (
                  <div className="slot" key={slot.slot}>
                    {(multi || slot.color || slot.type) && (
                      <div className="slot-head">
                        <b>{multi ? t('Colour {n}', { n: slot.slot }) : mw ? t('The profile uses') : t('Your file uses')}</b>
                        {slot.color && <Swatch hex={slot.color} size={16} />}
                        {slot.type && <span className="small muted">{slot.type}</span>}
                        {need > 0 && <span className="small muted">· {t('needs about {grams}', { grams: grams(need) })}</span>}
                      </div>
                    )}
                    <div className="swatch-grid">
                      {spools.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`swatch-option ${picks[slot.slot] === f.id ? 'on' : ''}`}
                          disabled={f.available <= 0}
                          onClick={() => setPicks((p) => ({ ...p, [slot.slot]: f.id }))}
                          title={`${f.colorName} ${f.material}: ${t('{grams} available', { grams: grams(Math.max(0, f.available)) })}${f.loadedIn ? ` · ${t('loaded in {place}', { place: tm(f.loadedIn) })}` : ''}`}
                        >
                          <Swatch hex={f.colorHex} size={26} />
                          <span className="t">
                            <b>{f.colorName}</b>
                            <span>
                              {f.loadedIn && <span className="ams">AMS · </span>}
                              {f.material} · {f.available > 0 ? grams(f.available) : t('out')}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="card stack-lg">
            <div>
              <h2>{t('Print settings')}</h2>
              <p className="card-sub" style={{ marginBottom: 0 }}>
                {mw ? profileSettingsText(mw) : sliced ? t('Your file is already sliced, so its own settings are used.') : t('Defaults work well for most things.')}
              </p>
            </div>
            {!sliced && (
              <>
                <Field group label={t('Quality')} hint={t('Finer layers look smoother but take longer.')}>
                  <Segmented label={t('Quality')} value={ps.layerHeight} options={layerOptions} onChange={(v) => setPs({ ...ps, layerHeight: v })} />
                </Field>
                <Field group label={t('Strength (infill {pct})', { pct: pct(ps.infill) })} hint={t('More infill makes a heavier, stronger part.')}>
                  <Segmented
                    label={t('Infill')}
                    value={INFILL_OPTIONS.some((o) => o.value === ps.infill) ? ps.infill : -1}
                    options={infillOptions}
                    onChange={(v) => setPs({ ...ps, infill: v })}
                  />
                </Field>
                <div className="row-between">
                  <Switch checked={ps.supports} onChange={(v) => setPs({ ...ps, supports: v })} label={t('Supports (for overhangs)')} />
                  <div className="row">
                    <span className="small muted">{t('Walls')}</span>
                    <Stepper label={t('walls')} value={ps.walls} min={1} max={6} onChange={(v) => setPs({ ...ps, walls: v })} />
                  </div>
                </div>
              </>
            )}
            <div className="row-between">
              <div>
                <b>{t('How many copies?')}</b>
                <div className="small muted">{t('Each copy adds time and filament.')}</div>
              </div>
              <Stepper label={t('copies')} value={quantity} min={1} max={20} onChange={setQuantity} />
            </div>
            <Field label={t('Anything the Maker should know? (optional)')}>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("e.g. it's a gift, needed by Friday, print it upside down…")} maxLength={2000} />
            </Field>
          </section>

          <QuoteSummary
            quote={quote}
            loading={quoting && !quote}
            error={quoteError}
            paymentInfo={quote?.paymentInfo ?? ''}
            spools={spools}
            agreed={agreed}
            setAgreed={setAgreed}
            submitting={submitting}
            stale={quoting}
            onSubmit={submit}
            canSubmitExtra={title.trim().length > 0}
            quantity={quantity}
            licence={printer?.makerId === user.id ? undefined : mw?.licence}
          />
        </div>
      </div>
      {changingProfile && mw && (
        <ChangeProfile uploadId={upload.id} pick={mw} printers={printers.data!} onClose={() => setChangingProfile(false)} onSaved={applyMakerWorldChange} />
      )}
    </>
  );
}

/** "The MakerWorld profile's settings are used: 0.12 mm layers · 3 walls · 15% infill." */
function profileSettingsText(mw: MakerWorldPick): string {
  const s = mw.settings;
  const parts = [
    s.layerHeight ? t('{mm} mm layers', { mm: decimal(s.layerHeight, 2) }) : null,
    s.walls ? t('{n} walls', { n: s.walls }) : null,
    s.infill !== null ? t('{pct} infill', { pct: pct(s.infill) }) : null,
  ].filter(Boolean);
  return parts.length ? t("The MakerWorld profile's settings are used: {settings}.", { settings: parts.join(' · ') }) : t("The MakerWorld profile's settings are used.");
}

/** Step 1: paste a MakerWorld link. Pasting one goes straight on. */
function LinkCard({ onLink }: { onLink: (link: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const go = (text: string) => {
    const link = findMakerWorldLink(text);
    if (link) onLink(link);
    else if (!text.trim()) setError(t('Paste a link to a model on makerworld.com.'));
    else if (/https?:\/\//i.test(text)) setError(t('Tridi can only read MakerWorld links. For other sites, download the file and upload it here.'));
    else setError(t('Paste a link to a model on makerworld.com.'));
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        go(value);
      }}
    >
      <div>
        <h2>{t('Paste a MakerWorld link')}</h2>
        <p className="card-sub" style={{ marginBottom: 0 }}>
          {tr('Open the model on <b>makerworld.com</b> and copy its address, or tap <b>Share</b> and <b>Copy link</b> in the MakerWorld app.')}
        </p>
      </div>
      <Field label={t('MakerWorld link')} hint={error ?? undefined} className={error ? 'has-error' : ''}>
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://makerworld.com/en/models/…"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            const link = findMakerWorldLink(text);
            if (link) {
              e.preventDefault();
              setValue(link);
              onLink(link);
            }
          }}
        />
      </Field>
      <div>
        <button className="btn btn-primary">{t('Continue')}</button>
      </div>
    </form>
  );
}

/** Loads a MakerWorld model's profiles; null while loading. `retry` asks again after an error. */
function useMakerWorldModel(link: string) {
  const [model, setModel] = useState<MakerWorldModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setModel(null);
    setError(null);
    api<MakerWorldModel>(`/makerworld?link=${encodeURIComponent(link)}`)
      .then((m) => !cancelled && setModel(m))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [link, attempt]);
  return { model, error, retry: () => setAttempt((n) => n + 1) };
}

/** Step 1b: which profile and plates to print. Skipped when the model has only one of each. */
function MakerWorldStep({
  link,
  printers,
  onBack,
  onCreated,
}: {
  link: string;
  printers: PrinterWithAvailability[];
  onBack: () => void;
  onCreated: (info: UploadInfo) => void;
}) {
  const { model, error: loadError, retry } = useMakerWorldModel(link);
  const [choice, setChoice] = useState<MakerWorldChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const autoRef = useRef(false);

  async function create(c: MakerWorldChoice) {
    setBusy(true);
    setError(null);
    try {
      onCreated(await api<UploadInfo>('/uploads/makerworld', { body: { link, ...c } }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!model) return;
    const c = initialChoice(model, printers);
    setChoice(c);
    if (nothingToChoose(model) && !autoRef.current) {
      autoRef.current = true;
      void create(c);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  const back = (
    <button className="btn" onClick={onBack}>
      {t('Use a different link')}
    </button>
  );

  if (loadError || (error && (!model || nothingToChoose(model)))) {
    return (
      <>
        <div className="page-header">
          <div>
            <h1>{t('New print')}</h1>
          </div>
          {back}
        </div>
        <div className="card stack" style={{ maxWidth: 640 }}>
          <ErrorNote>{loadError ?? error}</ErrorNote>
          <p className="small muted fig-sm" style={{ overflowWrap: 'anywhere' }}>
            {link}
          </p>
          <div>
            <button className="btn btn-primary" onClick={() => (loadError || !model ? retry() : choice && void create(choice))}>
              {t('Try again')}
            </button>
          </div>
        </div>
      </>
    );
  }

  if (!model || !choice || nothingToChoose(model)) {
    return (
      <>
        <div className="page-header">
          <div>
            <h1>{t('New print')}</h1>
            <p>{model ? t('Setting up your print…') : t('Reading the model from MakerWorld…')}</p>
          </div>
          {back}
        </div>
        <Loading />
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Choose what to print')}</h1>
          <p>{model.designer ? tr('<b>{model}</b> by {designer}', { model: model.title, designer: model.designer }) : <b>{model.title}</b>}</p>
        </div>
        {back}
      </div>
      <div className="card stack-lg mw-step">
        <div className="mw-model">
          {model.imageUrl && <img src={model.imageUrl} alt="" referrerPolicy="no-referrer" />}
          <a href={model.url} target="_blank" rel="noreferrer" className="small row" style={{ gap: 'var(--space-1)' }}>
            <IconLink /> {t('Open on MakerWorld')}
          </a>
        </div>
        <MakerWorldPicker model={model} printers={printers} value={choice} onChange={setChoice} />
        {error && <ErrorNote>{error}</ErrorNote>}
        <div>
          <button className="btn btn-primary btn-lg" onClick={() => void create(choice)} disabled={busy || choice.plates.length === 0}>
            {busy ? <span className="spinner" /> : t('Continue')}
          </button>
        </div>
      </div>
    </>
  );
}

/** Step 2, left column, for a print from MakerWorld: its picture, the picked profile and plates. */
function MakerWorldPanel({
  upload,
  pick,
  colours,
  estimate,
  onChange,
}: {
  upload: UploadInfo;
  pick: MakerWorldPick;
  colours: number;
  estimate: string;
  onChange: () => void;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <>
      <div className="viewer-thumb">
        {upload.hasThumbnail && !broken ? (
          <img src={`/api/uploads/${upload.id}/thumbnail?v=${pick.profileId}`} alt={pick.profileTitle} onError={() => setBroken(true)} />
        ) : (
          <IconCube size={40} />
        )}
      </div>
      <div className="card card-tight stack">
        <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
          <div className="stack" style={{ gap: 'var(--space-1)', minWidth: 0 }}>
            <b style={{ overflowWrap: 'anywhere' }}>{pick.profileTitle}</b>
            <a href={pick.url} target="_blank" rel="noreferrer" className="small row" style={{ gap: 'var(--space-1)' }}>
              <IconLink /> {t('{model} on MakerWorld', { model: pick.designTitle })}
            </a>
            {pick.licence !== undefined && <LicenceLine licence={pick.licence} page={pick.url} />}
          </div>
          {pick.choices && (
            <button className="btn btn-sm" onClick={onChange}>
              {t('Change')}
            </button>
          )}
        </div>
        {pick.plateCount > 1 && pick.plateImages.length > 0 && (
          <div className="mw-plate-strip">
            {pick.plateImages.map((u, i) => (
              <figure key={u}>
                <img src={u} alt="" loading="lazy" referrerPolicy="no-referrer" />
                <figcaption className="fig-sm muted">{t('Plate {n}', { n: pick.plates[i] })}</figcaption>
              </figure>
            ))}
          </div>
        )}
        <div className="facts">
          {pick.plateCount > 1 && (
            <div className="fact">
              <div className="label">{t('Plates')}</div>
              <div className="value fig">
                {pick.plates.length === pick.plateCount ? t('All {n}', { n: pick.plateCount }) : t('{picked} of {n}', { picked: pick.plates.join(', '), n: pick.plateCount })}
              </div>
            </div>
          )}
          <div className="fact">
            <div className="label">{t('Colours')}</div>
            <div className="value fig">{colours}</div>
          </div>
          {pick.printer && (
            <div className="fact">
              <div className="label">{t('Made for')}</div>
              <div className="value">{pick.printer}</div>
            </div>
          )}
          <div className="fact">
            <div className="label">{t('Estimate')}</div>
            <div className="value">{estimate}</div>
          </div>
        </div>
      </div>
    </>
  );
}

/** Picking another profile or other plates for a MakerWorld draft. */
function ChangeProfile({
  uploadId,
  pick,
  printers,
  onClose,
  onSaved,
}: {
  uploadId: string;
  pick: MakerWorldPick;
  printers: PrinterWithAvailability[];
  onClose: () => void;
  onSaved: (info: UploadInfo) => void;
}) {
  const { model, error: loadError, retry } = useMakerWorldModel(pick.url);
  const [choice, setChoice] = useState<MakerWorldChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (model) setChoice(initialChoice(model, printers, { profileId: pick.profileId, plates: pick.plates }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  async function save() {
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<UploadInfo>(`/uploads/${uploadId}/makerworld`, { method: 'PUT', body: choice }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      wide
      title={t('Choose what to print')}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !choice || choice.plates.length === 0}>
            {busy ? <span className="spinner" /> : t('Use this')}
          </button>
        </>
      }
    >
      {loadError ? (
        <div className="stack">
          <ErrorNote>{loadError}</ErrorNote>
          <div>
            <button className="btn" onClick={retry}>
              {t('Try again')}
            </button>
          </div>
        </div>
      ) : !model || !choice ? (
        <Loading />
      ) : (
        <div className="stack-lg">
          <MakerWorldPicker model={model} printers={printers} value={choice} onChange={setChoice} />
          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
      )}
    </Modal>
  );
}

function SaveNote({ state }: { state: SaveState }) {
  if (state === 'error') return <span className="save-note is-error">{t("Couldn't save the draft. Check your connection.")}</span>;
  if (state === 'saving') return <span className="save-note">{t('Saving draft…')}</span>;
  return <span className="save-note">{t('Saved as a draft, so you can leave and finish it later.')}</span>;
}

function UploadBox({ onFile, progress, error, onCancel }: { onFile: (f: File) => void; progress: number | null; error: string | null; onCancel: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const busy = progress !== null;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files[0];
    if (f && !busy) onFile(f);
  };

  return (
    <div className="stack">
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onClick={() => !busy && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
      >
        <div className="icon">
          <IconUpload size={24} />
        </div>
        {busy ? (
          <div className="stack" style={{ width: '100%', maxWidth: 280 }}>
            <strong>{progress! < 1 ? t('Uploading… {pct}', { pct: pct(Math.round(progress! * 100)) }) : t('Analysing model…')}</strong>
            <Meter value={progress!} />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                onCancel();
              }}
            >
              {t('Cancel')}
            </button>
          </div>
        ) : (
          <>
            <strong>{t('Drop your model here')}</strong>
            <span className="muted">{t('or click to choose a file')}</span>
            <span className="fig-sm muted">.3mf · .stl · .obj · .gcode.3mf · .gcode</span>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = '';
          }}
        />
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

function QuoteSummary(props: {
  quote: Quote | null;
  loading: boolean;
  stale: boolean;
  error: string | null;
  paymentInfo: string;
  spools: Filament[];
  agreed: boolean;
  setAgreed: (v: boolean) => void;
  submitting: boolean;
  onSubmit: () => void;
  canSubmitExtra: boolean;
  quantity: number;
  /** The model's licence, when it's from MakerWorld and somebody else prints it. */
  licence?: string;
}) {
  const { quote: q } = props;
  if (props.error && !q) return <ErrorNote>{props.error}</ErrorNote>;
  if (props.loading || !q) {
    return (
      <section className="card summary">
        <Loading />
      </section>
    );
  }
  const c = q.cost;
  const parts = c.material + c.electricity + c.machine + c.markup + c.fee;
  const rounding = !c.minimumApplied && c.total - parts > 0.005 ? c.total - parts : 0;
  const multi = q.slots.length > 1;
  const slicing = q.slicing.status === 'queued' || q.slicing.status === 'running';
  const badge =
    q.source === 'slicer'
      ? { tone: 'done' as const, text: t('Exact (sliced by Bambu Studio)') }
      : q.approximate && slicing
        ? { tone: 'queued' as const, text: t('Calculating exact numbers…') }
        : q.source === 'geometry'
          ? { tone: 'neutral' as const, text: t('Estimate') }
          : q.approximate
            ? { tone: 'neutral' as const, text: t('Approximate') }
            : q.source === 'makerworld'
              ? { tone: 'neutral' as const, text: t('From MakerWorld') }
              : { tone: 'done' as const, text: t('Exact (from your file)') };

  return (
    <section className="card summary stack-lg" style={{ opacity: props.stale ? 0.7 : 1, transition: 'opacity .15s' }}>
      <div className="row-between">
        <h2>{t('Summary')}</h2>
        <Badge tone={badge.tone}>{badge.text}</Badge>
      </div>
      {slicing && (
        <div className="slicing-note">
          <span className="spinner" />
          <span>{t("Slicing with the printer's settings for the exact time, filament and price. This usually takes a few seconds.")}</span>
        </div>
      )}

      <div className="stats">
        <div className="stat">
          <div className="label">{t('Print time')}</div>
          <div className="value">{duration(q.timeS)}</div>
          {props.quantity > 1 && <div className="sub">{t('{time} per copy', { time: duration(q.unitTimeS) })}</div>}
        </div>
        <div className="stat">
          <div className="label">{t('Filament')}</div>
          <div className="value">{grams(q.grams)}</div>
          <div className="sub">{decimal(q.meters, 1)} m</div>
        </div>
        <div className="stat">
          <div className="label">{t('Ready around')}</div>
          <div className="value">{clock(q.endAt)}</div>
          {q.startAt && <div className="sub">{t('starts {rel}', { rel: relative(q.startAt) })}</div>}
        </div>
      </div>

      <table className="cost-table">
        <tbody>
          {multi ? (
            q.slots.map((s) => {
              const f = props.spools.find((x) => x.id === s.filamentId);
              return (
                <tr key={s.slot}>
                  <td>
                    <span className="row" style={{ gap: 'var(--space-2)' }}>
                      {f && <Swatch hex={f.colorHex} size={14} />}
                      {f ? `${f.colorName} ${f.material}` : t('Colour {n}', { n: s.slot })} <span className="muted small fig">{grams(s.grams)}</span>
                    </span>
                  </td>
                  <td>{money(s.cost)}</td>
                </tr>
              );
            })
          ) : (
            <tr>
              <td>{t('Filament ({grams})', { grams: grams(q.grams) })}</td>
              <td>{money(c.material)}</td>
            </tr>
          )}
          {c.electricity > 0 && (
            <tr>
              <td>{t('Electricity')}</td>
              <td>{money(c.electricity)}</td>
            </tr>
          )}
          {c.machine > 0 && (
            <tr>
              <td>{t('Printer time ({time})', { time: duration(q.timeS) })}</td>
              <td>{money(c.machine)}</td>
            </tr>
          )}
          {c.markup > 0 && (
            <tr>
              <td>{t('Service')}</td>
              <td>{money(c.markup)}</td>
            </tr>
          )}
          {c.fee > 0 && (
            <tr>
              <td>{t('Handling')}</td>
              <td>{money(c.fee)}</td>
            </tr>
          )}
          {c.minimumApplied && (
            <tr className="sub">
              <td>{t('Minimum charge applies')}</td>
              <td />
            </tr>
          )}
          {rounding > 0 && (
            <tr className="sub">
              <td>{t('Rounded up')}</td>
              <td>{money(rounding)}</td>
            </tr>
          )}
          <tr className="total">
            <td>{t('Total')}</td>
            <td>{money(c.total)}</td>
          </tr>
        </tbody>
      </table>

      <Issues issues={q.issues} />
      {props.licence !== undefined && c.total > 0 && <LicenceNotice licence={props.licence} />}

      {props.paymentInfo && (
        <div className="job-note">
          <b>{t('How to pay:')} </b>
          {props.paymentInfo}
        </div>
      )}

      <label className="check">
        <input type="checkbox" checked={props.agreed} onChange={(e) => props.setAgreed(e.target.checked)} disabled={!q.canSubmit} />
        <span className="figs">{tr("I'd like this printed and will pay <b>{total}</b>.", { total: money(c.total) })}</span>
      </label>
      <button
        className="btn btn-primary btn-lg btn-block"
        onClick={props.onSubmit}
        disabled={!q.canSubmit || !props.agreed || props.submitting || props.stale || slicing || !props.canSubmitExtra}
      >
        {props.submitting ? <span className="spinner" /> : slicing ? t('Waiting for the exact price…') : t('Send print request')}
      </button>
      <p className="small muted" style={{ textAlign: 'center' }}>
        {tr('You can cancel any time before it starts, from <link>My prints</link>.', {}, { link: (c) => <Link to="/prints">{c}</Link> })}
      </p>
    </section>
  );
}
