import { db } from './db.ts';
import { liveFor } from './bambu.ts';
import { colorDistance, materialMatches } from '../shared/color.ts';
import type { AmsTray, PrinterLive } from '../shared/types.ts';

/** Max colour distance for a tray to count as a given spool (0..~765; RFID colours are usually <40 away). */
const MATCH_DISTANCE = 110;

interface SpoolLite {
  id: number;
  material: string;
  color_hex: string;
  color_name: string;
}

/** Assigns each loaded tray the closest matching inventory spool (each spool at most once per printer). */
export function matchTrays(trays: AmsTray[], spools: SpoolLite[]): AmsTray[] {
  const taken = new Set<number>();
  const pairs: { tray: number; spool: number; d: number }[] = [];
  trays.forEach((t, ti) => {
    if (!t.type || !t.color) return;
    for (const s of spools) {
      const typeOk = materialMatches(t.type, s.material) || (t.name ? materialMatches(t.name, s.material) : false);
      if (!typeOk) continue;
      const d = colorDistance(t.color, s.color_hex);
      if (d <= MATCH_DISTANCE) pairs.push({ tray: ti, spool: s.id, d });
    }
  });
  pairs.sort((a, b) => a.d - b.d);
  const out = trays.map((t) => ({ ...t, filamentId: null as number | null, spoolName: null as string | null }));
  for (const p of pairs) {
    if (out[p.tray].filamentId !== null || taken.has(p.spool)) continue;
    out[p.tray].filamentId = p.spool;
    out[p.tray].spoolName = spools.find((s) => s.id === p.spool)?.color_name || null;
    taken.add(p.spool);
  }
  return out;
}

function activeSpools(): SpoolLite[] {
  return db.prepare('SELECT id, material, color_hex, color_name FROM filaments WHERE active = 1').all() as unknown as SpoolLite[];
}

/** Live status with trays matched to inventory. */
export function liveWithMatches(printerId: number, spools: SpoolLite[] = activeSpools()): PrinterLive | null {
  const live = liveFor(printerId);
  if (!live) return null;
  return { ...live, trays: matchTrays(live.trays, spools) };
}

/** Spool id -> "A1 · Slot 2" for every spool currently loaded in a connected printer. */
export function loadedSpools(): Map<number, string> {
  const out = new Map<number, string>();
  const printers = db.prepare("SELECT id, name FROM printers WHERE active = 1 AND bambu_host != ''").all() as { id: number; name: string }[];
  if (!printers.length) return out;
  const spools = activeSpools();
  for (const p of printers) {
    const live = liveWithMatches(p.id, spools);
    if (!live?.connected) continue;
    for (const t of live.trays) if (t.filamentId !== null && !out.has(t.filamentId)) out.set(t.filamentId, `${p.name} · ${t.label}`);
  }
  return out;
}
