# Tridi

A self-hosted web app that lets family and friends send print requests to your 3D printers. You don't have to discuss each print with them.

People paste a **MakerWorld link**, or upload their own model. Before they confirm, they see:

- a **3D preview** on your printer's build plate, in the filament colour they picked (for uploaded files; a MakerWorld print shows the designer's pictures)
- the **exact print time and filament usage**, sliced on the server with Bambu Studio using your printer's profile
- **when it will be ready**, based on what the printer is doing right now and who is in the queue
- the **price**, itemised: filament, electricity, optional machine time, markup, handling fee and rounding

They can also see your **filament inventory**, including which spools are loaded in the AMS, and **live printer status**: progress, layer and time left. They get an **email** when their print starts, finishes, fails or is declined.

**MakerWorld links** are the quickest way in. After pasting one, people pick the print profile, if the model has several, and which of its plates to print. Profiles made for your printer come first. The time and filament are MakerWorld's own numbers for that profile, so nobody has to download anything. When you print it, the Queue's **Open on MakerWorld** button opens the exact profile; print it from there with *Open in Bambu Studio*. Tridi only reads a model's public details. MakerWorld files need a login, so Tridi never downloads them.

A print that's set up but not sent is **saved as a draft** automatically. People can leave and pick it up later from *New print*, *My prints* or the home page.

The app is in **English and Turkish**. Everyone starts in their browser's language and can switch with **EN | TR** in the header, on the sign-in page, or on their account page. The choice is saved to their account, so it follows them to other devices and their emails use it too.

Colours are **light or dark**, following the phone's or computer's own setting. The sun / moon button next to EN | TR switches between them; *Your account → Theme* goes back to following the device. That choice is saved on each device separately.

You get:

- a **queue** with ready-to-print sliced files
- **automatic tracking**: the printer starting and finishing a request updates it and deducts the filament
- a **payments** view that shows who owes what
- emails about new requests, failed prints and low filament

## Quick start

Requires Node.js 24 or newer. For exact numbers, install [Bambu Studio](https://bambulab.com/en/download/studio) on the same computer; it's auto-detected on macOS.

```bash
npm install
npm run dev        # development, with hot reload, at http://localhost:3000
```

For everyday use:

```bash
npm run build
npm start          # production at http://localhost:3000
```

On first visit you create the **owner account**. Then:

1. **Printers → Add printer.** Pick your model (e.g. *Bambu Lab A1*) to fill in the defaults, and choose your build plate. To get live status, fill in the **Live status** section (see below) and press **Test connection**.
2. **Filament → Add spool.** Add each spool with its material, brand, colour, grams left and price per kg. Material and brand pick the matching Bambu Studio filament profile when slicing.

   With live status set up, Tridi also offers the spools loaded in the AMS. The Filament page (and your home page) asks about any AMS spool that isn't in your inventory yet. You choose per spool whether to save it, with the details filled in from the printer:
   - **Bambu spools** with an RFID tag come with their product name, Bambu's colour name (when Bambu Studio is installed), weight and grams left. The tag identifies the spool itself, so it's never added twice.
   - **Other spools** come with material and colour only. Fill in the grams left, because the AMS can't measure them. Tridi can only recognise them by material and colour, so a second identical spool shows as "Looks like your …", and you can still add it as a new one.
   - Spools you save stay in your inventory after you take them out of the AMS. Spools you choose not to add aren't asked about again; **Import from AMS** shows them all.
3. **Settings.** Set:
   - pricing (all prices are in Turkish lira, ₺)
   - the **app address** (e.g. `http://192.168.1.106:3000`), which is used in email links and invites
   - a "How to pay" note
   - **email** (see below)
4. **Settings → Invite people.** Copy the invite link and send it to family and friends.

## Live status from a Bambu Lab printer

The app connects to the printer over your local network, read-only (it never sends commands). From that it shows:

- state, progress, layer, temperatures and time left
- what is loaded in each AMS slot, matched to your spools by material and colour

You need three things from the printer:

| | Where to find it |
|---|---|
| **IP address** | Printer screen → network settings. Reserve it in your router so it doesn't change. |
| **Access code** | Printer screen → network/LAN settings (8 characters) |
| **Serial number** | Printer screen → device info, or Bambu Studio → Device |

This works in normal (cloud) mode, so Bambu Handy and Bambu Studio keep working alongside it. It was tested on an A1 with AMS lite, firmware 01.09. If a future firmware refuses the connection, turning on *LAN Only Mode* (and *Developer Mode*) on the printer allows it again, but Handy and cloud printing stop working in that mode.

A few things the printer reports that the app handles:

- **Remaining %** is shown only for Bambu spools with an RFID tag. The printer reports "100%" for all other spools.
- **The external spool holder** is shown only while it's in use, or when no AMS is attached. The printer keeps reporting its last settings even when the AMS is feeding.

**Automatic tracking** (Settings → Automation) uses the live status:

- **Start:** download a request from the Queue; the file name starts with its number, like `PD12 Phone stand.gcode.3mf`. When the printer starts that file, the request moves to *printing* and the person is emailed. The number is looked for in both the print name and the file name, so it also works from the SD card. Without a number, a print whose name exactly matches a waiting request's title or file name is matched. Case and accents are ignored, so "ŞAPKA" matches "Şapka".
- **Finish:** when the printer finishes, the request is marked done, the filament is deducted from the matched spools, and the person is emailed.
- **Fail or cancel:** if the printer reports a failure or cancel, the request is marked failed, and the filament already used is deducted.
- **Your own prints:** prints that don't match a request show as *busy*, and the next free slot accounts for them.
- **MakerWorld prints** are opened from MakerWorld, so their name has no request number. One is matched when its name equals the request's name (the model's title, unless the person renamed it); otherwise use *Start printing* in the Queue.

## How time, filament and price are worked out

| What they send | Result |
|---|---|
| **MakerWorld link** | **MakerWorld's numbers** for the picked profile and plates, made by Bambu Studio for the printer the profile was made for. On another printer the time can differ a little. A profile made for a printer with a bigger build area (e.g. H2D) gets a warning. |
| **Sliced file:** `.gcode.3mf` (Bambu Studio / Orca: *Export plate sliced file*) or `.gcode` | **Exact.** Read from the file. |
| **Model:** `.stl`, `.obj`, plain `.3mf`, with Bambu Studio installed | **Exact.** Sliced on the server with your printer's stock profile, plate and the requested quality, infill, walls and supports. Usually takes a few seconds. |
| **MakerWorld / Bambu project `.3mf`**, with Bambu Studio installed | **Exact.** Made for your printer: sliced with the designer's own settings. Made for another printer, or with different materials: re-targeted to your printer's profile. |
| **Any model**, without Bambu Studio | **Estimated** from the mesh shape (about ±25%) |

The slicer runs in the background, one job at a time, and results are cached per configuration. It uses its own settings folder (`data/slicer-data`), so it never touches your Bambu Studio preferences and works while the app is open. Each sliced request keeps its output, so the Queue offers a ready-to-print file.

**Price formula:**

```
filament     = Σ grams × spool price/kg × (1 + waste %)
electricity  = printer watts × hours × price per kWh
machine time = hours × printer hourly rate          (optional)
total        = (filament + electricity + machine) × (1 + markup %) + handling fee
               → at least the minimum charge → rounded up
```

When there's no slicer, the shape-based estimate uses each printer's *speed factor* (mm³/s). If those estimates run short, lower it; if they run long, raise it.

## Email notifications

Settings → Email notifications takes any SMTP account. For **Gmail**:

- server `smtp.gmail.com`, port `465`, SSL on
- username: your address
- password: an [app password](https://myaccount.google.com/apppasswords) (needs 2-Step Verification)

Use **Save & send me a test email** to check it. Each person can turn emails off on their account page.

| Email | Sent to |
|---|---|
| New request, printer stopped a print, spool below 150 g | owners |
| Print started, ready (with how to pay), failed, declined | the requester |

## Letting others reach it

The server listens on all network interfaces and prints its LAN address at startup.

- **Same Wi-Fi:** share the network address, and set it as the *app address* in Settings.
- **From anywhere:** use [Tailscale](https://tailscale.com) (each person installs it) or a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) (public HTTPS URL). Behind a proxy or tunnel, set `TRUST_PROXY=1`.

## Where things live

```
server/            Express API (Node 24 runs the TypeScript directly, no build step)
  analysis/        STL / OBJ / 3MF / G-code parsing, mesh volume and area, previews
  slicer/          Bambu Studio CLI: profile flattening, slice planning, background queue
  bambu.ts         live printer status over local MQTT
  tracker.ts       printer events → request start / finish / fail
  ams.ts           matches AMS trays to inventory spools
  notify.ts        email notifications
  jobs-service.ts  request lifecycle (shared by the API and the tracker)
  estimate.ts      time, filament and price
  schedule.ts      printer timelines and "free at" times
  routes/          HTTP API
client/src/        React app (Vite); three.js model viewer
  styles/          tokens.css (generated: npm run design:tokens) and fonts.css
client/public/     logos, favicon and app icons (brand/), web-app manifest
shared/            types and presets used by both sides
docs/              DESIGN.md (design rules) and design-tokens.json
data/              printdesk.db (SQLite), uploads/ (incl. sliced files), slicer-data/
```

**Back up** the `data/` folder. It holds everything. Database upgrades run automatically on start.

Unsent drafts, including their uploaded file, are deleted 30 days after they were last opened or edited (`DRAFT_DAYS` in `shared/presets.ts`). Drafts are private: you can't see other people's drafts in the app.

### Translations

The English text in the code is the key. Turkish lives in `shared/i18n-tr.ts`.

- In the app, wrap text in `t('…')`, or `tr('…')` when it contains `<b>` tags or links.
- Server messages stay in English. The app translates them when it shows them, and placeholders such as `{field} is required.` cover messages with values filled in.
- Emails are translated on the server for each recipient.

Run `npm run i18n:check` after changing text. It lists anything that still needs Turkish.

### Configuration (environment variables)

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `HOST` | `0.0.0.0` | use `127.0.0.1` to keep it local-only |
| `DATA_DIR` | `./data` | |
| `MAX_UPLOAD_MB` | `300` | |
| `TRUST_PROXY` | unset | set when behind a reverse proxy or tunnel |
| `SLICER_PATH` | auto-detect | Bambu Studio executable (also settable in Settings) |
| `SLICER_PROFILES` | auto-detect | Bambu Studio `resources/profiles` folder, if not next to the executable |

On Linux, use the Bambu Studio AppImage (extracted) and point `SLICER_PATH` at it. A headless server may need a virtual display (`xvfb-run`).

## Ideas for later

See [IDEAS.md](IDEAS.md).

## License

MIT. See [LICENSE](LICENSE).
