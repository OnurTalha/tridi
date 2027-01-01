/**
 * Email notifications (SMTP via nodemailer). Everything is fire-and-forget: a slow or
 * broken mail server never blocks a request; the last error is shown in Settings.
 */
import { createTransport } from 'nodemailer';
import { isGuest } from './auth.ts';
import { db } from './db.ts';
import { CONFIRM_HOURS, guestPath, holdRequest, type PendingRequest } from './guests.ts';
import { getMakerSettings, getSettings } from './settings.ts';
import { CURRENCY } from '../shared/presets.ts';
import { formatDuration, isLang, localeOf, translate, translateMessage, type Lang, type Vars } from '../shared/i18n.ts';
import type { Job, Settings } from '../shared/types.ts';

type Transport = ReturnType<typeof createTransport>;

let transport: Transport | null = null;
let transportKey = '';
export let lastEmailError: string | null = null;

function transportFor(s: Settings): Transport | null {
  if (!s.smtpHost) return null;
  const key = [s.smtpHost, s.smtpPort, s.smtpSecure, s.smtpUser, s.smtpPass].join('|');
  if (!transport || key !== transportKey) {
    transport?.close();
    transport = createTransport({
      host: s.smtpHost,
      port: s.smtpPort || (s.smtpSecure ? 465 : 587),
      secure: s.smtpSecure,
      auth: s.smtpUser ? { user: s.smtpUser, pass: s.smtpPass } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    transportKey = key;
  }
  return transport;
}

export const emailConfigured = () => !!getSettings().smtpHost;
/**
 * Whether an email can carry a link that has to work, such as one for a new password. The address comes
 * from Settings only: one taken from the request could be made to point at someone else's site.
 */
export const canEmailLinks = () => emailConfigured() && !!getSettings().publicUrl;

const howToStop = (lang: Lang) => translate(lang, 'You can turn these emails off on your account page.');

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Mail {
  to: string;
  /** Language of the recipient; also used for the footer. */
  lang: Lang;
  subject: string;
  heading: string;
  lines: string[];
  /** Label/value rows shown in a small table. */
  facts?: [string, string][];
  note?: string;
  button?: { label: string; path: string };
  /** Below the card, in place of how to turn these emails off. */
  footer?: string;
  /** The recipient, when they have no way to sign in: the button lets them in. */
  guest?: number | null;
}

/**
 * Email colours and fonts: the light theme of docs/design-tokens.json, written out because
 * email clients don't support CSS variables. Web fonts rarely load in email, so each stack
 * falls back to system fonts.
 */
const EMAIL = {
  plate: '#F7F3EC',
  surface: '#FFFDF9',
  sunken: '#EFE9DF',
  line: '#E2D9CB',
  ink: '#1F1B16',
  inkMuted: '#6B6157',
  filament: '#C4441A',
  onFilament: '#FFFFFF',
  display: `'Rubik',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`,
  sans: `'Rubik',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`,
  mono: `'JetBrains Mono','SF Mono',Menlo,Consolas,monospace`,
};

function render(m: Mail, s: Settings): { html: string; text: string } {
  const c = EMAIL;
  const base = s.publicUrl.replace(/\/+$/, '');
  const url = m.button && base ? `${base}${m.button.path}` : null;
  // The app icon needs an address the recipient can reach; PNG because many mail apps don't show SVG.
  const icon = base ? `<img src="${esc(`${base}/brand/icon-192.png`)}" width="28" height="28" alt="" style="vertical-align:middle;border:0;border-radius:7px;margin-right:8px">` : '';
  const facts = (m.facts ?? [])
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;border-top:1px solid ${c.line};color:${c.inkMuted}">${esc(k)}</td><td style="padding:8px 0 8px 12px;border-top:1px solid ${c.line};text-align:right;font-family:${c.mono};font-weight:600">${esc(v)}</td></tr>`,
    )
    .join('');
  const html = `<!doctype html><html lang="${m.lang}"><body style="margin:0;background:${c.plate};font-family:${c.sans};font-size:15px;line-height:22px;color:${c.ink}">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
  <div style="margin-bottom:16px;font-family:${c.display};font-weight:800;font-size:19px;line-height:28px;color:${c.ink}">${icon}${esc(s.shopName)}</div>
  <div style="background:${c.surface};border:1px solid ${c.line};border-radius:16px;padding:24px">
    <h1 style="font-family:${c.display};font-size:26px;line-height:32px;font-weight:700;letter-spacing:-0.01em;margin:0 0 12px">${esc(m.heading)}</h1>
    ${m.lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('')}
    ${facts ? `<table style="width:100%;border-collapse:collapse;margin:8px 0 4px;font-size:14px">${facts}</table>` : ''}
    ${m.note ? `<div style="background:${c.sunken};border-radius:10px;padding:12px;margin-top:12px;font-size:14px;line-height:20px;white-space:pre-wrap">${esc(m.note)}</div>` : ''}
    ${url ? `<a href="${esc(url)}" style="display:inline-block;margin-top:16px;background:${c.filament};color:${c.onFilament};text-decoration:none;padding:10px 16px;border-radius:10px;font-size:14px;line-height:20px;font-weight:600">${esc(m.button!.label)}</a>` : ''}
  </div>
  <p style="font-size:13px;line-height:18px;color:${c.inkMuted};margin:16px 0 0">${esc(m.footer ?? howToStop(m.lang))}</p>
</div></body></html>`;
  const text = [
    m.heading,
    '',
    ...m.lines,
    ...(m.facts ?? []).map(([k, v]) => `${k}: ${v}`),
    ...(m.note ? ['', m.note] : []),
    ...(url ? ['', `${m.button!.label}: ${url}`] : []),
    ...(m.footer ? ['', m.footer] : []),
  ].join('\n');
  return { html, text };
}

function letGuestIn(m: Mail, userId: number): Mail {
  const warning = translate(m.lang, 'The button opens your requests without a password, so keep this email to yourself.');
  return {
    ...m,
    button: m.button && { ...m.button, path: guestPath(userId, m.button.path) },
    footer: `${m.footer ?? howToStop(m.lang)} ${warning}`,
  };
}

export async function sendMail(m: Mail): Promise<void> {
  const s = getSettings();
  const t = transportFor(s);
  if (!t) throw new Error('Email is not set up yet.');
  const { html, text } = render(m.guest && s.publicUrl ? letGuestIn(m, m.guest) : m, s);
  const from = s.smtpFrom || (s.smtpUser.includes('@') ? `${s.shopName} <${s.smtpUser}>` : s.smtpUser);
  try {
    await t.sendMail({ from, to: m.to, subject: m.subject, text, html });
    lastEmailError = null;
  } catch (err) {
    lastEmailError = `${new Date().toLocaleString()}: ${(err as Error).message}`;
    throw err;
  }
}

function fireAndForget(m: Mail) {
  if (!emailConfigured()) return;
  sendMail(m).catch((err) => console.warn(`[email] to ${m.to} failed: ${(err as Error).message}`));
}

// ---------- recipients ----------

interface Recipient {
  email: string;
  name: string;
  lang: Lang;
  guest: number | null;
}

const toRecipient = (r: { email: string; name: string; language: string }): Recipient => ({
  email: r.email,
  name: r.name,
  lang: isLang(r.language) ? r.language : 'en',
  guest: null,
});
const to = (r: Recipient) => ({ to: r.email, lang: r.lang, guest: r.guest });

function requester(job: Job): Recipient | null {
  const r = db.prepare('SELECT email, name, email_notify, language, password_hash, google_sub FROM users WHERE id = ?').get(job.userId) as
    | { email: string; name: string; email_notify: number; language: string }
    | undefined;
  return r && r.email_notify === 1 ? { ...toRecipient(r), guest: isGuest(r) ? job.userId : null } : null;
}

/** The Maker, unless they turned these emails off. */
function maker(id: number | null | undefined): Recipient | null {
  if (!id || !getMakerSettings(id).notifyOwner) return null;
  const r = db.prepare('SELECT email, name, language FROM users WHERE id = ? AND email_notify = 1').get(id) as
    | { email: string; name: string; language: string }
    | undefined;
  return r ? toRecipient(r) : null;
}

/** The request's Maker, except for what they did themselves as the person who sent it. */
const otherMaker = (job: Job) => (job.maker?.id === job.userId ? null : maker(job.maker?.id));

/** The language of a user (for emails sent outside a notification, e.g. the test email). */
export function languageOf(userId: number): Lang {
  const r = db.prepare('SELECT language FROM users WHERE id = ?').get(userId) as { language: string } | undefined;
  return isLang(r?.language) ? r.language : 'en';
}

// ---------- formatting ----------

/** Text helpers bound to one recipient's language. */
function forLang(lang: Lang) {
  const loc = localeOf(lang) ?? 'en-GB';
  return {
    tx: (text: string, vars?: Vars) => translate(lang, text, vars),
    /** A stored English note (e.g. "Stopped on the printer at 30%."); free text stays as written. */
    note: (text: string) => translateMessage(lang, text),
    /** ₺184.50 / ₺184,50 */
    money: (n: number) => new Intl.NumberFormat(loc, { style: 'currency', currency: CURRENCY, currencyDisplay: 'narrowSymbol' }).format(n),
    hm: (seconds: number) => formatDuration(lang, seconds),
    when: (iso: string | null | undefined) =>
      iso ? new Date(iso).toLocaleString(loc, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : translate(lang, 'soon'),
  };
}

const first = (name: string) => name.trim().split(/\s+/)[0];
/** The Maker's name as other people see it. */
const nameOf = (job: Job, lang: Lang) => job.maker?.name ?? translate(lang, 'The Maker');
const colours = (job: Job) => job.filaments.map((f) => `${f.colorName} ${f.material}`).join(', ');

// ---------- account ----------

/** How long a link for a new password works. */
export const RESET_MINUTES = 60;

/** Goes out whatever they chose about emails: they just asked for it. */
export function notifyPasswordReset(userId: number, token: string): void {
  const r = db.prepare('SELECT email, name, language FROM users WHERE id = ?').get(userId) as { email: string; name: string; language: string };
  const { lang } = toRecipient(r);
  const { tx } = forLang(lang);
  fireAndForget({
    to: r.email,
    lang,
    subject: tx('Choose a new password'),
    heading: tx('Choose a new password'),
    lines: [tx('Hi {name}, open this link to set a new password. It works once, for one hour.', { name: first(r.name) })],
    // After the #, so the secret never reaches a server log.
    button: { label: tx('Set a new password'), path: `/reset#${token}` },
    footer: tx('Someone asked for a new password for this email address. If it wasn’t you, you can ignore this email: your password stays as it is.'),
  });
}

/** The last email to someone who deleted their account, also so they hear of it if it wasn't them. `kept`: Makers still have prints of theirs. */
export function notifyAccountDeleted(r: { email: string; name: string; language: string }, kept: boolean): void {
  const { lang } = toRecipient(r);
  const { tx } = forLang(lang);
  fireAndForget({
    to: r.email,
    lang,
    subject: tx('Your account is deleted'),
    heading: tx('Your account is deleted'),
    lines: [
      tx('Hi {name}, your account, your files and your messages are gone.', { name: first(r.name) }),
      ...(kept ? [tx('Makers keep a record of what they printed for you, such as the title, colours and price. It doesn’t say who it was for.')] : []),
    ],
    footer: tx('This is the last email about this account.'),
  });
}

/** Asks someone without an account whether this email address is theirs. Throws when it couldn't be sent. */
export async function askToConfirm(p: PendingRequest): Promise<void> {
  const lang = isLang(p.language) ? p.language : 'en';
  const { tx, money } = forLang(lang);
  // Anyone can enter anyone's address, so nothing they typed themselves is in here.
  const v = { title: p.shown.title, maker: p.shown.maker, hours: CONFIRM_HOURS };
  await sendMail({
    to: p.email,
    lang,
    subject: tx('Confirm your print request: {title}', v),
    heading: tx('Confirm your request'),
    lines: [tx('Open this link to send “{title}” to {maker}. It works for {hours} hours.', v)],
    facts: [
      [tx('Copies'), String(p.shown.quantity)],
      [tx('Price'), money(p.shown.total)],
    ],
    button: { label: tx('Check and send'), path: holdRequest(p) },
    footer: tx('Someone entered this email address on {maker}’s page. If it wasn’t you, you can ignore this email: nothing is sent.', v),
  });
}

// ---------- events ----------

export function notifyRequested(job: Job): void {
  const m = otherMaker(job);
  if (!m) return;
  const { tx, money, hm } = forLang(m.lang);
  fireAndForget({
    to: m.email,
    lang: m.lang,
    subject: tx('New print request: {title} (from {name})', { title: job.title, name: job.userName }),
    heading: tx('{name} sent a print request', { name: job.userName }),
    lines: [tx('“{title}” is waiting in your queue.', { title: job.title })],
    facts: [
      [tx('Printer'), job.printerName ?? '—'],
      [tx('Copies'), String(job.quantity)],
      [tx('Time'), hm(job.estTimeS)],
      [tx('Filament'), `${Math.round(job.estGrams)} g · ${colours(job)}`],
      [tx('Price'), money(job.price)],
    ],
    note: job.notes || undefined,
    button: { label: tx('Open the queue'), path: '/queue' },
  });
}

/** The Maker will print it. */
export function notifyAccepted(job: Job): void {
  const r = job.maker?.id === job.userId ? null : requester(job);
  if (!r) return;
  const { tx, money, when } = forLang(r.lang);
  const v = { maker: nameOf(job, r.lang), title: job.title };
  fireAndForget({
    ...to(r),
    subject: tx('{maker} accepted your print: {title}', v),
    heading: tx('{maker} accepted your print', v),
    lines: [tx('“{title}” is in the queue. You’ll get an email when it starts.', v)],
    facts: [
      ...(job.schedule ? ([[tx('Starts around'), when(job.schedule.startAt)], [tx('Ready around'), when(job.schedule.endAt)]] as [string, string][]) : []),
      [tx('Price'), money(job.price)],
    ],
    button: { label: tx('See your prints'), path: `/prints#job-${job.id}` },
  });
}

/** An accepted request was cancelled: the Maker was counting on it. `closed`: because the person deleted their account. */
export function notifyCancelled(job: Job, closed = false): void {
  const m = otherMaker(job);
  if (!m) return;
  const { tx } = forLang(m.lang);
  const v = { name: job.userName, title: job.title };
  fireAndForget({
    to: m.email,
    lang: m.lang,
    subject: tx('{name} cancelled: {title}', v),
    heading: tx('{name} cancelled the request', v),
    lines: [closed ? tx('{name} deleted their account, so “{title}” left your queue. You don’t need to print it.', v) : tx('“{title}” left your queue, so you don’t need to print it.', v)],
    button: { label: tx('Open the queue'), path: '/queue' },
  });
}

/** The person changed a request that was waiting. `was` is how it looked before. */
export function notifyEdited(job: Job, was: Job): void {
  const m = otherMaker(job);
  if (!m) return;
  const { tx, money, hm } = forLang(m.lang);
  const v = { name: job.userName, title: job.title };
  fireAndForget({
    to: m.email,
    lang: m.lang,
    subject: tx('{name} changed their request: {title}', v),
    heading: tx('{name} changed their request', v),
    lines: [tx('“{title}” kept its place in your queue. Have a look and accept it again.', v)],
    facts: [
      [tx('Printer'), fromTo(was.printerName ?? '—', job.printerName ?? '—')],
      [tx('Copies'), fromTo(String(was.quantity), String(job.quantity))],
      [tx('Time'), fromTo(hm(was.estTimeS), hm(job.estTimeS))],
      [tx('Filament'), fromTo(`${Math.round(was.estGrams)} g · ${colours(was)}`, `${Math.round(job.estGrams)} g · ${colours(job)}`)],
      [tx('Price'), fromTo(money(was.price), money(job.price))],
    ],
    note: job.notes || undefined,
    button: { label: tx('Open the queue'), path: '/queue' },
  });
}

/** A message on a request, to the other side of it. False when they get no email about it. */
export function notifyMessage(job: Job, fromMaker: boolean, text: string): boolean {
  const r = fromMaker ? requester(job) : otherMaker(job);
  if (!r || !emailConfigured()) return false;
  const { tx } = forLang(r.lang);
  const v = { name: fromMaker ? nameOf(job, r.lang) : job.userName, title: job.title };
  fireAndForget({
    ...to(r),
    subject: tx('{name} wrote about “{title}”', v),
    heading: tx('{name} sent you a message', v),
    lines: [tx('About “{title}”:', v)],
    note: text,
    button: { label: tx('Answer'), path: `/${fromMaker ? 'prints' : 'queue'}?messages=${job.id}` },
    // People would answer the email itself, which goes nowhere.
    footer: tx('Answer on the site: replies to this email don’t reach {name}. You can turn these emails off on your account page.', v),
  });
  return true;
}

/** "19 h 14 min → 13 h 4 min", or just the value when it stays the same. */
const fromTo = (before: string, after: string) => (before === after ? after : `${before} → ${after}`);

/**
 * New details that need the person's answer. Returns false when they get no email (theirs are off,
 * or email isn't set up); `onFail` is called when the mail server refuses it later on.
 */
export function notifyChange(job: Job, onFail: () => void): boolean {
  const r = requester(job);
  const c = job.change;
  if (!r || !c || !emailConfigured()) return false;
  const { tx, money, hm, when } = forLang(r.lang);
  sendMail({
    ...to(r),
    subject: tx('New details for your print: {title}', { title: job.title }),
    heading: tx('Hi {name}, your print has new details', { name: first(r.name) }),
    lines: [
      tx('{maker} prepared “{title}” for printing and the details differ from what you agreed to.', { maker: nameOf(job, r.lang), title: job.title }),
      tx('It won’t be printed until you say whether to continue.'),
    ],
    facts: [
      [tx('Time'), fromTo(hm(job.estTimeS), hm(c.timeS))],
      [tx('Filament'), fromTo(`${Math.round(job.estGrams)} g`, `${Math.round(c.grams)} g`)],
      [tx('Price'), fromTo(money(job.price), money(c.price))],
      ...(job.schedule ? ([[tx('Ready around'), when(job.schedule.endAt)]] as [string, string][]) : []),
    ],
    note: c.note || undefined,
    button: { label: tx('Continue or cancel'), path: `/prints#job-${job.id}` },
  }).catch((err) => {
    console.warn(`[email] new details for job ${job.id} failed: ${(err as Error).message}`);
    onFail();
  });
  return true;
}

export function notifyChangeWithdrawn(job: Job): void {
  const r = requester(job);
  if (!r) return;
  const { tx, money, hm } = forLang(r.lang);
  fireAndForget({
    ...to(r),
    subject: tx('Your print goes on as agreed: {title}', { title: job.title }),
    heading: tx('Your print goes on as agreed'),
    lines: [tx('{maker} took back the new details for “{title}”. You don’t need to do anything.', { maker: nameOf(job, r.lang), title: job.title })],
    facts: [
      [tx('Time'), hm(job.estTimeS)],
      [tx('Filament'), `${Math.round(job.estGrams)} g`],
      [tx('Price'), money(job.price)],
    ],
    button: { label: tx('See your prints'), path: `/prints#job-${job.id}` },
  });
}

/** Tells the Maker what the person decided. */
export function notifyChangeAnswered(job: Job, accepted: boolean): void {
  const m = otherMaker(job);
  if (!m) return;
  const { tx, money, hm } = forLang(m.lang);
  const v = { name: job.userName, title: job.title };
  fireAndForget({
    to: m.email,
    lang: m.lang,
    subject: accepted ? tx('{name} accepted the new details: {title}', v) : tx('{name} cancelled after the new details: {title}', v),
    heading: accepted ? tx('{name} accepted the new details', v) : tx('{name} cancelled the request', v),
    lines: [accepted ? tx('“{title}” is ready to be printed.', v) : tx('{name} didn’t want “{title}” with the new details, so it left the queue.', v)],
    facts: accepted
      ? [
          [tx('Time'), hm(job.estTimeS)],
          [tx('Filament'), `${Math.round(job.estGrams)} g`],
          [tx('Price'), money(job.price)],
        ]
      : undefined,
    button: { label: tx('Open the queue'), path: '/queue' },
  });
}

export function notifyStarted(job: Job, readyAt: string | null): void {
  const r = requester(job);
  if (!r) return;
  const { tx, when } = forLang(r.lang);
  fireAndForget({
    ...to(r),
    subject: tx('Your print has started: {title}', { title: job.title }),
    heading: tx('Hi {name}, your print has started', { name: first(r.name) }),
    lines: [tx('“{title}” is now printing on {printer}.', { title: job.title, printer: job.printerName ?? tx('the printer') })],
    facts: [
      [tx('Ready around'), when(readyAt)],
      [tx('Colours'), colours(job)],
    ],
    button: { label: tx('Follow it live'), path: '/prints' },
  });
}

export function notifyCompleted(job: Job): void {
  const r = requester(job);
  if (!r) return;
  const { paymentInfo = '', contact = '' } = job.maker ?? {};
  const { tx, note, money } = forLang(r.lang);
  fireAndForget({
    ...to(r),
    subject: tx('Your print is ready: {title}', { title: job.title }),
    heading: tx('Your print is ready'),
    lines: [tx('“{title}” has finished printing.', { title: job.title }), ...(job.statusNote ? [note(job.statusNote)] : [])],
    facts: [[tx('Price'), money(job.price)]],
    note:
      [paymentInfo && tx('How to pay: {info}', { info: paymentInfo }), contact && tx('How to reach {name}: {info}', { name: nameOf(job, r.lang), info: contact })]
        .filter(Boolean)
        .join('\n') || undefined,
    button: { label: tx('See your prints'), path: '/prints' },
  });
}

export function notifyFailed(job: Job, byPrinter: boolean): void {
  const r = requester(job);
  if (r) {
    const { tx, note } = forLang(r.lang);
    fireAndForget({
      ...to(r),
      subject: tx("Your print didn't work out: {title}", { title: job.title }),
      heading: tx('Your print failed'),
      lines: [tx("Sorry, “{title}” didn't finish. {maker} can put it back in the queue.", { title: job.title, maker: nameOf(job, r.lang) })],
      note: job.statusNote ? note(job.statusNote) : undefined,
      button: { label: tx('See your prints'), path: '/prints' },
    });
  }
  if (byPrinter) notifyStopped(job, '“{title}” was marked as failed automatically. Requeue it from History if you want to retry.');
}

/** Tells the Maker that the printer stopped a request's print, and what that means. */
function notifyStopped(job: Job, line: string): void {
  const m = maker(job.maker?.id);
  if (!m) return;
  const { tx, note } = forLang(m.lang);
  fireAndForget({
    to: m.email,
    lang: m.lang,
    subject: tx('{printer} stopped: {title}', { printer: job.printerName ?? tx('Printer'), title: job.title }),
    heading: tx("The printer stopped {name}'s print", { name: job.userName }),
    lines: [tx(line, { title: job.title })],
    note: job.statusNote ? note(job.statusNote) : undefined,
    button: { label: tx('Open the queue'), path: '/queue' },
  });
}

/** Only the Maker hears about a stopped plate: the request goes on. */
export function notifyPlateStopped(job: Job): void {
  notifyStopped(job, 'One plate of “{title}” didn’t finish. The request stays open: print that plate again, or mark it as failed in the queue.');
}

export function notifyRejected(job: Job): void {
  const r = requester(job);
  if (!r) return;
  const { tx } = forLang(r.lang);
  fireAndForget({
    ...to(r),
    subject: tx('Print request declined: {title}', { title: job.title }),
    heading: tx('Your print request was declined'),
    lines: [tx("{maker} couldn't take on “{title}”.", { maker: nameOf(job, r.lang), title: job.title })],
    note: job.statusNote ? tx('Reason: {reason}', { reason: job.statusNote }) : undefined,
    button: { label: tx('See your prints'), path: '/prints' },
  });
}

export function notifyLowStock(spool: { makerId: number | null; colorName: string; material: string; after: number }): void {
  const m = maker(spool.makerId);
  if (!m) return;
  const { tx } = forLang(m.lang);
  const name = `${spool.colorName} ${spool.material}`;
  fireAndForget({
    to: m.email,
    lang: m.lang,
    subject: tx('Running low: {spool}', { spool: name }),
    heading: tx('A spool is running low'),
    lines: [tx('{spool} has about {grams} g left.', { spool: name, grams: Math.max(0, Math.round(spool.after)) })],
    button: { label: tx('Open filament'), path: '/filament' },
  });
}

/** The "Save & send me a test email" button in Settings. */
export function testMail(to: string, lang: Lang): Mail {
  const { tx } = forLang(lang);
  return {
    to,
    lang,
    subject: tx('Test email from your print desk'),
    heading: tx('Email is working'),
    lines: [tx('People will now get emails when their prints start and finish, and you will hear about new requests.')],
    button: { label: tx('Open the app'), path: '/' },
  };
}
