// Bambu's own colour names ("Jade White") for spools with a Bambu RFID tag, read from the
// filaments_color_codes.json that ships with Bambu Studio. It isn't copied into this repo
// (Bambu Studio is AGPL); without Bambu Studio the app suggests a plain colour name instead.
import fs from 'node:fs';
import path from 'node:path';
import { slicerProfilesRoot } from './slicer/index.ts';

interface Entry {
  fila_id?: string;
  color_code?: string;
  fila_color?: string[];
  fila_color_name?: { en?: string };
}

let cache: { file: string; byCode: Map<string, string>; byHex: Map<string, string> } | null = null;

function table() {
  const root = slicerProfilesRoot();
  if (!root) return null;
  const file = path.join(root, 'BBL', 'filament', 'filaments_color_codes.json');
  if (cache?.file === file) return cache;
  const byCode = new Map<string, string>();
  const byHex = new Map<string, string>();
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { data?: Entry[] };
    for (const e of json.data ?? []) {
      const name = e.fila_color_name?.en?.trim();
      if (!e.fila_id || !name) continue;
      if (e.color_code) byCode.set(`${e.fila_id}|${e.color_code}`, name);
      const hex = e.fila_color?.[0]?.slice(0, 7).toUpperCase();
      if (hex && !byHex.has(`${e.fila_id}|${hex}`)) byHex.set(`${e.fila_id}|${hex}`, name);
    }
  } catch {
    // Missing or unreadable: no Bambu names.
  }
  cache = { file, byCode, byHex };
  return cache;
}

/** "Jade White" for Bambu filament GFA00 in colour W01, or null. */
export function bambuColorName(profileId: string | null, colorCode: string | null, hex: string | null): string | null {
  if (!profileId) return null;
  const t = table();
  if (!t) return null;
  return (colorCode && t.byCode.get(`${profileId}|${colorCode}`)) || (hex && t.byHex.get(`${profileId}|${hex.toUpperCase()}`)) || null;
}
