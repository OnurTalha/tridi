/** "Bambu Lab A1" and "A1" are the same printer; "A1 mini" isn't. */
export const modelKey = (name: string) => name.toLowerCase().replace(/bambu\s*lab/g, '').replace(/[^a-z0-9]/g, '');

/** True when both are known and differ, so numbers made for one don't hold for the other. */
export const isOtherPrinter = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && modelKey(a) !== modelKey(b);
