import { Router } from 'express';
import { db } from '../db.ts';
import { currentUser, endAllSessions, hashPassword, me, requireAdmin, requireUser, toUser } from '../auth.ts';
import { badRequest, bodyOf, bool, conflict, idParam, notFound, num, oneOf, optStr, str } from '../http.ts';
import { getSettings, publicSettings, saveSettings } from '../settings.ts';
import { languageOf, lastEmailError, sendMail, testMail } from '../notify.ts';
import { slicerStatus } from '../slicer/index.ts';
import type { OwnerSettings, Settings, UserSummary } from '../../shared/types.ts';

export const settingsRouter = Router();
export const usersRouter = Router();

function ownerSettings(): OwnerSettings {
  const s = getSettings();
  return { ...s, smtpPass: '', smtpPassSet: s.smtpPass !== '', googleClientSecret: '', googleClientSecretSet: s.googleClientSecret !== '', emailError: lastEmailError, slicer: slicerStatus() };
}

settingsRouter.get('/', requireUser, (_req, res) => {
  res.json(currentUser(res)?.role === 'admin' ? ownerSettings() : publicSettings());
});

settingsRouter.post('/test-email', requireAdmin, async (_req, res) => {
  const user = me(res);
  try {
    await sendMail(testMail(user.email, languageOf(user.id)));
    res.json({ ok: true, to: user.email });
  } catch (err) {
    res.json({ ok: false, error: (err as Error).message });
  }
});

settingsRouter.put('/', requireAdmin, (req, res) => {
  const b = bodyOf(req);
  const patch: Partial<Settings> = {};
  const n = (k: keyof Settings, label: string, max = 1_000_000) => {
    if (b[k] !== undefined) (patch as Record<string, unknown>)[k] = num(b[k], label, { min: 0, max });
  };
  if (b.shopName !== undefined) patch.shopName = str(b.shopName, 'Name', { max: 60 });
  if (b.announcement !== undefined) patch.announcement = optStr(b.announcement, 'Announcement', 1000);
  if (b.paymentInfo !== undefined) patch.paymentInfo = optStr(b.paymentInfo, 'Payment info', 1000);
  n('startupMinutes', 'Warm-up time', 120);
  n('changeoverMinutes', 'Changeover time', 24 * 60);
  n('electricityPrice', 'Electricity price');
  n('baseFee', 'Base fee');
  n('markupPct', 'Markup', 1000);
  n('minCharge', 'Minimum charge');
  n('roundTo', 'Round to');
  n('wastePct', 'Waste buffer', 200);
  if (b.publicUrl !== undefined) {
    const url = optStr(b.publicUrl, 'App address', 200).replace(/\/+$/, '');
    if (url && !/^https?:\/\/[^\s/]+/i.test(url)) throw badRequest('The app address should look like http://192.168.1.20:3000');
    patch.publicUrl = url;
  }
  if (b.smtpHost !== undefined) patch.smtpHost = optStr(b.smtpHost, 'SMTP server', 200);
  if (b.smtpPort !== undefined) patch.smtpPort = num(b.smtpPort, 'SMTP port', { min: 1, max: 65535, int: true });
  if (b.smtpUser !== undefined) patch.smtpUser = optStr(b.smtpUser, 'SMTP username', 200);
  if (typeof b.smtpPass === 'string' && b.smtpPass !== '') patch.smtpPass = b.smtpPass.slice(0, 500);
  if (b.smtpFrom !== undefined) patch.smtpFrom = optStr(b.smtpFrom, 'From address', 200);
  if (b.googleClientId !== undefined) {
    const id = optStr(b.googleClientId, 'Client ID', 200);
    if (id && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw badRequest('The client ID should end with .apps.googleusercontent.com');
    patch.googleClientId = id;
  }
  if (typeof b.googleClientSecret === 'string' && b.googleClientSecret.trim() !== '') patch.googleClientSecret = b.googleClientSecret.trim().slice(0, 500);
  if (b.slicerPath !== undefined) patch.slicerPath = optStr(b.slicerPath, 'Slicer path', 500);
  for (const k of ['smtpSecure', 'notifyOwner', 'autoTrack', 'slicerEnabled'] as const) {
    if (b[k] !== undefined) patch[k] = bool(b[k]);
  }
  saveSettings(patch);
  res.json(ownerSettings());
});

usersRouter.get('/', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.*,
         (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id) AS jobs,
         (SELECT COALESCE(SUM(price), 0) FROM jobs j WHERE j.user_id = u.id AND j.status = 'completed' AND j.paid = 0) AS unpaid
       FROM users u ORDER BY u.role, u.name`,
    )
    .all();
  const out: UserSummary[] = rows.map((r) => ({ ...toUser(r), jobs: Number(r.jobs), unpaid: Number(r.unpaid) }));
  res.json(out);
});

usersRouter.patch('/:id', requireAdmin, (req, res) => {
  const id = idParam(req);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) throw notFound('User not found.');
  const b = bodyOf(req);
  if (b.name !== undefined) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(str(b.name, 'Name', { max: 80 }), id);
  if (b.role !== undefined) {
    const role = oneOf(b.role, 'Role', ['admin', 'user'] as const);
    if (role === 'user' && target.role === 'admin') {
      const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number };
      if (admins.c <= 1) throw conflict('There must be at least one owner account.');
    }
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  }
  if (b.password !== undefined) {
    if (typeof b.password !== 'string' || b.password.length < 6) throw badRequest('Password must be at least 6 characters.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.password), id);
    if (id !== me(res).id) endAllSessions(id);
  }
  res.json(toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)!));
});

usersRouter.delete('/:id', requireAdmin, (req, res) => {
  const id = idParam(req);
  if (id === me(res).id) throw conflict("You can't delete your own account.");
  const active = db.prepare("SELECT COUNT(*) AS c FROM jobs WHERE user_id = ? AND status IN ('queued', 'printing')").get(id) as {
    c: number;
  };
  if (active.c > 0) throw conflict('This person still has prints in the queue. Cancel or finish them first.');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});
