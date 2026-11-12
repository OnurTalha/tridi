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
  const m = material.toUpperCase().match(/PETG|PCTG|PLA|ABS|ASA|TPU|PC|PA\d*|PVA|HIPS|PET|PP|PE/);
  return m ? m[0] : material.toUpperCase();
}
