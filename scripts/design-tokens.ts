/**
 * Writes client/src/styles/tokens.css from docs/design-tokens.json, a copy of the
 * Tridi design system's tokens.json.
 *
 *   npm run design:tokens
 *
 * When the design system changes, replace docs/design-tokens.json with its new
 * tokens.json and run this again. Never edit tokens.css by hand.
 *
 * Output:
 *  - colours and shadows: light on :root and [data-theme="light"]; dark on
 *    [data-theme="dark"] and, when the system is dark and no theme is forced,
 *    under prefers-color-scheme. Aliases like "{filament}" become var(--filament)
 *    and are re-declared per theme.
 *  - spacing and radius as --<name>
 *  - font families as --font-<key>
 *  - each text style as --type-<name> (a `font` shorthand), plus -size, -line,
 *    -weight and -tracking. `font` resets font-variant-numeric, so set tabular
 *    figures after it.
 */
import fs from 'node:fs';
import path from 'node:path';

type Value = string | Record<string, string>;
interface Token { name: string; value: Value; usage?: string }
interface Style { name: string; fontSize: string; lineHeight: string; fontWeight: number | string; letterSpacing?: string; usage?: string }
interface Tokens {
  name: string;
  color: { themes: { id: string; name: string }[]; tokens: Token[] };
  type: { families: Record<string, string>; groups: { name: string; family: string; styles: Style[] }[] };
  spacing?: { tokens: Token[] };
  radius?: { tokens: Token[] };
  shadow?: { tokens: Token[] };
}

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'docs/design-tokens.json');
const out = path.join(root, 'client/src/styles/tokens.css');
const tokens = JSON.parse(fs.readFileSync(src, 'utf8')) as Tokens;

const [first, ...others] = tokens.color.themes.map((t) => t.id);
const themed = [...tokens.color.tokens, ...(tokens.shadow?.tokens ?? [])];

/** Value of a token in a theme; a missing theme inherits the first theme's value. */
function valueIn(t: Token, theme: string): string {
  const v = typeof t.value === 'string' ? t.value : (t.value[theme] ?? t.value[first]);
  const alias = /^\{([A-Za-z0-9][A-Za-z0-9_.-]*)\}$/.exec(v);
  return alias ? `var(--${alias[1]})` : v;
}

const usage = (t: { usage?: string }) => (t.usage ? ` /* ${t.usage.replace(/\*\//g, '* /')} */` : '');
const block = (theme: string, indent: string, withUsage: boolean) =>
  themed.map((t) => `${indent}--${t.name}: ${valueIn(t, theme)};${withUsage ? usage(t) : ''}`).join('\n');
/** Only what differs from the first theme, plus every alias (they must resolve per theme). */
const overrides = (theme: string, indent: string) =>
  themed
    .filter((t) => valueIn(t, theme) !== valueIn(t, first) || valueIn(t, theme).startsWith('var('))
    .map((t) => `${indent}--${t.name}: ${valueIn(t, theme)};`)
    .join('\n');

const lines: string[] = [
  `/* ${tokens.name} — generated from docs/design-tokens.json by scripts/design-tokens.ts. Do not edit; run npm run design:tokens. */`,
  '',
  `:root,\n[data-theme="${first}"] {\n  color-scheme: ${first};\n${block(first, '  ', true)}\n}`,
];
for (const theme of others) {
  lines.push('', `[data-theme="${theme}"] {\n  color-scheme: ${theme};\n${overrides(theme, '  ')}\n}`);
  if (theme === 'dark') {
    lines.push(
      '',
      `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="${first}"]) {\n    color-scheme: dark;\n${overrides(theme, '    ')}\n  }\n}`,
    );
  }
}

const scale = [...(tokens.spacing?.tokens ?? []), ...(tokens.radius?.tokens ?? [])].map((t) => `  --${t.name}: ${valueIn(t, first)};${usage(t)}`);
const families = Object.entries(tokens.type.families).map(([key, stack]) => `  --font-${key}: ${stack};`);
const type = tokens.type.groups.flatMap((g) =>
  g.styles.flatMap((s) => {
    const p = `--type-${s.name}`;
    return [
      `  ${p}: ${s.fontWeight} ${s.fontSize}/${s.lineHeight} var(--font-${g.family});${usage(s)}`,
      `  ${p}-size: ${s.fontSize};`,
      `  ${p}-line: ${s.lineHeight};`,
      `  ${p}-weight: ${s.fontWeight};`,
      `  ${p}-tracking: ${s.letterSpacing ?? 'normal'};`,
    ];
  }),
);
lines.push('', `:root {\n${scale.join('\n')}\n\n${families.join('\n')}\n\n${type.join('\n')}\n}`, '');

fs.writeFileSync(out, lines.join('\n'));
console.log(`Wrote ${path.relative(root, out)}: ${themed.length} colours and shadows, ${scale.length} spacing and radius, ${families.length} families, ${type.length / 5} text styles.`);
