import { db } from './db.ts';
import { liveFor } from './bambu.ts';
import { bambuColorName } from './bambu-colors.ts';
import { baseMaterial, colorDistance, materialMatches } from '../shared/color.ts';
import { MATERIAL_PRESETS } from '../shared/presets.ts';
import type { AmsCandidate, AmsTray, PrinterLive } from '../shared/types.ts';

/** Max colour distance for a tray to count as a given spool (0..~765; RFID colours are usually <40 away). */
const MATCH_DISTANCE = 110;

interface SpoolLite {
  id: number;
  material: string;
  brand: string;
  color_hex: string;
  color_name: string;
  rfid: string;
}

type How = 'rfid' | 'color';

/**
 * Pairs each loaded tray with an inventory spool (each spool at most once per printer).
 * A Bambu spool's RFID tag decides first. Otherwise the closest spool of the same material and a
 * similar colour wins, except that a tagged spool is never paired with an inventory spool that
 * carries a different tag.
 */
function pairTrays(trays: AmsTray[], spools: SpoolLite[]): ({ spool: SpoolLite; how: How } | null)[] {
  const out: ({ spool: SpoolLite; how: How } | null)[] = trays.map(() => null);
  const taken = new Set<number>();
  trays.forEach((t, ti) => {
    if (!t.uuid) return;
    const s = spools.find((x) => x.rfid && x.rfid === t.uuid && !taken.has(x.id));
    if (s) {
      out[ti] = { spool: s, how: 'rfid' };
      taken.add(s.id);
    }
  });
  const pairs: { tray: number; spool: SpoolLite; d: number }[] = [];
  trays.forEach((t, ti) => {
    if (out[ti] || !t.type || !t.color) return;
    for (const s of spools) {
      if (t.uuid && s.rfid && s.rfid !== t.uuid) continue;
      const typeOk = materialMatches(t.type, s.material) || (t.name ? materialMatches(t.name, s.material) : false);
      if (!typeOk) continue;
      const d = colorDistance(t.color, s.color_hex);
      if (d > MATCH_DISTANCE) continue;
      // Between equally close colours, prefer the exact material ("PLA Matte" over "PLA") and,
      // for a Bambu spool, a Bambu inventory spool.
      const exactName = !!t.name && t.name.toLowerCase() === s.material.toLowerCase();
      const brandMiss = !!t.uuid && !/bambu/i.test(s.brand);
      pairs.push({ tray: ti, spool: s, d: d + (exactName ? 0 : 25) + (brandMiss ? 25 : 0) });
    }
  });
  pairs.sort((a, b) => a.d - b.d);
  for (const p of pairs) {
    if (out[p.tray] || taken.has(p.spool.id)) continue;
    out[p.tray] = { spool: p.spool, how: 'color' };
    taken.add(p.spool.id);
  }
  return out;
}

/** Assigns each loaded tray its inventory spool, and Bambu's colour name for tagged spools. */
export function matchTrays(trays: AmsTray[], spools: SpoolLite[]): AmsTray[] {
  const pairs = pairTrays(trays, spools);
  return trays.map((t, i) => ({
    ...t,
    bambuName: t.uuid ? bambuColorName(t.profileId, t.colorCode, t.color) : null,
    filamentId: pairs[i]?.spool.id ?? null,
    spoolName: pairs[i]?.spool.color_name || null,
  }));
}

/** The spools a printer can be loaded with: its Maker's. */
function spoolsFor(printerId: number): SpoolLite[] {
  return db
    .prepare(
      `SELECT id, material, brand, color_hex, color_name, rfid FROM filaments
       WHERE active = 1 AND maker_id = (SELECT maker_id FROM printers WHERE id = ?)`,
    )
    .all(printerId) as unknown as SpoolLite[];
}

/** Live status with trays matched to inventory. */
export function liveWithMatches(printerId: number): PrinterLive | null {
  const live = liveFor(printerId);
  if (!live) return null;
  return { ...live, trays: matchTrays(live.trays, spoolsFor(printerId)) };
}

function livePrinters(): { id: number; name: string; maker_id: number }[] {
  return db.prepare("SELECT id, name, maker_id FROM printers WHERE active = 1 AND bambu_host != '' ORDER BY id").all() as { id: number; name: string; maker_id: number }[];
}

/** Spool id -> "A1 · Slot 2" for every spool currently loaded in a connected printer. */
export function loadedSpools(): Map<number, string> {
  const out = new Map<number, string>();
  for (const p of livePrinters()) {
    const live = liveWithMatches(p.id);
    if (!live?.connected) continue;
    for (const t of live.trays) if (t.filamentId !== null && !out.has(t.filamentId)) out.set(t.filamentId, `${p.name} · ${t.label}`);
  }
  return out;
}

/** Key that identifies an AMS spool across visits: its tag, or (without one) where it sits and what it looks like. */
export function trayKey(printerId: number, t: AmsTray): string {
  return t.uuid ? `rfid:${t.uuid}` : `slot:${printerId}:${t.id}:${(t.type ?? '').toUpperCase()}:${t.color ?? ''}`;
}

function densityFor(material: string): number {
  const exact = MATERIAL_PRESETS.find((m) => m.name.toLowerCase() === material.toLowerCase());
  if (exact) return exact.density;
  const base = baseMaterial(material);
  return MATERIAL_PRESETS.find((m) => m.name.toUpperCase() === base)?.density ?? 1.24;
}

/** Price per kg of the Maker's latest spool of this material and brand, else this material, else any spool. */
function priceFor(makerId: number, material: string, brand: string): number | null {
  const q = (where: string, ...args: string[]) =>
    (db.prepare(`SELECT cost_per_kg AS p FROM filaments WHERE maker_id = ? AND cost_per_kg > 0 ${where} ORDER BY id DESC LIMIT 1`).get(makerId, ...args) as { p: number } | undefined)?.p;
  return q('AND lower(material) = lower(?) AND lower(brand) = lower(?)', material, brand) ?? q('AND lower(material) = lower(?)', material) ?? q('') ?? null;
}

/** Every spool loaded in one of this Maker's connected printers, with whether it's already in their inventory. */
export function amsCandidates(makerId: number): AmsCandidate[] {
  const skipped = new Set((db.prepare('SELECT key FROM ams_skipped WHERE maker_id = ?').all(makerId) as { key: string }[]).map((r) => r.key));
  const out: AmsCandidate[] = [];
  for (const p of livePrinters()) {
    const live = p.maker_id === makerId ? liveFor(p.id) : null;
    if (!live?.connected) continue;
    const spools = spoolsFor(p.id);
    const trays = live.trays.filter((t) => t.type && t.color);
    const pairs = pairTrays(trays, spools);
    trays.forEach((t, i) => {
      const pair = pairs[i];
      const material = t.uuid && t.name ? t.name : t.type!;
      const brand = t.uuid ? 'Bambu Lab' : '';
      const spoolWeight = t.spoolWeight ?? 1000;
      const key = trayKey(p.id, t);
      out.push({
        key,
        printerId: p.id,
        printerName: p.name,
        trayId: t.id,
        label: t.label,
        type: t.type!,
        colorHex: t.color!,
        tagged: !!t.uuid,
        remainPct: t.remain,
        status: pair?.how === 'rfid' ? 'known' : pair ? 'similar' : 'new',
        match: pair ? { filamentId: pair.spool.id, colorName: pair.spool.color_name, material: pair.spool.material, brand: pair.spool.brand } : null,
        skipped: skipped.has(key),
        suggest: {
          material,
          brand,
          colorName: (t.uuid && bambuColorName(t.profileId, t.colorCode, t.color)) || '',
          colorHex: t.color!,
          spoolWeight,
          remaining: t.remain !== null ? Math.round((spoolWeight * t.remain) / 100) : spoolWeight,
          costPerKg: priceFor(makerId, material, brand),
          density: densityFor(material),
        },
      });
    });
  }
  return out;
}
