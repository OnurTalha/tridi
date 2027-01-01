# Ideas for later

Things to add to Tridi when there's time. A line or two is enough for a new idea; the details can wait until we pick it up.

When an idea is built, it moves to **Done** with the date.

## Up next

Nothing picked yet.

## Ideas

### Show when the printer needs attention

When the A1 stops for a problem (filament ran out, a clog, a failed first layer), the printer card only shows "Paused". It could say **Needs attention** with the reason, and email the Maker.

*Notes:* the printer's status includes `print_error` and an `hms` list of error codes.

*Added 2026-11-11.*

### Camera snapshot on the printer card

A still picture from the printer's camera, refreshed every minute or so, so people can see their print without asking.

*Notes:* the A1's camera service (port 6000) is open on the local network and uses the same access code.

*Added 2026-11-05.*

### Send a request straight to the printer

A **Print now** button in the Queue, instead of downloading the file and starting it from Bambu Studio.

*Notes:* current firmware only allows this in LAN Only + Developer Mode, which turns off Bambu Handy and cloud printing.

*Added 2026-11-05.*

### Re-order the queue

Drag requests up or down in the Queue to change what prints first.

*Added 2026-11-05.*

### Count own prints' grams automatically

Today a Maker types the grams of their own prints (Tridi only knows which spools fed them). The printer keeps the print's file on its SD card, which says the grams per filament, so Tridi could read them itself.

*Notes:* the file is reachable over the printer's FTPS (port 990, user `bblp`, the access code), read-only. Not tried on the A1 yet: where the file sits differs between prints sent from Bambu Studio and from the cloud, and it needs the SD card. Test with the real printer first.

*Added 2026-12-28.*

### Drying and spool labels

- Note when a spool was last dried, and remind about the ones that soak up moisture (PETG, TPU, nylon) after a few weeks open.
- Print a small label with a QR code per spool that opens its details, for weighing it quickly.

*Added 2026-12-28.*

### Each part in its own colour in the 3D preview

Multi-colour models are shown in a single colour. Showing each part in the colour picked for it makes it easier to check before sending.

*Added 2026-11-05.*

### The app on its own address, app.triditr.com

Keep the landing page on triditr.com and move the app to app.triditr.com, so signing in from the landing page takes people there. Worth doing when the landing page grows into a separate site (a blog, a site builder); until then one address does the same job.

*Notes:* needs a DNS record and web server setup, a new app address in Settings so email links are right, the new redirect address in Google Cloud (Settings → Sign in with Google shows it), and redirects so old links keep working. The session cookie belongs to triditr.com alone, so everyone signs in again once.

*Added 2026-12-28.*

### Live status for every Maker

Only the site owner's printers have live status and automatic tracking, because the server connects to printers over its own network. Another Maker's printer is on another network. A small helper on their own computer, like the one that slices, could send the status in.

*Added 2027-01-01.*

## Done

- **Deleting an account:** everyone can delete their own account from their account page. Waiting requests end, with an email to the other side. Makers keep what they printed for someone (title, colours, price, paid or not) without saying who it was. *2027-01-01*
- **Requests without an account:** on a Maker's own page, people send a request with a name and an email address. They confirm it with a link by email, and the links in later emails bring them back to it. Setting a password makes it an account. *2027-01-01*
- **A Maker's own page:** a Maker can switch on a page to share. Anyone with the link pastes a MakerWorld link and sees the price before signing up. *2027-01-01*
- **Changing a waiting request and printing again:** people change colours, copies, settings or notes of a request while it waits, and it keeps its place in the queue. This replaces the idea that cancelling puts a request back as a draft. *Print again* makes a new draft from a request that's over. *2027-01-01*
- **Accepting a request:** the Maker can say they'll print it before it starts, and the person gets an email. *2027-01-01*
- **Messages on a request:** the person and the Maker can write to each other on the request, with an email to the other one. *2027-01-01*
- **Forgotten password:** people get a link by email to set a new one, instead of asking the site owner. *2027-01-01*
- **Makers and Users:** people say at sign-up whether they have a 3D printer or want something printed. Every Maker has their own printers, filament, prices, queue and payments, and sees only the requests sent to them. People pick whose printer to print on. *2027-01-01*
- **Drafts:** an unsent print is saved automatically and can be continued later. *2026-11-11*
- **Add spools from the AMS:** when the AMS holds spools that aren't in the inventory, the owner is asked whether to save each one. Bambu spools are recognised by their RFID tag; saved spools stay after they leave the AMS. *2026-11-12*
- **Follow MakerWorld prints and plates:** when the printer starts a print without a request number while a MakerWorld request waits, the Queue asks whether it's that request. Requests with several plates stay open until the last plate is done. *2026-12-31*
- **New details for a request:** when the owner finds another time, filament or price than the person agreed to, they send the new details with a message. The person gets an email and continues or cancels; the print waits until then. *2026-12-31*
- **Filament in groups:** the Filament page groups spools by type and by brand inside each type, with how much is left in every group. Groups and spools can be sorted by type, brand, colour name, most or least left, and most used. *2026-12-31*
- **Sliced layers before sending:** the New print page shows an uploaded file as Bambu Studio sliced it, layer by layer and plate by plate, supports included. Not for MakerWorld links: MakerWorld doesn't share the file without signing in. *2026-12-29*
- **MakerWorld profiles made for another printer:** people see MakerWorld's time and filament for the printer they pick. When it has none, the numbers are marked as approximate. The owner can correct both on a sent print, because MakerWorld counts with the designer's settings. *2026-12-28*
- **Slicing on another computer:** when Tridi runs on a server, uploads are sliced by the Bambu Studio on the owner's own computer, so people see exact numbers. While it's off, they see an estimate. *2026-12-28*
- **Several plates in the preview:** a file that needs more than one plate is shown plate by plate: as saved in a Bambu Studio project, or laid out by the app when the parts don't fit on one. The estimate counts each plate as its own print. *2026-12-28*
- **Private queue:** the printer cards and schedule no longer show other people's names or print titles, only when the printer is busy. The owner still sees everything. *2026-12-28*
- **Open sign-up and a landing page:** no invite code any more; anyone can create an account, up to 5 an hour from one address. Signed-out visitors see a page that explains the app in three steps, with an example quote. *2026-12-28*
- **Filament manager:** every change to a spool's grams is kept in its history (requests, own prints, weighing, changes by hand, new rolls). Own prints seen on the printer wait to be counted, prefilled from last time; without live status they're logged on the spool. Weighing takes off the empty spool's remembered weight. Spare rolls, a new-roll action, a running-low list with shop links, stock worth, 30-day use and how long each spool lasts. *2026-12-28*
- **Print from a MakerWorld link:** pasting a link is the main way to start a print; uploading a file stays beside it. People pick the profile and plates, and see MakerWorld's time and filament with the price. The owner opens the profile on MakerWorld to print it. *2026-12-01*
- **Light or dark theme:** a sun / moon button in the header and on sign-in, and *Theme* on the account page (Same as device, Always light, Always dark), saved per device. *2026-11-12*
