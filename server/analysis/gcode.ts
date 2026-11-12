import type { SlicedInfo } from '../../shared/types.ts';

/** Parses "1d 2h 3m 4s", "2h 5m", "57m 26s", "1 hours 2 minutes". */
export function parseDuration(s: string): number {
  let total = 0;
  let matched = false;
  const units: [RegExp, number][] = [
    [/(\d+(?:\.\d+)?)\s*d(?:ays?)?\b/i, 86400],
    [/(\d+(?:\.\d+)?)\s*h(?:ours?)?\b/i, 3600],
    [/(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?\b/i, 60],
    [/(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?\b/i, 1],
  ];
  for (const [re, mult] of units) {
    const m = s.match(re);
    if (m) {
      total += Number(m[1]) * mult;
      matched = true;
    }
  }
  return matched ? Math.round(total) : 0;
}

const list = (s: string | undefined): number[] =>
  (s ?? '')
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter((x) => x !== '')
    .map(Number)
    .filter((x) => Number.isFinite(x));

function find(text: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m[1].trim();
  }
  return undefined;
}

/**
 * Reads slicer metadata comments (Bambu Studio, OrcaSlicer, PrusaSlicer, Cura, Simplify3D).
 * `text` should contain the head and tail of the file, where slicers put this info.
 */
export function parseGcodeMeta(text: string): SlicedInfo | null {
  let timeS = 0;
  const cura = text.match(/^;TIME:(\d+)/m);
  if (cura) timeS = Number(cura[1]);
  if (!timeS) {
    const t = find(text, [
      /;\s*total estimated time:\s*([^;\n]+)/i,
      /;\s*estimated printing time \(normal mode\)\s*=\s*([^\n]+)/i,
      /;\s*estimated printing time\s*[:=]\s*([^\n]+)/i,
      /;\s*Build time:\s*([^\n]+)/i,
      /;\s*print time:\s*([^\n]+)/i,
    ]);
    if (t) timeS = parseDuration(t);
  }

  let grams = list(find(text, [/;\s*filament used \[g\]\s*=\s*([^\n]+)/i, /;\s*total filament weight \[g\]\s*[:=]\s*([^\n]+)/i]));
  const totalGrams = Number(find(text, [/;\s*total filament used \[g\]\s*=\s*([\d.]+)/i]) ?? 0);
  if (grams.length === 0 && totalGrams > 0) grams = [totalGrams];

  let metersList = list(find(text, [/;\s*filament used \[mm\]\s*=\s*([^\n]+)/i, /;\s*total filament length \[mm\]\s*[:=]\s*([^\n]+)/i])).map(
    (mm) => mm / 1000,
  );
  if (metersList.length === 0) {
    const curaM = text.match(/^;Filament used:\s*([^\n]+?)m?\s*$/im);
    if (curaM) metersList = list(curaM[1].replace(/m/g, ''));
  }

  const types = (find(text, [/;\s*filament_type\s*=\s*([^\n]+)/i]) ?? '').split(';').map((s) => s.trim());
  const colors = (find(text, [/;\s*filament_colou?r\s*=\s*([^\n]+)/i]) ?? '').split(/[;,]/).map((s) => s.trim());
  const printerModel = find(text, [/;\s*printer_model\s*=\s*([^\n]+)/i]);
  const layerHeight = Number(find(text, [/;\s*layer_height\s*=\s*([\d.]+)/i, /^;Layer height:\s*([\d.]+)/im]) ?? 0) || undefined;

  const slots = Math.max(grams.length, metersList.length);
  const filaments: SlicedInfo['filaments'] = [];
  for (let i = 0; i < slots; i++) {
    const g = grams[i] ?? 0;
    const m = metersList[i] ?? 0;
    if (g <= 0 && m <= 0) continue;
    filaments.push({
      slot: i + 1,
      grams: g,
      meters: m || undefined,
      type: types[i] || undefined,
      color: /^#[0-9a-f]{6}/i.test(colors[i] ?? '') ? colors[i].slice(0, 7) : undefined,
    });
  }

  if (!timeS && filaments.length === 0) return null;
  return { timeS, plates: 1, printerModel, layerHeight, filaments };
}
