import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { CLIENT_DIST, HOST, IS_PROD, PORT, ROOT } from './config.ts';
import './db.ts';
import { loadUser, pruneSessions } from './auth.ts';
import { HttpError } from './http.ts';
import { authRouter } from './routes/auth.ts';
import { printersRouter } from './routes/printers.ts';
import { filamentsRouter } from './routes/filaments.ts';
import { cleanupOrphanUploads, uploadsRouter } from './routes/uploads.ts';
import { guestRouter } from './routes/guest.ts';
import { jobsRouter, quoteRouter } from './routes/jobs.ts';
import { makerRouter } from './routes/maker.ts';
import { makerworldRouter } from './routes/makerworld.ts';
import { pagesRouter } from './routes/pages.ts';
import { slicerRouter } from './routes/slicer.ts';
import { settingsRouter, usersRouter } from './routes/admin.ts';
import { stopAllLinks, syncLinks } from './bambu.ts';
import { startTracker } from './tracker.ts';
import { startRunTracker } from './runs.ts';
import { resetSliceQueue } from './slicer/index.ts';
import { withPageInfo } from './pages.ts';

const app = express();
app.disable('x-powered-by');
// A number has to be passed as one: Express takes the text '1' for an address, and then trusts no proxy at all.
const { TRUST_PROXY } = process.env;
if (TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY);

const api = express.Router();
api.use(express.json({ limit: '4mb' }));
api.use(loadUser);
api.use('/auth', authRouter);
api.use('/printers', printersRouter);
api.use('/filaments', filamentsRouter);
api.use('/uploads', uploadsRouter);
api.use('/quote', quoteRouter);
api.use('/maker', makerRouter);
api.use('/makerworld', makerworldRouter);
api.use('/pages', pagesRouter);
api.use('/guest', guestRouter);
api.use('/jobs', jobsRouter);
api.use('/slicer', slicerRouter);
api.use('/settings', settingsRouter);
api.use('/users', usersRouter);
api.use((_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});
api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ error: 'That request is too large.' });
    return;
  }
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON.' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});
app.use('/api', api);

const server = http.createServer(app);

if (IS_PROD) {
  if (!fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
    console.error('Client build not found. Run "npm run build" first.');
    process.exit(1);
  }
  app.use(express.static(CLIENT_DIST, { index: false, maxAge: '7d' }));
  app.get('/m/:address', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(withPageInfo(fs.readFileSync(path.join(CLIENT_DIST, 'index.html'), 'utf8'), req.params.address));
  });
  app.get('/{*path}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: path.join(ROOT, 'vite.config.ts'),
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

resetSliceQueue();
syncLinks();
startTracker();
startRunTracker();
cleanupOrphanUploads();
pruneSessions();
const shutdown = () => {
  stopAllLinks();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
setInterval(() => {
  cleanupOrphanUploads();
  pruneSessions();
}, 3600_000).unref();

server.listen(PORT, HOST, () => {
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i!.address}:${PORT}`);
  console.log(`\nTridi running (${IS_PROD ? 'production' : 'development'})`);
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const url of lan) console.log(`  Network: ${url}`);
  console.log('');
});
