# Tridi

A self-hosted web app that lets people send print requests to other people's 3D printers. Nobody has to discuss each print.

Everyone who signs up says which of the two they are:

- **Maker:** has a 3D printer. A Maker adds printers and filament, sets prices, and works through their own queue.
- **User:** wants something printed. A User picks a Maker's printer, sends a model and follows it until it's ready.

One Maker is enough, for instance for family and friends. See "Makers and Users" below for what each one sees.

People paste a **MakerWorld link**, or upload their own model. Before they confirm, they see:

- **whose printers** there are, and when each one is free
- a **3D preview** on the printer's build plate, in the filament colour they picked (for uploaded files; a MakerWorld print shows the designer's pictures)
- the **sliced layers**, once Bambu Studio has sliced their file: plate by plate, with a slider, supports included. Files that were already sliced show them right away
- the **exact print time and filament usage**, sliced with Bambu Studio using the printer's profile
- **when it will be ready**, based on what the printer is doing right now and who is in the queue
- the **price**, itemised: filament, electricity, optional machine time, markup, handling fee and rounding

Other people's prints only show as busy time: names and print titles are visible to the person who sent the print and to the Maker who prints it, nobody else.

They can also see each Maker's **filament inventory**, including which spools are loaded in the AMS, and **live printer status**: progress, layer and time left. They get an **email** when their print is accepted, starts, finishes, fails or is declined, when the Maker writes to them, and when the Maker sends new details for it.

**MakerWorld links** are the quickest way in. After pasting one, people pick the print profile, if the model has several, and which of its plates to print. Profiles made for one of the printers here come first, marked with its name, such as "Suitable for A1". The time and filament are MakerWorld's own numbers for that profile, so nobody has to download anything. MakerWorld slices most profiles for several printers, so people see its numbers for the printer they pick. When it has none for that printer, they see the ones for the printer the profile was made for, marked as approximate. When you print it, the Queue's **Open on MakerWorld** button opens the exact profile; print it from there with *Open in Bambu Studio*. Tridi only reads a model's public details. MakerWorld files need a login, so Tridi never downloads them.

A print that's set up but not sent is **saved as a draft** automatically. People can leave and pick it up later from *New print*, *My prints* or the home page. A request that's still waiting can be **changed**, and a finished one **printed again**.

The app is in **English and Turkish**. Everyone starts in their browser's language and can switch with **EN | TR** in the header, on the sign-in page, or on their account page. The choice is saved to their account, so it follows them to other devices and their emails use it too.

Colours are **light or dark**, following the phone's or computer's own setting. The sun / moon button next to EN | TR switches between them; *Your account → Theme* goes back to following the device. That choice is saved on each device separately.

A Maker gets:

- a **page of their own** to share, where anyone sees the price of a MakerWorld model before signing up (see below)
- a **queue** with ready-to-print sliced files
- **new details for a request**: when the print turns out different from what the person agreed to, they decide whether to go on (see below)
- **automatic tracking**: the printer starting and finishing a request updates it and deducts the filament
- a **filament manager** that keeps every spool's grams right: a history of every change, weighing on a kitchen scale, your own prints counted too, spare rolls and a running-low list
- a **payments** view that shows who owes what
- **messages** with the person on each request
- emails about requests, messages, failed prints and low filament

## Quick start

Requires Node.js 24 or newer. For exact numbers, install [Bambu Studio](https://bambulab.com/en/download/studio) on the same computer; it's auto-detected on macOS. If Tridi runs on a server, it can use the Bambu Studio on your own computer instead (see "Slicing on another computer").

```bash
npm install
npm run dev        # development, with hot reload, at http://localhost:3000
```

For everyday use:

```bash
npm run build
npm start          # production at http://localhost:3000
```

On first visit you create the first account. It's the **site owner** and a Maker at the same time. Then:

1. **Printers → Add printer.** Pick your model (e.g. *Bambu Lab A1*) to fill in the defaults, and choose your build plate. To get live status, fill in the **Live status** section (see below) and press **Test connection**.
2. **Filament → Add spool.** Add each spool with its material, brand, colour, grams left and price per kg. Material and brand pick the matching Bambu Studio filament profile when slicing. If you're not sure how much is left, **Weigh** it afterwards (see "Keeping filament right" below).

   With live status set up, Tridi also offers the spools loaded in the AMS. The Filament page (and your home page) asks about any AMS spool that isn't in your inventory yet. You choose per spool whether to save it, with the details filled in from the printer:
   - **Bambu spools** with an RFID tag come with their product name, Bambu's colour name (when Bambu Studio is installed), weight and grams left. The tag identifies the spool itself, so it's never added twice.
   - **Other spools** come with material and colour only. Fill in the grams left, because the AMS can't measure them. Tridi can only recognise them by material and colour, so a second identical spool shows as "Looks like your …", and you can still add it as a new one.
   - Spools you save stay in your inventory after you take them out of the AMS. Spools you choose not to add aren't asked about again; **Import from AMS** shows them all.
3. **Settings → Your printing.** Set:
   - how people reach you and pay you
   - pricing (all prices are in Turkish lira, ₺)
   - your own page, if you want one to share
4. **Settings → The site.** Set:
   - the **app address** (e.g. `http://192.168.1.106:3000`), which is used in email links and the sign-up link
   - **email** (see below)
5. **Settings → The site → Sign-up link.** Anyone can create an account, as a User or as a Maker (there's no invite code), so share the link wherever you like. Visitors who aren't signed in first see a short page that explains how it works in three steps and what the app takes care of for them. It gives estimates rather than exact times and prices, because an uploaded model only gets exact numbers once it's sliced. New accounts are limited to 5 per hour from one address, against bulk sign-ups. You can delete unwanted accounts under **Settings → The site → People**.

## Makers and Users

| | User | Maker | Site owner |
|---|---|---|---|
| Send prints to any Maker, follow them, change or cancel them while they wait | ✓ | ✓ | ✓ |
| Own printers, filament, prices, queue, payments and page to share | | ✓ | ✓ |
| Live status and automatic tracking | | | ✓ |
| Email, Google sign-in, slicing, accounts | | | ✓ |

- **Signing up:** people choose between *I want something printed* and *I have a 3D printer*. Someone who signs up with Google without choosing is asked once, before the app opens. Everyone can switch later under *Your account*. A Maker can only stop once no request is open; their printers and filament are kept in case they come back.
- **New Makers** can take requests as soon as they've added a printer. Nobody approves them first.
- **Kept apart:** a Maker sees only the requests sent to their own printers, and the files that came with them. That goes for the site owner too. Prices, payments, settings and the cost of a spool are each Maker's own.
- **What others see of a Maker:** a name (their first name until they set another), a note if they write one, and their printers and filament. Nothing says where they are. How to reach them is shown only to people who sent them a request, and how to pay when someone is about to send one.
- **Live status** is for the site owner's printers only, because the server connects to printers over its own network. Other Makers start and finish their prints in the Queue by hand.
- **Deleting an account** is something everyone can do themselves, see below.

An update from a version without Makers gives the printers, filament, settings and requests that were there to the first site owner. Everyone else becomes a User.

## A Maker's own page

Under **Settings → Your printing → Your own page**, a Maker can switch on a page with an address like `https://print.example.com/m/mert`, to share on Instagram or WhatsApp. It's off until they do.

- **Anyone with the link** can paste a MakerWorld link there, pick the profile, plates, printer, colours and copies, and see the time and the itemised price. Uploading a file needs an account.
- **Sending a request needs no account**, only a name and an email address. Tridi emails a link, and the Maker gets the request once the person has opened it and pressed *Send print request*. Until then nothing is in the queue. The link works for 24 hours. If the price changed in the meantime, the request becomes a draft to check first.
- **It shows** the Maker's name and note, their printers with when each is next free, their filament colours, and their prices. It doesn't show what is being printed or for whom, how much is left on a spool, how to reach the Maker or how to pay.
- **The address** is made from the Maker's name, and can be changed. Links with the old address stop working then.
- Search engines are asked not to list the page. Visitors can look up 20 new models in 10 minutes, so that MakerWorld doesn't get more requests than people need.

### People without an account

After their first request, they're a *guest*: they can do what a User can (messages, changing, printing again), but have no password. The links in their emails let them in, each for 90 days, so anyone they forward one to can see their requests too. A guest who sets a password under *Your account*, or connects Google, has an account like any other, and the links in older emails stop letting anyone in.

- **An address that already has an account** can't be used this way; the person signs in instead. Someone who signs up with a guest's address gets an email to set the password, because the requests are only for the owner of the address.
- **Against bulk requests:** the page takes up to 10 requests an hour from one visitor, 5 for one email address, and 60 altogether.
- **Switching it off:** every Maker can turn off *People can send a request without an account* next to their page's address. Visitors then sign up to send a request, and what they picked is kept. It works the same way while email or the app address isn't set up, because nobody could confirm their address.
- Guests can't become Makers or site owners before they have a password. The site owner sees them marked under **Settings → The site → People**.

## Deleting an account

Everyone can delete their own account under *Your account → Delete your account*: Makers, Users, and guests. It takes the password, or the email address for someone who has no password. It can't be undone, and they get one last email that it's done.

- **What goes:** name, email address, uploaded files, drafts, notes and messages. For a Maker also their printers, filament, prices, page and payment history.
- **Requests that are waiting** end. The ones they sent are cancelled and the Maker gets an email; the ones in their own queue are declined and the people who sent them get an email.
- **What Makers keep:** the prints they made for that person, because they're part of their filament and payment history: title, model link (MakerWorld only), settings, colours, grams, price, and whether it's paid. They show as *Deleted account*, and nothing links them to each other or to a person. Requests that were never printed are removed.
- **What people keep when a Maker leaves:** their own prints and files, without the Maker's name.
- **Not while something is printing.** Whoever sent the print or is making it can delete their account once it's finished or failed.
- **The only site owner** has to make someone else a site owner first.

The site owner can delete anyone else's account under **Settings → The site → People**. The same things go and stay, except that it also works during a print: one they sent stays in its Maker's queue as *Deleted account* until it's finished, and one they were making counts as failed.

Backups you made earlier, such as copies of the database, still hold what was in them.

## From request to print

1. **Accept.** A new request shows as *New* in the Queue, and as *Not accepted yet* to the person who sent it. **Accept** tells them by email that it will be printed. Starting a print, or agreeing on new details, counts as accepting too.
2. **Messages.** Both sides can write on a request, from the Queue and from *My prints*, before, during and after the print. The other one gets an email with the message, and sees it on the home page. Answers go through the site, not by replying to the email.
3. **Change.** While a request waits, the person can change its colours, copies, settings, printer (of the same Maker) and notes. It keeps its place in the queue, and the agreed price unless the printer, filament, copies or settings change. The Maker gets an email with what changed, and accepts it again. For another file, another profile or another Maker, they send a new request.
4. **Print again.** On a request that's over, this makes a new draft with the same file and choices, to check and send.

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
- **Several plates:** each plate is a print of its own, so the request stays open and shows *2 of 4 plates done* until the last one has finished. The next plate is recognised when its name is the same apart from the plate number; if it has another name, the Queue asks. Between plates the printer can print something else. A plate that fails or is stopped doesn't fail the request: what it used is deducted, you get an email, and you print that plate again. Several copies count as several times all plates. Copies of a single plate count as one print, because they often go on that plate together. If you printed everything another way, press **Finished**.
- **Fail or cancel:** for a request with one plate, if the printer reports a failure or cancel, the request is marked failed, and the filament already used is deducted.
- **Your own prints:** prints that don't match a request show as *busy*, and the next free slot accounts for them. Tridi also notes which spools fed them, so you can count their filament (see below).
- **MakerWorld prints** are opened from MakerWorld, so their name has no request number. One is matched when its name equals the request's name (the model's title, unless the person renamed it). Otherwise, while MakerWorld requests wait for that printer, the Queue asks: *Is this “Phone stand” for Ann?* Say yes and Tridi follows it from there, also when the printer has already finished it. Say no and it's one of your own prints. *Start printing* in the Queue does the same as saying yes.

## When a print turns out different

Sometimes you prepare a request in Bambu Studio and find another time, filament or price than the person agreed to. **Send new details** on the request in the Queue:

1. Enter the new time and filament. The price is worked out with your rates; type another one if you like, and add a message.
2. The person gets an email with the old and new details side by side, and sees them on *My prints* and the home page. They choose **Continue with the new details** or **Cancel the request**, and you get an email with their answer.

Until they answer, the request keeps its place in the queue but can't be started or marked done, and the printer starting its file doesn't start it either. You can **change** the details again, **take them back**, or decline the request. If they get no email (theirs are off, or sending failed), the Queue says so.

For MakerWorld prints there's also **Correct time**: it only puts Bambu Studio's time and filament on the print. The price stays, so nobody is asked.

## Keeping filament right

The printer never tells anyone how much filament is left on a spool without a Bambu tag, and even tagged spools only report a rough percentage. So Tridi keeps its own count, and each spool's **Details** show why it says what it says: a history of every change with what was left afterwards.

- **Requests** take their filament off when they're marked done (or finished by automatic tracking). A failed one takes off what you enter. Past requests from before the history existed are listed too.
- **Your own prints** (from Bambu Studio, Handy or MakerWorld) count as well:
  - With live status, Tridi notices every print that isn't a request and which AMS spools fed it. When it ends, it's listed under *Your own prints* on the Filament page (and your home page asks about it). The printer doesn't report grams, so you enter them: Bambu Studio shows them after slicing, and MakerWorld for each plate. When you print the same thing again, last time's grams are filled in. Skip a print that was really a request, so it isn't counted twice.
  - Without live status (for example on a server that can't see the printer), use **Log use** on the spool.
- **Weigh** a spool on a kitchen scale to set it exactly. Tridi takes the empty spool off: weigh an empty one of the same brand once, and it's remembered (and offered for other spools of that brand).
- **New roll** when a roll runs out: it goes back to full, optionally from your **spare rolls**, the sealed ones on the shelf. Spare rolls count towards what people can order.
- **Running low** lists spools under 150 g, counting spare rolls and what queued prints need, with a **Buy more** link if you saved where you buy it. The page also shows what's on hand, what it's worth and how much you've used in the last 30 days, and each spool says how long it lasts at that pace.
- **Group** and **Sort** arrange the list: by type (PLA, PETG and so on), by brand inside each type, and by what's left or used most. Every group shows how much is left in it. The choice is kept on the device.

## How time, filament and price are worked out

| What they send | Result |
|---|---|
| **MakerWorld link** | **MakerWorld's numbers** for the picked profile and plates, for the picked printer. If MakerWorld has none for it, the numbers of the printer the profile was made for, marked as **approximate**. MakerWorld uses the designer's settings; if you slice with others, put Bambu Studio's time and filament on the print with *Correct time* in the Queue. A profile made for a printer with a bigger build area (e.g. H2D) gets a warning. |
| **Sliced file:** `.gcode.3mf` (Bambu Studio / Orca: *Export plate sliced file*) or `.gcode` | **Exact.** Read from the file. |
| **Model:** `.stl`, `.obj`, plain `.3mf`, with Bambu Studio installed | **Exact.** Sliced with your printer's stock profile, plate and the requested quality, infill, walls and supports. Usually takes a few seconds. |
| **MakerWorld / Bambu project `.3mf`**, with Bambu Studio installed | **Exact.** Made for your printer: sliced with the designer's own settings. Made for another printer, or with different materials: re-targeted to your printer's profile, keeping what the designer changed (speeds, wall order, brim…), like *Transfer* in Bambu Studio. |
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

### Slicing on another computer

When Tridi runs on a small server, the Bambu Studio on your own Mac can do the slicing. A small helper there asks Tridi for work, slices the file and sends the result back. It only makes outgoing connections, so nothing has to be opened on your network.

1. On that computer, get this project (`git clone`, or `git pull` if you have it) and run `npm install`. It needs Bambu Studio and Node.js.
2. In Tridi, open **Settings → The site → Automation → Slice on another computer** and copy the command.
3. Run it in the project folder. On a Mac, the helper then starts by itself whenever you log in. On Linux, the setup prints the command to keep running.

- **While that computer is off or asleep**, new uploads get the shape-based estimate; prints sliced before keep their exact numbers. Tridi notices within a minute, and when the computer is back.
- **What it opens:** every file people upload for a quote goes through Bambu Studio there, so keep Bambu Studio up to date. The files are deleted right after slicing.
- **Updating:** `npm run slicer:setup` again, without the address and code. Needed when Settings says the helper is out of date.
- **Removing:** `npm run slicer:setup -- --remove` there, and **Disconnect** in Settings.

The helper lives in `~/.tridi-slicer`, with its log in `helper.log`. The code in the command lets a computer read uploads that wait to be sliced, so treat it like a password. **Get a new command** replaces it.

## Email notifications

Settings → The site → Email notifications takes any SMTP account. Every Maker's emails go out through it. For **Gmail**:

- server `smtp.gmail.com`, port `465`, SSL on
- username: your address
- password: an [app password](https://myaccount.google.com/apppasswords) (needs 2-Step Verification)

Use **Save & send me a test email** to check it. Each person can turn emails off on their account page.

With email and the **app address** set, the sign-in page also offers **Forgot password?**. It emails a link for a new password, which works once, for one hour, and signs the person out everywhere else. Without them, the site owner sets a new password under **Settings → The site → People**.

| Email | Sent to |
|---|---|
| New request, change to a request, accepted request cancelled, waiting request gone because the person deleted their account, answer to new details, printer stopped a print, spool below 150 g | the Maker |
| Request accepted, new details to accept or not, print started, ready (with how to pay), failed, declined | the person who sent it |
| Message on a request | the other side |
| Link to confirm a request sent without an account | the address entered on the Maker's page |
| Link for a new password | whoever asked for it, also with emails turned off |
| Account deleted | whoever deleted their own account, also with emails turned off |

## Sign in with Google

People can sign in and sign up with their Google account, next to email and password. It's off until you connect Tridi to Google, which is free and takes a few minutes. Google only sends people back to an address that starts with `https`, or to `localhost`, so this doesn't work on a plain network address such as `http://192.168.1.20:3000`.

1. In Tridi, open **Settings → The site** and check that the **app address** is the one people use, e.g. `https://print.example.com`. Then find **Sign in with Google** and copy the **redirect address**.
2. Open [Google Cloud](https://console.cloud.google.com/auth/clients) and create a project if you have none. Google first asks for an app name, a support email and the audience: choose **External**.
3. Choose **Create client**, type **Web application**, and add the address you copied to **Authorized redirect URIs**.
4. Copy the **client ID** and **client secret** into Tridi's Settings and save. Google shows the secret only once. The button appears on the sign-in and sign-up pages.

Tridi asks Google only for the person's name, email address and Google account id. The pages load nothing from Google; people only go there when they press the button.

- **New people** get an account with the name and email from Google, and no password. They can set one under *Your account*.
- **People who already have an account** with the same email enter its password once, and the two are connected. Tridi doesn't check email addresses at sign-up, so this keeps someone from preparing an account with another person's email. They can also connect Google under *Your account*.
- **If you turn it off**, people without a password can't sign in until you give them one under **Settings → The site → People → Reset password**.

## Letting others reach it

The server listens on all network interfaces and prints its LAN address at startup.

- **Same Wi-Fi:** share the network address, and set it as the *app address* in Settings.
- **From anywhere:** use [Tailscale](https://tailscale.com) (each person installs it) or a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) (public HTTPS URL). Behind a proxy or tunnel, set `TRUST_PROXY=1`.

## Where things live

```
server/            Express API (Node 24 runs the TypeScript directly, no build step)
  analysis/        STL / OBJ / 3MF / G-code parsing, mesh volume and area, previews
  slicer/          Bambu Studio CLI: profile flattening, slice planning, background queue, helper for slicing on another computer
  bambu.ts         live printer status over local MQTT
  tracker.ts       printer events → request start / finish / fail
  runs.ts          printer events → your own prints, waiting to be counted (or to be told which request they are)
  spools.ts        every change to a spool's grams, and its history
  ams.ts           matches AMS trays to inventory spools
  notify.ts        email notifications
  google.ts        signing in with Google
  jobs-service.ts  request lifecycle (shared by the API and the tracker)
  changes.ts       new details for a request, and the person's answer
  messages.ts      messages on a request
  pages.ts         Makers' own pages: what people who aren't signed in may see
  limit.ts         limits on how often something can be done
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
| `TRUST_PROXY` | unset | set when behind a reverse proxy or tunnel: how many there are (usually `1`), or their addresses |
| `SLICER_PATH` | auto-detect | Bambu Studio executable (also settable in Settings) |
| `SLICER_PROFILES` | auto-detect | Bambu Studio `resources/profiles` folder, if not next to the executable |

On Linux, use the Bambu Studio AppImage (extracted) and point `SLICER_PATH` at it. A headless server may need a virtual display (`xvfb-run`).

## Ideas for later

See [IDEAS.md](IDEAS.md).

## License

MIT. See [LICENSE](LICENSE).
