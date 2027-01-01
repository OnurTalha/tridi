import type {
  CostBreakdown,
  Filament,
  MakerSettings,
  ModelAnalysis,
  Printer,
  PrinterAvailability,
  PrintSettings,
  Quote,
  QuoteIssue,
  QuoteSlot,
  SlicedInfo,
} from '../shared/types.ts';
import { platesFor } from '../shared/plates.ts';
import { isOtherPrinter, modelKey, versionFor } from '../shared/printer-model.ts';

// Tunables for the geometry-based estimate. These are rough on purpose; the per-printer
// flow rate is the main calibration knob.
const LAYER_OVERHEAD_S = 1.8; // travel, z-hop, layer change
const MIN_LAYER_TIME_S = 5; // slicers slow down tiny layers so they can cool
const SUPPORT_FRACTION = 0.15; // extra material when supports are on, as a fraction of model volume
const PURGE_LINE_MM3 = 400; // prime line / skirt per print
const COLOR_CHANGE_S = 55; // AMS-style filament swap
const COLOR_CHANGE_G = 0.4; // flushed material per swap
const DEFAULT_DENSITY = 1.24;

/** Build areas (mm) of Bambu printers that MakerWorld profiles are made for, by normalised name. */
const BAMBU_BEDS: Record<string, [number, number, number]> = {
  a1mini: [180, 180, 180],
  a1: [256, 256, 256],
  p1p: [256, 256, 256],
  p1s: [256, 256, 256],
  p2s: [256, 256, 256],
  x1: [256, 256, 256],
  x1carbon: [256, 256, 256],
  x1e: [256, 256, 256],
  h2d: [350, 320, 325],
  h2s: [340, 320, 340],
  h2c: [330, 320, 325],
  h2dpro: [350, 320, 325],
  h3c: [330, 320, 325],
  a2l: [330, 320, 325],
  x2d: [256, 256, 260],
  p3c: [256, 256, 260],
};

export interface QuoteContext {
  analysis: ModelAnalysis;
  printer: Printer;
  availability: PrinterAvailability | undefined;
  settings: PrintSettings;
  quantity: number;
  /** Chosen spool for each slot of the model. */
  slotFilaments: Map<number, Filament | null>;
  /** The settings of the printer's Maker. */
  app: MakerSettings;
  /** Exact numbers from server-side slicing, when ready. */
  slicerResult?: SlicedInfo | null;
  slicing: Quote['slicing'];
  /** Which sliced file the layer preview can show. */
  layers: Quote['layers'];
}

const filamentArea = (diameter: number) => Math.PI * (diameter / 2) ** 2;

function gramsToMeters(grams: number, f: Filament | null): number {
  const density = f?.density || DEFAULT_DENSITY;
  const area = filamentArea(f?.diameter || 1.75);
  return grams / density / area; // g / (g/cm³) = cm³ = 1000 mm³; / mm² = mm * 1000 → m
}

function metersToGrams(meters: number, f: Filament | null): number {
  const density = f?.density || DEFAULT_DENSITY;
  return meters * filamentArea(f?.diameter || 1.75) * density; // m * mm² = 1000 mm³ = cm³
}

function roundUp(value: number, step: number): number {
  if (!(step > 0)) return Math.round(value * 100) / 100;
  return Math.ceil(value / step - 1e-9) * step;
}

function fits(size: [number, number, number], p: Printer): 'yes' | 'rotated' | 'no' {
  const [x, y, z] = size;
  if (z > p.buildZ) return 'no';
  if (x <= p.buildX && y <= p.buildY) return 'yes';
  if (y <= p.buildX && x <= p.buildY) return 'rotated';
  return 'no';
}

const sameMaterial = (a: string, b: string) => {
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '');
  const x = norm(a), y = norm(b);
  return x.startsWith(y) || y.startsWith(x);
};

export function computeQuote(ctx: QuoteContext): Quote {
  const { analysis, printer, settings, app } = ctx;
  const quantity = Math.max(1, Math.floor(ctx.quantity));
  const issues: QuoteIssue[] = [];
  const slots: QuoteSlot[] = [];
  let unitTimeS: number;
  let timeS: number;
  let plateCount: number;
  const mw = analysis.makerworld ?? null;
  // MakerWorld has numbers for most of the printers a profile works on, not just the one it was made for.
  const version = mw && isOtherPrinter(mw.printer, printer.model) ? versionFor(mw.versions, printer) : undefined;
  const fileSliced = version?.sliced ?? (analysis.sliced && analysis.sliced.timeS > 0 ? analysis.sliced : null);
  const madeForOther = !!fileSliced && isOtherPrinter(fileSliced.printerModel, printer.model);
  // A project saved with slicing results for another printer: those only stand in until it's sliced for this one.
  const project = analysis.format === '3mf';
  const exact = (project && madeForOther ? ctx.slicerResult : null) ?? fileSliced ?? ctx.slicerResult ?? null;
  const source: Quote['source'] = !exact ? 'geometry' : exact === ctx.slicerResult ? 'slicer' : mw ? 'makerworld' : 'sliced';
  const approximate = source === 'geometry' || (source !== 'slicer' && madeForOther);
  const slicingNow = ctx.slicing.status === 'queued' || ctx.slicing.status === 'running';

  if (exact) {
    unitTimeS = exact.timeS;
    plateCount = Math.max(1, exact.plates);
    // Each copy is another run of the same plate, with a changeover between runs.
    timeS = unitTimeS * quantity + (quantity - 1) * app.changeoverMinutes * 60;
    // Filament the slicer used in slots the model analysis didn't list (e.g. support material) goes to the first slot.
    const extra = exact.filaments.filter((f) => !analysis.slots.some((s) => s.slot === f.slot)).reduce((sum, f) => sum + f.grams, 0);
    analysis.slots.forEach((s, i) => {
      const f = ctx.slotFilaments.get(s.slot) ?? null;
      const sf = exact.filaments.find((x) => x.slot === s.slot);
      const unitGrams = (sf && sf.grams > 0 ? sf.grams : metersToGrams(sf?.meters ?? 0, f)) + (i === 0 ? extra : 0);
      const grams = unitGrams * quantity;
      slots.push({ slot: s.slot, filamentId: f?.id ?? null, grams, meters: gramsToMeters(grams, f), cost: 0 });
    });
    if (exact.plates > 1) {
      issues.push({ level: 'info', message: mw ? `Includes the ${exact.plates} plates you picked.` : `Includes all ${exact.plates} plates in this file.` });
    }
    if (source === 'slicer') {
      issues.push({ level: 'info', message: `Exact numbers: sliced with Bambu Studio using ${printer.name}'s profile and your settings.` });
    }
  } else {
    const mesh = analysis.mesh;
    if (!mesh) throw new Error('No mesh to estimate from.');
    const lh = settings.layerHeight;
    const lineWidth = printer.nozzle * 1.05;
    const wallT = settings.walls * lineWidth;
    const topBottomT = Math.max(0.6, 4 * lh);
    const shellT = 0.6 * wallT + 0.4 * topBottomT;
    const flow = printer.flowRate * Math.min(1.5, Math.max(0.45, (lh / 0.2) ** 0.75));
    const estimate = (volume: number, area: number, height: number) => {
      const shell = Math.min(volume, area * shellT);
      const infill = (volume - shell) * (settings.infill / 100);
      const supports = settings.supports ? volume * SUPPORT_FRACTION : 0;
      const extruded = shell + infill + supports; // mm³ per copy
      const layers = Math.max(1, Math.ceil(height / lh));
      return { extruded, layers, timeS: layers * Math.max(extruded / layers / flow + LAYER_OVERHEAD_S, MIN_LAYER_TIME_S) };
    };

    // Each plate is a print of its own, with its own layers. Usually there's just one.
    const layout = platesFor(mesh, printer.buildX, printer.buildY);
    const plates = layout
      ? layout.plates.map((pl) => {
          const parts = pl.parts.map((i) => mesh.partList![i]);
          const sum = (k: 'volume' | 'area') => parts.reduce((s, p) => s + p[k], 0);
          const height = layout.moves ? Math.max(...parts.map((p) => p.max[2] - p.min[2])) : Math.max(...parts.map((p) => p.max[2])) - Math.min(...parts.map((p) => p.min[2]));
          return estimate(sum('volume'), sum('area'), height);
        })
      : [estimate(mesh.volume, mesh.area, mesh.size[2])];
    plateCount = plates.length;
    const extruded = plates.reduce((s, p) => s + p.extruded, 0);
    const layers = plates.reduce((s, p) => s + p.layers, 0);
    const colorChanges = analysis.slots.length > 1 ? Math.round(layers * (analysis.slots.length - 1) * 0.5) : 0;

    // Between plates the printer is cleared and warms up again.
    const betweenPlates = (plates.length - 1) * (app.changeoverMinutes + app.startupMinutes) * 60;
    unitTimeS = plates.reduce((s, p) => s + p.timeS, 0) + colorChanges * COLOR_CHANGE_S + betweenPlates;
    timeS = app.startupMinutes * 60 + unitTimeS * quantity;
    if (layout) {
      issues.push({
        level: 'info',
        message:
          layout.source === 'file'
            ? `Includes all ${plates.length} plates in this file.`
            : `The parts don't fit on one plate together, so this is estimated as ${plates.length} plates, printed one after the other.`,
      });
    }

    for (const s of analysis.slots) {
      const f = ctx.slotFilaments.get(s.slot) ?? null;
      const density = f?.density || DEFAULT_DENSITY;
      const unitGrams = ((extruded * s.share) / 1000) * density + colorChanges * COLOR_CHANGE_G * s.share;
      const purge = ((PURGE_LINE_MM3 * plates.length * s.share) / 1000) * density;
      const grams = unitGrams * quantity + purge;
      slots.push({ slot: s.slot, filamentId: f?.id ?? null, grams, meters: gramsToMeters(grams, f), cost: 0 });
    }

    if (!slicingNow) {
      issues.push({
        level: ctx.slicing.status === 'failed' ? 'warning' : 'info',
        message:
          ctx.slicing.status === 'failed'
            ? `Couldn't slice this automatically (${ctx.slicing.message ?? 'unknown error'}), so these numbers are estimated from the model shape (±25%).`
            : (ctx.slicing.message ??
              'Estimated from the model shape, so actual time and filament can differ by roughly ±25%. Uploading a sliced file (.gcode.3mf) gives exact numbers.'),
      });
    }
    if (colorChanges > 0) {
      issues.push({ level: 'info', message: `Multi-colour: about ${colorChanges} filament swaps are included in the estimate.` });
    }
  }

  // Filament checks and material cost. The same spool may be used for several slots.
  let material = 0;
  const needBySpool = new Map<number, { f: Filament; grams: number }>();
  for (const slot of slots) {
    const f = ctx.slotFilaments.get(slot.slot) ?? null;
    const label = analysis.slots.length > 1 ? `colour ${slot.slot}` : 'your print';
    if (!f) {
      issues.push({ level: 'error', message: `Pick a filament for ${label}.` });
      continue;
    }
    const need = needBySpool.get(f.id) ?? { f, grams: 0 };
    need.grams += slot.grams;
    needBySpool.set(f.id, need);
    const wanted = analysis.slots.find((s) => s.slot === slot.slot)?.type;
    if (wanted && !sameMaterial(wanted, f.material)) {
      issues.push({ level: 'warning', message: `The file expects ${wanted} for ${label}, but you picked ${f.material}.` });
    }
    slot.cost = filamentCost(slot.grams, f.costPerKg, app);
    material += slot.cost;
  }
  for (const { f, grams } of needBySpool.values()) {
    if (!f.active) issues.push({ level: 'error', message: `${f.colorName} ${f.material} is no longer available.` });
    else if (f.available < grams) {
      issues.push({
        level: 'error',
        message: `Not enough ${f.colorName} ${f.material}: this needs ${Math.ceil(grams)} g but only ${Math.max(0, Math.floor(f.available))} g is free.`,
      });
    }
  }

  // Printer checks.
  if (!printer.active) issues.push({ level: 'error', message: `${printer.name} is no longer in service.` });
  if (analysis.slots.length > printer.maxColors) {
    issues.push({
      level: 'error',
      message: `This print uses ${analysis.slots.length} filaments, but ${printer.name} can only load ${printer.maxColors} at a time.`,
    });
  }
  if (analysis.mesh) {
    const fit = fits(analysis.mesh.maxPartSize, printer);
    const [x, y, z] = analysis.mesh.maxPartSize.map(Math.round);
    if (fit === 'no') {
      issues.push({
        level: 'warning',
        message: `At ${x} × ${y} × ${z} mm the model is bigger than ${printer.name}'s build area (${printer.buildX} × ${printer.buildY} × ${printer.buildZ} mm). It may need scaling or splitting.`,
      });
    }
  }
  if (approximate && fileSliced && !slicingNow) {
    if (project && ctx.slicing.status === 'failed') {
      issues.push({ level: 'warning', message: `Bambu Studio couldn't slice the file for ${printer.name} (${ctx.slicing.message ?? 'unknown error'}).` });
    }
    issues.push({
      level: 'warning',
      message: mw
        ? `These are MakerWorld's numbers for the ${mw.printer}. On ${printer.name}, time, filament and price can be quite different.`
        : project
          ? `The numbers in this file are for a ${fileSliced.printerModel}. On ${printer.name}, time, filament and price can be quite different.`
          : `This file was sliced for a ${fileSliced.printerModel}, not a ${printer.model}.`,
    });
  }
  if (mw) {
    if (version) issues.push({ level: 'info', message: `Time and filament are MakerWorld's numbers for this profile on the ${version.printer}. The Maker may correct them before printing.` });
    else if (!approximate) issues.push({ level: 'info', message: "Time and filament are MakerWorld's numbers for this profile." });
    const bed = mw.printer ? BAMBU_BEDS[modelKey(mw.printer)] : undefined;
    // MakerWorld only has numbers for printers it fits on.
    if (!version && bed && (bed[0] > printer.buildX || bed[1] > printer.buildY || bed[2] > printer.buildZ)) {
      issues.push({ level: 'warning', message: `This profile was made for the ${mw.printer}, which has a bigger build area than ${printer.name}. The Maker will check that it fits.` });
    }
    if (mw.needsPurchase) issues.push({ level: 'warning', message: 'This model has to be bought on MakerWorld before it can be printed.' });
  }
  if (ctx.availability && !ctx.availability.available) {
    issues.push({ level: 'warning', message: `${printer.name} is currently ${printer.status}. Your print will wait until it is back.` });
  }

  const cost = costOf(material, timeS, printer, app);
  const startAt = ctx.availability?.nextFreeAt ?? null;
  const endAt = startAt ? new Date(Date.parse(startAt) + timeS * 1000).toISOString() : null;
  const grams = slots.reduce((s, x) => s + x.grams, 0);

  return {
    source,
    approximate,
    slicing: ctx.slicing,
    layers: ctx.layers,
    timeS: Math.round(timeS),
    unitTimeS: Math.round(unitTimeS),
    plates: plateCount,
    grams: round2(grams),
    meters: round2(slots.reduce((s, x) => s + x.meters, 0)),
    slots: slots.map((s) => ({ ...s, grams: round2(s.grams), meters: round2(s.meters), cost: round2(s.cost) })),
    cost,
    startAt,
    endAt,
    paymentInfo: app.paymentInfo,
    issues,
    canSubmit: !issues.some((i) => i.level === 'error'),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What some filament costs, with the Maker's allowance for waste. */
export const filamentCost = (grams: number, costPerKg: number, app: MakerSettings) => (grams / 1000) * costPerKg * (1 + app.wastePct / 100);

/** The price of a print, from what its filament costs and how long it takes. Without a printer, its electricity and hours aren't counted. */
export function costOf(material: number, timeS: number, printer: Printer | null, app: MakerSettings): CostBreakdown {
  const hours = timeS / 3600;
  const electricity = ((printer?.powerWatts ?? 0) / 1000) * hours * app.electricityPrice;
  const machine = hours * (printer?.hourlyRate ?? 0);
  const subtotal = material + electricity + machine;
  const markup = subtotal * (app.markupPct / 100);
  let total = subtotal + markup + app.baseFee;
  const minimumApplied = total < app.minCharge;
  if (minimumApplied) total = app.minCharge;
  total = roundUp(total, app.roundTo);
  return {
    material: round2(material),
    electricity: round2(electricity),
    machine: round2(machine),
    markup: round2(markup),
    fee: round2(app.baseFee),
    minimumApplied,
    total: round2(total),
  };
}
