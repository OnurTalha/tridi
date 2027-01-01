import type { Request } from 'express';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const notFound = (message = 'Not found.') => new HttpError(404, message);
export const forbidden = (message = 'You do not have access to this.') => new HttpError(403, message);
export const conflict = (message: string) => new HttpError(409, message);

export type Body = Record<string, unknown>;

export function bodyOf(req: Request): Body {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {};
}

export function str(v: unknown, field: string, opts: { max?: number; min?: number } = {}): string {
  if (typeof v !== 'string') throw badRequest(`${field} is required.`);
  const s = v.trim();
  if (s.length < (opts.min ?? 1)) throw badRequest(`${field} is required.`);
  if (s.length > (opts.max ?? 500)) throw badRequest(`${field} is too long.`);
  return s;
}

/** One plain address. "Name <address>" and lists are refused, which a mail program would read as other addresses. */
export function emailOf(v: unknown): string {
  const email = str(v, 'Email', { max: 200 }).toLowerCase();
  if (!/^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+$/.test(email)) throw badRequest('That email address does not look right.');
  return email;
}

export function optStr(v: unknown, field: string, max = 2000): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw badRequest(`${field} must be text.`);
  const s = v.trim();
  if (s.length > max) throw badRequest(`${field} is too long.`);
  return s;
}

export function num(v: unknown, field: string, opts: { min?: number; max?: number; int?: boolean } = {}): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw badRequest(`${field} must be a number.`);
  if (opts.int && !Number.isInteger(n)) throw badRequest(`${field} must be a whole number.`);
  if (opts.min !== undefined && n < opts.min) throw badRequest(`${field} must be at least ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw badRequest(`${field} must be at most ${opts.max}.`);
  return n;
}

export function bool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

export function oneOf<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T;
  throw badRequest(`${field} must be one of: ${values.join(', ')}.`);
}

export function isoOrNull(v: unknown, field: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw badRequest(`${field} must be a date.`);
  return new Date(v).toISOString();
}

export function idParam(req: Request, name = 'id'): number {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id) || id <= 0) throw notFound();
  return id;
}

/** Build "col = ?, col2 = ?" from a patch object, skipping undefined values. */
export function setClause(patch: Record<string, string | number | null | undefined>) {
  const cols: string[] = [];
  const values: (string | number | null)[] = [];
  for (const [col, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    cols.push(`${col} = ?`);
    values.push(value);
  }
  return { sql: cols.join(', '), values };
}
