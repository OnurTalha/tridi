# Ideas for later

Things to add to Tridi when there's time. A line or two is enough for a new idea; the details can wait until we pick it up.

When an idea is built, it moves to **Done** with the date.

## Up next

### Cancelling a queued request puts it back as a draft

Today, someone who wants to change a request (colour, copies, a note) has to cancel it and start over. Instead, cancelling could put it back in their drafts with everything filled in, so they adjust it and send it again.

- This also covers editing a queued request: an **Edit** button could do the same in one step.
- Only while the request is waiting in the queue, not once it's printing.

*Added 2026-11-11.*

## Ideas

### Add spools from what's loaded in the AMS

The printer already reports the material and colour in each AMS slot. A slot that doesn't match any spool in the inventory could offer **Add to inventory**, filled in from the slot. That's quicker than typing in about 20 spools by hand.

*Notes:* the live status has each slot's material, colour and Bambu product name (e.g. "PLA Basic").

*Added 2026-11-11.*

### Show when the printer needs attention

When the A1 stops for a problem (filament ran out, a clog, a failed first layer), the printer card only shows "Paused". It could say **Needs attention** with the reason, and email the owner.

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

### Each part in its own colour in the 3D preview

Multi-colour models are shown in a single colour. Showing each part in the colour picked for it makes it easier to check before sending.

*Added 2026-11-05.*

## Done

- **Drafts:** an unsent print is saved automatically and can be continued later. *2026-11-11*
