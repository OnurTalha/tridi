// Colour and material helpers shared by the server (AMS matching) and the client (spool picking).

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Perceptual-ish RGB distance ("redmean"), 0..~765. */
export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const rm = (r1 + r2) / 2;
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

const letters = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '');

/** "PLA Matte" vs "PLA" -> true; "PETG" vs "PLA" -> false. */
export function materialMatches(want: string | null | undefined, have: string): boolean {
  if (!want) return true;
  const a = letters(want), b = letters(have);
  return a.startsWith(b) || b.startsWith(a);
}

/** Base polymer of a material name: "PLA Matte" -> "PLA", "PETG-CF" -> "PETG". */
export function baseMaterial(material: string): string {
  const name = material.toUpperCase();
  // Whole words first, so "Sparkle PLA" isn't taken for PA.
  const m = name.match(/\b(?:PETG|PCTG|PLA|ABS|ASA|TPU|PC|PA\d*|PVA|HIPS|PET|PP|PE)(?![A-Z0-9])/) ?? name.match(/PETG|PCTG|PLA|ABS|ASA|TPU|PC|PA\d*|PVA|HIPS|PET|PP|PE/);
  return m ? m[0] : name;
}

/** Plain colour names for spools whose maker gives none (English; the app translates them). */
const BASIC_COLORS: [string, string][] = [
  ['Black', '#111111'],
  ['White', '#F5F5F5'],
  ['Dark grey', '#4A4A4A'],
  ['Grey', '#8A8A8A'],
  ['Silver', '#C4C4C4'],
  ['Red', '#C8102E'],
  ['Orange', '#F07D19'],
  ['Yellow', '#F5D000'],
  ['Green', '#2BA84A'],
  ['Dark green', '#1E5631'],
  ['Blue', '#1F4FBF'],
  ['Light blue', '#8CC8E8'],
  ['Navy', '#1B2A55'],
  ['Purple', '#7B3FA0'],
  ['Pink', '#F2A0C0'],
  ['Brown', '#6B3E26'],
  ['Beige', '#D9C3A5'],
];

/** "Green" for #18C241: the closest plain colour name. */
export function basicColorName(hex: string): string {
  let best = BASIC_COLORS[0];
  let bestD = Infinity;
  for (const c of BASIC_COLORS) {
    const d = colorDistance(hex, c[1]);
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best[0];
}
