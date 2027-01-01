// What someone picked on a Maker's page, as a query string: the page keeps it in its address, and New
// print opens with it, also after signing up on the way.

export interface Picks {
  /** The MakerWorld link. */
  link: string;
  profileId?: number;
  plates?: number[];
  printerId?: number;
  /** slot -> spool */
  spools?: Record<number, number | null>;
  quantity?: number;
}

const numbers = (v: string | null) => (v === null ? undefined : v.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0));

export function readPicks(params: URLSearchParams): Picks | null {
  const link = params.get('link');
  if (!link) return null;
  const spools = params.get('spools');
  return {
    link,
    profileId: numbers(params.get('profile'))?.[0],
    plates: numbers(params.get('plates')),
    printerId: numbers(params.get('printer'))?.[0],
    spools:
      spools === null
        ? undefined
        : Object.fromEntries(
            spools
              .split(',')
              .map((s) => s.split(':').map(Number))
              .filter(([slot, id]) => Number.isInteger(slot) && Number.isInteger(id)),
          ),
    quantity: numbers(params.get('copies'))?.[0],
  };
}

export function picksQuery(p: Picks): string {
  const q = new URLSearchParams({ link: p.link });
  if (p.profileId) q.set('profile', String(p.profileId));
  if (p.plates) q.set('plates', p.plates.join());
  if (p.printerId) q.set('printer', String(p.printerId));
  if (p.spools) q.set('spools', Object.entries(p.spools).filter(([, id]) => id).map(([slot, id]) => `${slot}:${id}`).join());
  if (p.quantity && p.quantity > 1) q.set('copies', String(p.quantity));
  return q.toString();
}
