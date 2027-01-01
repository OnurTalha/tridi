/**
 * Lists texts that have no Turkish translation yet.
 *
 *   npm run i18n:check            report (exit code 1 when something is missing)
 *   npm run i18n:check -- --keys  print the missing keys only, one JSON string per line
 *
 * It finds:
 *  - app/email text: t('…'), tr('…'), tx('…'), translate(lang, '…')
 *  - option labels in shared/presets.ts (translated where they're shown)
 *  - server messages the app translates when showing them (errors, warnings, notes),
 *    compared by their fixed text, so "{field} is required." covers `${field} is required.`
 */
import fs from 'node:fs';
import path from 'node:path';
import { TR } from '../shared/i18n-tr.ts';

const root = path.resolve(import.meta.dirname, '..');
const files = (dir: string): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'dist' ? [] : files(rel);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.startsWith('i18n-') ? [rel] : [];
  });

// A JS string literal: '…', "…" or `…` (template literals only without nested backticks).
const LIT = String.raw`('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\`(?:\\.|[^\`\\])*\`)`;
const unquote = (lit: string) => lit.slice(1, -1).replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');

/** "`${a} is required.`" -> "\0 is required." (the fixed text, for comparing with templates). */
function skeleton(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '$' && s[i + 1] === '{') {
      let depth = 1;
      i += 2;
      while (i < s.length && depth > 0) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}') depth--;
        i++;
      }
      i--;
      out += '\0';
    } else out += s[i];
  }
  return out;
}
const keySkeleton = (k: string) => k.replace(/\{\w+\}/g, '\0');

const uiKeys = new Map<string, string>(); // key -> first file
const serverMsgs = new Map<string, string>(); // skeleton -> example

const UI_CALL = new RegExp(String.raw`(?<![\w.])(?:t|tr|tx)\(\s*${LIT}`, 'g');
const TRANSLATE_CALL = new RegExp(String.raw`\btranslate\(\s*[\w.]+\s*,\s*${LIT}`, 'g');
const SERVER_PATTERNS = [
  new RegExp(String.raw`\b(?:badRequest|notFound|forbidden|conflict|unauthorized)\(\s*${LIT}`, 'g'),
  new RegExp(String.raw`new HttpError\(\s*\d+\s*,\s*${LIT}`, 'g'),
  new RegExp(String.raw`new Error\(\s*${LIT}`, 'g'),
  new RegExp(String.raw`\bmessage:\s*${LIT}`, 'g'),
  new RegExp(String.raw`warnings\.push\(\s*${LIT}`, 'g'),
  new RegExp(String.raw`\bnone\(\s*${LIT}`, 'g'),
  new RegExp(String.raw`\berror:\s*!?[^'"\`\n]*\?\s*${LIT}`, 'g'),
  new RegExp(String.raw`\blimiter\([^'"]*${LIT}`, 'g'),
  new RegExp(String.raw`\bthis\.error\s*=\s*${LIT}`, 'g'),
  new RegExp(String.raw`\blabel:\s*${LIT}`, 'g'),
  // field names given to validators: str(b.name, 'Name')
  new RegExp(String.raw`\b(?:str|optStr|num|oneOf|isoOrNull|readHost|readPassword)\([^,()]+,\s*${LIT}`, 'g'),
];

for (const file of [...files('client/src'), ...files('server'), ...files('shared')]) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  for (const re of [UI_CALL, TRANSLATE_CALL]) {
    for (const m of src.matchAll(re)) {
      if (m[1].startsWith('`') && m[1].includes('${')) {
        console.warn(`! ${file}: dynamic text can't be translated: ${m[1].slice(0, 60)}`);
        continue;
      }
      const key = unquote(m[1]);
      if (!uiKeys.has(key)) uiKeys.set(key, file);
    }
  }
  if (file.startsWith('server/') || file === 'shared/presets.ts') {
    const patterns = file === 'shared/presets.ts' ? [new RegExp(String.raw`\blabel:\s*${LIT}`, 'g')] : SERVER_PATTERNS;
    for (const re of patterns) {
      for (const m of src.matchAll(re)) {
        const text = unquote(m[1]);
        if (!/[a-z]{2}/i.test(text) || /^[a-z_]+$/.test(text)) continue; // codes, not sentences
        serverMsgs.set(skeleton(text), text);
      }
    }
  }
}
// presets.ts build-plate names are shown with t(b).
const presets = fs.readFileSync(path.join(root, 'shared/presets.ts'), 'utf8');
const bed = presets.match(/BED_TYPES = \[([^\]]+)\]/);
for (const m of bed?.[1].matchAll(/'([^']+)'/g) ?? []) uiKeys.set(m[1], 'shared/presets.ts');

const trKeys = new Set(Object.keys(TR));
const trSkeletons = new Set([...trKeys].map(keySkeleton));
const missingUi = [...uiKeys.keys()].filter((k) => !trKeys.has(k));
const missingServer = [...serverMsgs.entries()].filter(([sk]) => !trSkeletons.has(sk)).map(([, ex]) => ex);
const used = new Set([...uiKeys.keys()].map(keySkeleton).concat([...serverMsgs.keys()]));
const unused = [...trKeys].filter((k) => !used.has(keySkeleton(k)));

if (process.argv.includes('--keys')) {
  for (const k of [...missingUi, ...missingServer]) console.log(JSON.stringify(k));
  process.exit(0);
}

console.log(`Texts in the app: ${uiKeys.size} · server messages: ${serverMsgs.size} · Turkish entries: ${trKeys.size}`);
if (missingUi.length) {
  console.log(`\nMissing Turkish for ${missingUi.length} app text(s):`);
  for (const k of missingUi) console.log(`  ${JSON.stringify(k)}  (${uiKeys.get(k)})`);
}
if (missingServer.length) {
  console.log(`\nMissing Turkish for ${missingServer.length} server message(s) (add as templates, e.g. "{field} is required."):`);
  for (const k of missingServer) console.log(`  ${JSON.stringify(k)}`);
}
if (unused.length) {
  console.log(`\n${unused.length} Turkish entr(y/ies) not found in the code (fine if built elsewhere, e.g. tray labels):`);
  for (const k of unused) console.log(`  ${JSON.stringify(k)}`);
}
if (!missingUi.length && !missingServer.length) console.log('\nEverything is translated.');
process.exit(missingUi.length || missingServer.length ? 1 : 0);
