# Tridi design rules

From the Tridi design system (https://claude.ai/artifact/3kZkL3L5bW9Z9SEdWEgDW4), copied on 2026-11-12. The sections up to "In this codebase" are the design system's README, unchanged. If the design system changes, copy them again.

Tridi is a self-hosted print desk: family and friends send models to your 3D printers and see — before they confirm — a preview on your plate, the exact time and grams, when it will be ready and what it costs. The design says **a friendly workshop that shows its numbers**: warm, calm, precise, never salesy.

## Principles

1. **The model is the hero.** The UI is warm neutrals and one hot accent so the user's filament colours and the 3D preview carry the colour.
2. **Numbers are measured, so they look measured.** Every time, weight, percentage, layer count and price is set in `figure` (mono, tabular).
3. **Status is a word, an icon and a colour** — never colour alone.
4. **Layers are the motif.** Stacked bars separated by `layer-gap` (the mark's three layers, LayerProgress) — use it for things that build up, nowhere decorative.
5. **Two languages, equal.** Every screen must fit Turkish, which runs ~30% longer. Never fix widths on labels or buttons.

## Logo

Tridi means “3D”, and the mark says it in one shape: a solid **D with two slots cut from the left, which reads as a 3**. The slots also split it into **three printed layers** — the top one in `filament` (the layer going down right now), the two below in `ink`. The wordmark is “tridi”, lowercase, Bricolage Grotesque ExtraBold, with the two i-dots in `filament` — drops of hot filament.

- Use `tridi-lockup.svg` in the header (24–32px tall) and on sign-in; `tridi-lockup-dark.svg` on the dark theme.
- Use `tridi-mark.svg` alone when space is under 120px wide; `tridi-favicon.svg` (wider slots, cropped tight) at 16–32px; `tridi-app-icon.svg` for the PWA / home-screen icon and email header.
- The slots are cut-outs, not drawn lines: the background always shows through them. Never fill them with a colour.
- Clear space around the mark = one layer's height. Minimum mark size 16px; minimum lockup 20px tall.
- Never rotate or mirror the mark (mirrored it stops reading as a 3), recolour the top layer to anything but `filament`, outline it, add a shadow, or set “Tridi” in another face. In running text write **Tridi** (capital T); the logo itself is always lowercase.

## Colour

- Page = `plate`; cards, dialogs and inputs = `surface`; wells (3D preview stage, empty states, progress tracks) = `sunken`. Separate with `line` hairlines before reaching for `shadow-card`.
- Text is `ink`; secondary text and units after numbers are `ink-muted`.
- `filament` is the only brand hue: primary button, active nav, links, focus, and the **printing** state. One primary button per view.
- Money is `pei` (the gold of a textured plate): amounts owed, the payments view, the `owes` badge on `pei-soft`.
- States: `done` (blue-teal, deliberately not green), `failed` (crimson). Text on a soft fill uses the strong token: `filament-strong` on `filament-soft`, `done` on `done-soft`, `failed` on `failed-soft`, `pei` on `pei-soft`.
- On a `filament` fill, text is `on-filament` — white in light, near-black in dark. Never literal white.
- The user's filament colours appear only inside swatches and the 3D preview. Never tint chrome with them.
- Every text pair above holds 4.5:1 in both themes; `line-strong` control borders and the `focus` ring hold 3:1.

## Type

- **Bricolage Grotesque** (`display` family) for the logo, page titles and card titles only: `display-xl`, `display`, `title`, `heading`.
- **Instrument Sans** (`sans`) for all UI text: `body` by default, `body-lg` for the one sentence that answers “when will it be ready?”, `label` for labels, buttons and table headers, `caption` for hints and timestamps.
- **JetBrains Mono** (`mono`) for measured values: `figure` inline, `figure-lg` for the single number a screen is about (total price, time left), `figure-sm` for request numbers (`PD12`), AMS slots and file names.
- Sentence case everywhere, including buttons and headings. No ALL CAPS except language codes (EN, TR) and slot ids.
- All three faces cover Turkish (ş ğ ı İ ç ö ü). Load them from Google Fonts, or self-host with `@fontsource` packages.

## Spacing, shape, depth

- 4px base: `space-1`…`space-8`. Card padding `space-5` (`space-4` on phones); gap between cards `space-5`; between page sections `space-6`; page gutter `space-4` mobile, `space-6` desktop.
- Corners: `radius-sm` badges and chips, `radius-md` buttons and inputs, `radius-lg` cards and the preview stage, `radius-pill` spool swatches and the EN | TR switch.
- Depth is quiet: `shadow-card` on cards, `shadow-pop` only for menus, popovers and dialogs.
- Controls are 40px tall (32px `sm` in tables). Focus: 2px solid `focus` ring, 2px offset.

## Voice

- Plain, warm, specific. Say the number: “Ready around 18:40, two prints ahead of you” — not “Your print will be ready soon!”.
- **Maker** (has a printer) and **User** (wants something printed), with a capital: Üretici and Kullanıcı in Turkish. Name the Maker where there is one (“Mert sent new details”), and never call a Maker's printer “yours” to the people who send prints.
- Second person for what belongs to the reader (“your print”), first person for the menu (“My prints”). No exclamation marks, no emoji in the UI.
- Buttons are verbs: Send request / Talep gönder, Save draft / Taslağı kaydet, Mark paid / Ödendi olarak işaretle, Decline / Reddet.
- Errors say what to do: “Enter grams left, e.g. 750.” Failures are factual, not apologetic: “The printer stopped at layer 148. Filament used: 28 g.”
- Status words — EN: Draft, Queued, Printing, Ready, Failed, Declined, Owes · TR: Taslak, Sırada, Yazdırılıyor, Hazır, Başarısız, Reddedildi, Borç.
- Money follows the viewer's language: ₺184.50 (EN), ₺184,50 (TR). Durations: “3 h 12 min” / “3 sa 12 dk”.

## Iconography

- Use **Lucide** (open source, 24px grid) at 1.75px stroke, 16px or 20px, in `currentColor` — they match Instrument Sans' weight. The small filled glyphs inside StatusBadge are the system's own and stay as they are.
- Icons go beside words, not instead of them, except universally known controls (close, menu, more).

## Imagery and the 3D preview

- The preview sits in a `sunken` well with `radius-lg`. The build plate is drawn as the printer's real plate; the model is rendered in the picked filament colour with soft studio lighting, no environment map, no floor reflection.
- No stock photography and no illustrations of people. Empty states use three `line` layer bars and one sentence.

## Components

`window.Tridi` (React 18): Button, StatusBadge, FilamentChip, LayerProgress, PrinterCard, PriceBreakdown, LangSwitch, Field. Each card below has its guidelines; pass translated strings in — components carry English defaults only.

## In this codebase

| What | Where |
|---|---|
| Tokens as CSS custom properties | `client/src/styles/tokens.css`. Generated; never edit it by hand. |
| Source of the tokens | `docs/design-tokens.json`, a copy of the design system's `tokens.json`. Replace it, then run `npm run design:tokens`. |
| Fonts | `client/src/styles/fonts.css`, self-hosted from `@fontsource-variable` (Latin and Turkish subsets) under the family names in the tokens |
| Logos, favicon, app icons | `client/public/brand/`, served at `/brand/…`; web-app manifest in `client/public/manifest.webmanifest` |
| Header and sign-in logo | `client/src/components/Logo.tsx` (switches to the dark lockup in the dark theme) |
| Light / dark choice | `client/src/lib/theme.ts`, `components/ThemeToggle.tsx` |

Token names in CSS:

- colours, shadows, spacing and radius keep their names: `var(--plate)`, `var(--filament-soft)`, `var(--shadow-card)`, `var(--space-4)`, `var(--radius-lg)`
- font families are `--font-display`, `--font-sans` and `--font-mono`
- each text style is a `font` shorthand, `--type-<style>`, with `-size`, `-line`, `-weight` and `-tracking` beside it: `font: var(--type-label);`. The shorthand resets `font-variant-numeric`, so set `tabular-nums` after it for figures.
- the dark theme applies when the system is dark, or with `data-theme="dark"` on an element; `data-theme="light"` forces light

The design system's component bundle (`window.Tridi`, React 18) isn't loaded here. The app's own components in `client/src/components` follow the design system's `components/bundle.css`:

| Design system | In the app |
|---|---|
| StatusBadge | `Badge` in `components/ui.tsx`, with a `tone` per status and the system's glyphs |
| LayerProgress | `LayerProgress` in `components/ui.tsx`: print progress only |
| FilamentChip | `.chip` (filament chips), `.chip-btn` (filters), `Swatch` (a spool with a hole from 20px) |
| LangSwitch | `LanguageSwitch` in `lib/i18n.tsx` |
| Button | `.btn`, `.btn-primary`, `.btn-ghost` (quiet), `.btn-danger`, `.btn-sm` |
| Field | `Field` in `components/ui.tsx` |
| PriceBreakdown | `.cost-table` on the New print page |

Decisions for cases the design system doesn't cover (agreed 2026-11-12):

- **Warnings** have no colour of their own. Low filament uses `failed` with a warning glyph, and money uses `pei`. Other warnings (paused, busy, maintenance, "sliced for another printer", setup notes) are neutral with a warning icon: `Notice` in `components/ui.tsx`, or `Badge tone="warning"`.
- **Info** (the old blue) is neutral: `sunken` fills with `ink-muted` text, and slot names in `figure-sm`.
- **Status words:** Queued, Printing, Ready, Failed, Cancelled and Declined. Cancelled and declined share the struck-through `declined` style. A free or idle printer uses `done`.
- **One primary button per view.** Buttons in list rows, such as queue cards and drafts, and in empty states are secondary.
- **Paused** and **warning** badge glyphs are drawn to match the system's own; add them to the design system if it gets a warning colour.
- **Money** is always Turkish lira (`CURRENCY` in `shared/presets.ts`), written with the symbol in both languages: ₺184.50 / ₺184,50. There's no currency setting.
- **Light or dark** follows the device unless the person picks one. The sun / moon button beside EN | TR (`ThemeToggle`) switches it; it's icon-only, as a universally known control. *Your account → Theme* offers Same as device, Always light and Always dark. The choice is saved in the browser, not the account (`client/src/lib/theme.ts`); `client/index.html` applies it before the first paint by setting `data-theme` on `<html>`.
- **Segmented in a form:** wrap it in `<Field group>`, which renders a `div`. A `<label>` would press the first option when its text is clicked.
- **Rubik for all text** (agreed 2026-12-28, the owner's pick from eight Turkish-ready fonts). It replaces both Instrument Sans (UI text) and Bricolage Grotesque (page titles, card titles, headings) wherever the design system names them, including the email font lists. Figures stay JetBrains Mono. The logo files are outlines, so the logo keeps its Bricolage letters. The change is in this app's `docs/design-tokens.json` only; add it to the design system before copying its tokens again, or it'll be lost.
- **Google button** (`components/GoogleButton.tsx`) uses Google's own colours and logo, as its [branding rules](https://developers.google.com/identity/branding-guidelines) ask, with the app's button shape and font. It's a secondary button. The only texts Google allows are "Continue with Google", "Sign in with Google" and "Sign up with Google", and their translations.
- **Emails** (`server/notify.ts`) can't use CSS variables, so they repeat the light theme's values. Update them if the light colours change.

Every text in the UI needs a Turkish translation too; see "Translations" in the README.

### Logo files

- `/brand/tridi-lockup.svg` — 3/D mark + wordmark, for light grounds (`plate`, `surface`). Header and sign-in.
- `/brand/tridi-lockup-dark.svg` — the same for dark grounds: `#FF7A45` top layer and dots, `#F7F3EC` lower layers and letters.
- `/brand/tridi-mark.svg` — the 3/D mark alone, light grounds. `#C4441A` top layer, `#1F1B16` lower layers; slots are transparent cut-outs.
- `/brand/tridi-mark-dark.svg` — the mark for dark grounds.
- `/brand/tridi-mark-mono.svg` — single ink, drawn in `currentColor`; inline it as SVG to recolour (via `<img>` it renders black). For one-colour print, embossing, laser engraving.
- `/brand/tridi-wordmark.svg` / `tridi-wordmark-dark.svg` — “tridi” alone, i-dots in filament. Outlined from Bricolage Grotesque ExtraBold.
- `/brand/tridi-wordmark-mono.svg` — single-ink wordmark, `currentColor` (black via `<img>`).
- `/brand/tridi-favicon.svg` — the mark with wider slots, cropped tight, for 16–32px.
- `/brand/tridi-app-icon.svg` — 512px rounded tile on `#1F1B16`, for the PWA manifest, apple-touch-icon and email header.
- `/brand/apple-touch-icon.png` (180 px, square), `/brand/icon-192.png` and `/brand/icon-512.png`: rendered from `tridi-app-icon.svg` for iOS and the web-app manifest.
