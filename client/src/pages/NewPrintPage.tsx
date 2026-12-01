import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage, uploadModel } from '../api.ts';
import { useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { autoPickFilaments } from '../lib/color.ts';
import { pct, t, tm, tr } from '../lib/i18n.tsx';
import { clock, decimal, duration, fileSize, grams, mm, money, relative, titleFromFilename, titleFromUrl } from '../lib/format.ts';
import { ModelViewer } from '../components/ModelViewer.tsx';
import { availabilityText } from '../components/PrinterCard.tsx';
import { DraftList, announceDraftsChanged, useDrafts } from '../components/DraftList.tsx';
import { Badge, Empty, ErrorNote, Field, Issues, Loading, Meter, Segmented, Stepper, Swatch, Switch } from '../components/ui.tsx';
import { IconCube, IconUpload } from '../components/icons.tsx';
import { DEFAULT_PRINT_SETTINGS, DRAFT_DAYS, INFILL_OPTIONS, LAYER_HEIGHTS } from '../../../shared/presets.ts';
import type {
  Filament,
  Job,
  PrintDraft,
  PrinterWithAvailability,
  PrintSettings,
  Quote,
  QuoteRequest,
  UploadInfo,
} from '../../../shared/types.ts';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** Wait this long after the last change before autosaving the draft. */
const SAVE_DELAY_MS = 800;

const ACCEPT = '.3mf,.stl,.obj,.gcode,.gco';

/** Earliest available printer that can load enough colours. */
function bestPrinter(list: PrinterWithAvailability[], colors: number): PrinterWithAvailability {
  const score = (p: PrinterWithAvailability) =>
    (p.availability.available ? 0 : 2e13) + (p.maxColors >= colors ? 0 : 1e13) + Date.parse(p.availability.nextFreeAt ?? '2100-01-01');
  return [...list].sort((a, b) => score(a) - score(b))[0];
}

/** Very rough grams from volume, only used to pre-pick spools with enough stock. */
const roughGrams = (a: UploadInfo['analysis']) => (a.mesh ? (a.mesh.volume / 1000) * 1.24 * 0.45 : 0);

export function NewPrintPage() {
  const { settings } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const printers = useApi<PrinterWithAvailability[]>('/printers');
  const filaments = useApi<Filament[]>('/filaments');
  const drafts = useDrafts();
  // The draft being edited lives in the URL, so refresh, back/forward and links all return to it.
  const [params, setParams] = useSearchParams();
  const draftId = params.get('draft');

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
  const sliced = !!analysis?.sliced && analysis.sliced.timeS > 0;
  const printer = printers.data?.find((p) => p.id === printerId) ?? null;
  // Spools already loaded in a printer come first: they print without a filament swap.
  const spools = useMemo(
    () => [...(filaments.data ?? [])].sort((a, b) => Number(!!b.loadedIn) - Number(!!a.loadedIn)),
    [filaments.data],
  );
  const firstSlot = analysis?.slots[0];
  const primaryHex = spools.find((f) => f.id === picks[firstSlot?.slot ?? -1])?.colorHex ?? firstSlot?.color ?? '#9aa3af';

  /** Fills the form from an upload: a fresh one gets defaults, a resumed draft gets what was saved. */
  function applyUpload(info: UploadInfo, resume: boolean) {
    const d: PrintDraft = (resume && info.draft) || {};
    const proj = info.analysis.project;
    setUpload(info);
    setQuote(null);
    setQuoteError(null);
    const fallbackTitle = titleFromFilename(info.filename);
    if (resume) {
      setTitle(d.title?.trim() ? d.title : fallbackTitle);
      setNotes(d.notes ?? '');
      setSourceUrl(d.sourceUrl ?? '');
      setQuantity(d.quantity ?? 1);
    } else {
      setTitle((cur) => cur || fallbackTitle); // keep a name taken from a MakerWorld link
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
      // Spools that were deleted since are left unpicked.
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
    const list = printers.data ?? [];
    const keep = d.printerId != null && list.some((p) => p.id === d.printerId) ? d.printerId : null;
    setPrinterId(keep ?? (list.length ? bestPrinter(list, info.analysis.slots.length).id : null));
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
    setPrinterId(bestPrinter(printers.data, analysis?.slots.length ?? 1).id);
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
        <Empty title={t('No printers available yet')}>{t('The owner needs to add a printer before you can send prints.')}</Empty>
      </div>
    );
  }

  // Opening a draft from the URL.
  if (draftId && draftId !== loadedId) return <Loading />;

  // ---------- Step 1: upload ----------
  if (!upload) {
    return (
      <>
        <div className="page-header">
          <div>
            <h1>{t('New print')}</h1>
            <p>{t('Upload a model to see how long it takes, how much filament it uses and what it costs.')}</p>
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
          <UploadBox onFile={handleFile} progress={progress} error={uploadError} onCancel={() => abortRef.current?.()} />
          <div className="card stack">
            <h2>{t('Found it on MakerWorld?')}</h2>
            <ol className="steps">
              <li>
                {printers.data[0]?.model
                  ? tr('Open the model on <b>makerworld.com</b> and pick a print profile for the <b>{model}</b> if there is one.', { model: printers.data[0].model })
                  : tr('Open the model on <b>makerworld.com</b> and pick a print profile.')}
              </li>
              <li>
                {tr(
                  'Click <b>Download 3MF</b> (or <b>Open in Bambu Studio</b> and slice it, then <b>Export plate sliced file</b> for exact numbers).',
                )}
              </li>
              <li>{t('Drop the file into the box here.')}</li>
            </ol>
            <Field label={t('MakerWorld link (optional)')} hint={t('So the owner can see the original page and print settings.')}>
              <input
                type="url"
                placeholder="https://makerworld.com/en/models/…"
                value={sourceUrl}
                onChange={(e) => {
                  setSourceUrl(e.target.value);
                  const fromUrl = titleFromUrl(e.target.value);
                  if (fromUrl) setTitle(fromUrl);
                }}
              />
            </Field>
            <p className="small muted">
              {tr(
                'Designed it yourself? Export it as <b>.3mf</b> or <b>.stl</b> from your CAD app. Sliced files (<b>.gcode.3mf</b>, <b>.gcode</b>) give the most accurate time and price.',
              )}
            </p>
          </div>
        </div>
      </>
    );
  }

  // ---------- Step 2: configure & quote ----------
  const slots = analysis!.slots;
  const multi = slots.length > 1;
  const layerOptions = (
    LAYER_HEIGHTS.some((l) => Math.abs(l.value - ps.layerHeight) < 1e-6)
      ? LAYER_HEIGHTS
      : [...LAYER_HEIGHTS, { value: ps.layerHeight, label: 'From file', hint: `${ps.layerHeight} mm` }].sort((a, b) => a.value - b.value)
  ).map((o) => ({ ...o, label: t(o.label), hint: `${decimal(o.value, 2)} mm` }));
  const infillOptions = INFILL_OPTIONS.map((o) => ({ ...o, label: t(o.label), hint: pct(o.value) }));
  const mesh = analysis!.mesh;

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
            {t('Use a different file')}
          </button>
        </div>
      </div>

      <div className="new-layout">
        <div className="left">
          {analysis!.hasPreview ? (
            <ModelViewer
              url={`/api/uploads/${upload.id}/preview`}
              color={primaryHex}
              plate={printer ? { x: printer.buildX, y: printer.buildY } : undefined}
              captureRef={captureRef}
              onReady={() => setViewerReadyFor(upload.id)}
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
          <div className="card card-tight stack">
            <div className="row-between">
              <span className="fig-sm" style={{ overflowWrap: 'anywhere' }}>
                {upload.filename}
              </span>
              <span className="fig-sm muted nowrap">{fileSize(upload.size)}</span>
            </div>
            <div className="facts">
              {mesh && (
                <div className="fact">
                  <div className="label">{t('Size (mm)')}</div>
                  <div className="value fig">
                    {mm(mesh.size[0])} × {mm(mesh.size[1])} × {mm(mesh.size[2])}
                  </div>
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
                  {sliced || quote?.source === 'slicer'
                    ? t('Exact')
                    : quote?.slicing.status === 'queued' || quote?.slicing.status === 'running'
                      ? t('Slicing…')
                      : t('Approximate')}
                </div>
              </div>
            </div>
            {analysis!.warnings.length > 0 && <Issues issues={analysis!.warnings.map((message) => ({ level: 'warning' as const, message }))} />}
          </div>
        </div>

        <div className="stack-lg">
          <section className="card stack">
            <h2>{t('About this print')}</h2>
            <Field label={t('Name')}>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
            </Field>
            <Field label={t('Link (optional)')} hint={t('MakerWorld, Printables or wherever it came from.')}>
              <input type="url" placeholder="https://makerworld.com/en/models/…" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
            </Field>
          </section>

          <section className="card">
            <h2>{t('Printer')}</h2>
            <p className="card-sub">{t('Shows when each printer could start your print.')}</p>
            <div className="option-list">
              {printers.data!.map((p) => (
                <button key={p.id} type="button" className={`option-card ${p.id === printerId ? 'on' : ''}`} onClick={() => setPrinterId(p.id)}>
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
          </section>

          <section className="card">
            <h2>{multi ? t('Colours') : t('Filament')}</h2>
            <p className="card-sub">
              {multi ? t('This model uses {n} filaments. Pick a spool for each.', { n: slots.length }) : t('Pick the colour you want. Greyed-out spools have run out.')}
              {spools.some((f) => f.loadedIn) && ` ${t('Spools marked AMS are loaded right now.')}`}
            </p>
            {spools.length === 0 ? (
              <p className="muted">{t('No filament is listed yet, so the owner needs to add some first.')}</p>
            ) : (
              slots.map((slot) => {
                const need = quote?.slots.find((s) => s.slot === slot.slot)?.grams ?? 0;
                return (
                  <div className="slot" key={slot.slot}>
                    {(multi || slot.color || slot.type) && (
                      <div className="slot-head">
                        <b>{multi ? t('Colour {n}', { n: slot.slot }) : t('Your file uses')}</b>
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
                {sliced ? t('Your file is already sliced, so its own settings are used.') : t('Defaults work well for most things.')}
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
            <Field label={t('Anything the owner should know? (optional)')}>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("e.g. it's a gift, needed by Friday, print it upside down…")} maxLength={2000} />
            </Field>
          </section>

          <QuoteSummary
            quote={quote}
            loading={quoting && !quote}
            error={quoteError}
            paymentInfo={settings.paymentInfo}
            spools={spools}
            agreed={agreed}
            setAgreed={setAgreed}
            submitting={submitting}
            stale={quoting}
            onSubmit={submit}
            canSubmitExtra={title.trim().length > 0}
            quantity={quantity}
          />
        </div>
      </div>
    </>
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
    q.source === 'sliced'
      ? { tone: 'done' as const, text: t('Exact (from your file)') }
      : q.source === 'slicer'
        ? { tone: 'done' as const, text: t('Exact (sliced by Bambu Studio)') }
        : slicing
          ? { tone: 'queued' as const, text: t('Calculating exact numbers…') }
          : { tone: 'neutral' as const, text: t('Estimate') };

  return (
    <section className="card summary stack-lg" style={{ opacity: props.stale ? 0.7 : 1, transition: 'opacity .15s' }}>
      <div className="row-between">
        <h2>{t('Summary')}</h2>
        <Badge tone={badge.tone}>{badge.text}</Badge>
      </div>
      {slicing && (
        <div className="slicing-note">
          <span className="spinner" />
          <span>{t("Slicing with your printer's settings for the exact time, filament and price. This usually takes a few seconds.")}</span>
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
