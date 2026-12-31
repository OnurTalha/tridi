/** Sorting and grouping for the Filament page. */
import { baseMaterial } from '../../../shared/color.ts';
import type { Filament } from '../../../shared/types.ts';

export const SPOOL_SORTS = ['material', 'brand', 'name', 'most', 'least', 'used'] as const;
export type SpoolSort = (typeof SPOOL_SORTS)[number];

export const SPOOL_GROUPINGS = ['type-brand', 'type', 'brand', 'none'] as const;
export type SpoolGrouping = (typeof SPOOL_GROUPINGS)[number];

export interface SpoolGroup {
  key: string;
  /** Filament type or brand; empty for spools without a brand. */
  label: string;
  spools: Filament[];
  /** Brands inside a type; empty when the spools aren't split further. */
  brands: SpoolGroup[];
}

type Compare = (a: Filament, b: Filament) => number;
type Key = (f: Filament) => { key: string; label: string };

/** "PLA" for PLA Matte and PLA-CF; every nylon is "PA". A type the app doesn't know keeps its own name. */
const typeKey: Key = (f) => {
  const base = baseMaterial(f.material).replace(/^PA\d+$/, 'PA');
  return { key: base, label: base === f.material.toUpperCase() ? f.material : base };
};
/** "Bambu Lab" and "bambu lab " are the same brand. */
const brandKey: Key = (f) => ({ key: f.brand.trim().toLowerCase(), label: f.brand.trim() });

const left = (f: Filament) => Math.max(0, f.available);
const sum = (spools: Filament[], value: (f: Filament) => number) => spools.reduce((s, f) => s + (f.active ? value(f) : 0), 0);

/** Grams available in a group, without archived spools. */
export const groupLeft = (g: SpoolGroup) => sum(g.spools, left);

function compareSpools(sort: SpoolSort, text: (a: string, b: string) => number): Compare {
  const material: Compare = (a, b) => text(a.material, b.material) || text(a.colorName, b.colorName);
  // No brand comes last, not first.
  const brand: Compare = (a, b) => Number(!a.brand.trim()) - Number(!b.brand.trim()) || text(a.brand.trim(), b.brand.trim());
  const by: Record<SpoolSort, Compare> = {
    material,
    brand: (a, b) => brand(a, b) || material(a, b),
    name: (a, b) => text(a.colorName, b.colorName) || material(a, b),
    most: (a, b) => b.available - a.available || material(a, b),
    least: (a, b) => a.available - b.available || material(a, b),
    used: (a, b) => b.used30d - a.used30d || (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '') || material(a, b),
  };
  return (a, b) => Number(b.active) - Number(a.active) || by[sort](a, b);
}

/** Groups follow the sort too: by their total when it's about grams, otherwise by name. */
function compareGroups(sort: SpoolSort, text: (a: string, b: string) => number) {
  const archived = (g: SpoolGroup) => Number(!g.spools.some((f) => f.active));
  const name = (a: SpoolGroup, b: SpoolGroup) => Number(!a.label) - Number(!b.label) || text(a.label, b.label);
  const amount = (a: SpoolGroup, b: SpoolGroup) => {
    if (sort === 'most') return groupLeft(b) - groupLeft(a);
    if (sort === 'least') return groupLeft(a) - groupLeft(b);
    if (sort === 'used') return sum(b.spools, (f) => f.used30d) - sum(a.spools, (f) => f.used30d);
    return 0;
  };
  return (a: SpoolGroup, b: SpoolGroup) => archived(a) - archived(b) || amount(a, b) || name(a, b);
}

function split(spools: Filament[], keyOf: Key): SpoolGroup[] {
  const groups = new Map<string, SpoolGroup>();
  for (const f of spools) {
    const { key, label } = keyOf(f);
    const g = groups.get(key);
    if (!g) groups.set(key, { key, label, spools: [f], brands: [] });
    else {
      g.spools.push(f);
      // Of two spellings, always the same one ("Bambu Lab" before "bambu lab"), however it's sorted.
      if (label < g.label) g.label = label;
    }
  }
  return [...groups.values()];
}

export function sortSpools(spools: Filament[], sort: SpoolSort, collator: Intl.Collator): Filament[] {
  return spools.slice().sort(compareSpools(sort, collator.compare));
}

export function groupSpools(spools: Filament[], grouping: Exclude<SpoolGrouping, 'none'>, sort: SpoolSort, collator: Intl.Collator): SpoolGroup[] {
  const order = compareGroups(sort, collator.compare);
  const groups = split(sortSpools(spools, sort, collator), grouping === 'brand' ? brandKey : typeKey).sort(order);
  if (grouping === 'type-brand') {
    for (const g of groups) {
      const brands = split(g.spools, brandKey).sort(order);
      // A lone "No brand" heading would say nothing.
      if (brands.length > 1 || brands[0].label) g.brands = brands;
    }
  }
  return groups;
}
