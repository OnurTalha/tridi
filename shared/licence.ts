// A MakerWorld model's licence, and what it means when somebody pays for a print of it. MakerWorld sends
// Creative Commons licences as their parts ("BY-NC-SA") and its own ones by name:
// - Standard Digital File License and its variants: no selling, and no use "in which you charge money, or
//   collect fees" without permission.
// - MakerWorld Exclusive License: no commercial use.
// - Creative Commons with NC: no commercial use. The others allow it; all but CC0 ask for credit.
// This only informs people. Nothing is blocked, because the designer may have given permission.

export type PaidPrints = 'allowed' | 'credit' | 'noncommercial' | 'permission' | 'unknown';

export interface Licence {
  /** As people know it: "CC BY-NC 4.0", "Standard Digital File License". Empty when MakerWorld doesn't say. */
  name: string;
  /** Where its text is, for Creative Commons. MakerWorld shows the text of its own ones on the model's page. */
  url: string | null;
  /** Whether a print of the model may be paid for. */
  paid: PaidPrints;
}

export function licenceOf(raw: string): Licence {
  const name = raw.trim();
  if (/^CC-?0\b/i.test(name)) return { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', paid: 'allowed' };
  const cc = name.match(/^(?:CC[ -])?(BY(-NC)?(?:-SA|-ND)?)(?:[ -]4\.0)?$/i);
  if (cc) {
    const parts = cc[1].toUpperCase();
    return { name: `CC ${parts} 4.0`, url: `https://creativecommons.org/licenses/${parts.toLowerCase()}/4.0/`, paid: cc[2] ? 'noncommercial' : 'credit' };
  }
  if (/^(standard digital file|makerworld exclusive) license\b/i.test(name)) return { name, url: null, paid: 'permission' };
  return { name, url: null, paid: 'unknown' };
}
