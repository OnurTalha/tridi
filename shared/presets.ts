// Starting values for the add-printer / add-spool forms. All fields stay editable.

export interface PrinterPreset {
  model: string;
  buildX: number;
  buildY: number;
  buildZ: number;
  maxColors: number;
  /** Average effective throughput (mm³/s) for time estimates — calibrate against your slicer. */
  flowRate: number;
  powerWatts: number;
}

export const PRINTER_PRESETS: PrinterPreset[] = [
  { model: 'Bambu Lab X1 Carbon', buildX: 256, buildY: 256, buildZ: 256, maxColors: 4, flowRate: 8, powerWatts: 140 },
  { model: 'Bambu Lab P1S', buildX: 256, buildY: 256, buildZ: 256, maxColors: 4, flowRate: 8, powerWatts: 120 },
  { model: 'Bambu Lab P1P', buildX: 256, buildY: 256, buildZ: 256, maxColors: 1, flowRate: 8, powerWatts: 110 },
  { model: 'Bambu Lab A1', buildX: 256, buildY: 256, buildZ: 256, maxColors: 4, flowRate: 7, powerWatts: 100 },
  { model: 'Bambu Lab A1 mini', buildX: 180, buildY: 180, buildZ: 180, maxColors: 4, flowRate: 5.5, powerWatts: 80 },
  { model: 'Bambu Lab H2D', buildX: 350, buildY: 320, buildZ: 325, maxColors: 4, flowRate: 9, powerWatts: 200 },
  { model: 'Prusa MK4S', buildX: 250, buildY: 210, buildZ: 220, maxColors: 1, flowRate: 7, powerWatts: 90 },
  { model: 'Prusa Core One', buildX: 250, buildY: 220, buildZ: 270, maxColors: 1, flowRate: 7.5, powerWatts: 100 },
  { model: 'Creality K1', buildX: 220, buildY: 220, buildZ: 250, maxColors: 1, flowRate: 8, powerWatts: 150 },
  { model: 'Creality Ender-3 V3', buildX: 220, buildY: 220, buildZ: 250, maxColors: 1, flowRate: 5, powerWatts: 120 },
];

export interface MaterialPreset {
  name: string;
  density: number;
}

export const MATERIAL_PRESETS: MaterialPreset[] = [
  { name: 'PLA', density: 1.24 },
  { name: 'PLA Matte', density: 1.32 },
  { name: 'PLA Silk', density: 1.24 },
  { name: 'PLA-CF', density: 1.22 },
  { name: 'PETG', density: 1.27 },
  { name: 'PETG-CF', density: 1.25 },
  { name: 'ABS', density: 1.04 },
  { name: 'ASA', density: 1.07 },
  { name: 'TPU', density: 1.21 },
  { name: 'PC', density: 1.2 },
  { name: 'PA (Nylon)', density: 1.14 },
  { name: 'PVA', density: 1.23 },
  { name: 'HIPS', density: 1.04 },
];

/** Quality presets offered for unsliced models. */
export const LAYER_HEIGHTS = [
  { value: 0.12, label: 'Fine', hint: '0.12 mm' },
  { value: 0.16, label: 'Detailed', hint: '0.16 mm' },
  { value: 0.2, label: 'Standard', hint: '0.20 mm' },
  { value: 0.28, label: 'Fast', hint: '0.28 mm' },
];

export const INFILL_OPTIONS = [
  { value: 10, label: 'Light', hint: '10%' },
  { value: 15, label: 'Standard', hint: '15%' },
  { value: 25, label: 'Sturdy', hint: '25%' },
  { value: 50, label: 'Strong', hint: '50%' },
  { value: 100, label: 'Solid', hint: '100%' },
];

export const DEFAULT_PRINT_SETTINGS = { layerHeight: 0.2, infill: 15, walls: 2, supports: false };

/** Build plates as Bambu Studio names them (used when slicing on the server). */
export const BED_TYPES = ['Textured PEI Plate', 'Cool Plate', 'Engineering Plate', 'High Temp Plate', 'Supertack Plate'];

/** Unsent drafts are kept this many days after they were last opened or edited. */
export const DRAFT_DAYS = 30;

/** Shown in place of a name. English like the server's other texts; the app translates it. */
export const DELETED_ACCOUNT = 'Deleted account';

/** Prices are always in Turkish lira. */
export const CURRENCY = 'TRY';
export const CURRENCY_SYMBOL = '₺';

/** The app's name. Also the default for Settings → name; the header shows the logo, plus the name when it differs. */
export const APP_NAME = 'Tridi';

/** A spool counts as running low below this many grams available (and is "out" at 0). */
export const LOW_STOCK_G = 150;
