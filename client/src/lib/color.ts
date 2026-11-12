import { colorDistance, materialMatches } from '../../../shared/color.ts';
import type { Filament, ModelSlot } from '../../../shared/types.ts';

/** Picks a sensible spool for each slot: matching material, closest colour, enough stock, loaded in the AMS if possible. */
export function autoPickFilaments(slots: ModelSlot[], filaments: Filament[], estimateGrams = 0): Record<number, number | null> {
  const out: Record<number, number | null> = {};
  const used = new Set<number>();
  for (const slot of slots) {
    const need = slot.grams ?? estimateGrams * slot.share;
    let pool = filaments.filter((f) => f.active && f.available > Math.max(need, 1));
    const sameMaterial = pool.filter((f) => materialMatches(slot.type, f.material));
    if (sameMaterial.length) pool = sameMaterial;
    if (!pool.length) {
      out[slot.slot] = null;
      continue;
    }
    // Lower score is better: colour distance, a penalty for reusing a spool, a bonus for already being loaded.
    const score = (f: Filament) =>
      (slot.color ? colorDistance(slot.color, f.colorHex) : /PLA/i.test(f.material) ? 0 : 50) +
      (used.has(f.id) ? 150 : 0) -
      (f.loadedIn ? 25 : 0) -
      (slot.color ? 0 : f.available / 1000);
    const best = pool.reduce((a, b) => (score(b) < score(a) ? b : a));
    used.add(best.id);
    out[slot.slot] = best.id;
  }
  return out;
}
