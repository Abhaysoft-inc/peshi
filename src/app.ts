/** The local web app: a JSON API over the tracker, and the page in public/. */

import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { hearings, listStatus, refresh } from './cause-lists.ts';
import { caseKeys, nameKey, normaliseCnr } from './courts/case-number.ts';
import { COURTS, courtById } from './courts/courts.ts';
import { SOURCES } from './courts/sources.ts';
import { istToday } from './dates.ts';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';
import type { Orders } from './orders.ts';

const ROOT = path.join(import.meta.dirname, '..');
/** The least time between two readings asked for by hand. */
const REFRESH_GAP_MS = 2 * 60_000;

const field = (body: unknown, name: string, max: number): string => {
  const value = (body as Record<string, unknown> | undefined)?.[name];
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) throw new UserError('That is too long.');
  return text;
};

const idParam = (req: Request, name: string): number => {
  const id = Number(req.params[name]);
  if (!Number.isSafeInteger(id) || id < 0) throw new UserError('Not found.', 404);
  return id;
};

function cnrField(body: unknown): string | null {
  const text = field(body, 'cnr', 40);
  if (!text) return null;
  const cnr = normaliseCnr(text);
  if (!cnr) throw new UserError('A CNR has 16 letters and digits, such as DLHC010123452026.');
  return cnr;
}

const sendPdf = (res: Response, bytes: Uint8Array, name: string) => {
  res.set({ 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${name}"` }).send(Buffer.from(bytes));
};

export function createApp(db: Db, orders: Orders): Express {
  const app = express();
  app.disable('x-powered-by');

  // There is no sign-in, so only pages served from this computer may call
  // this: another website open in the browser is refused, whatever name it uses.
  app.use((req, _res, next) => {
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
    const origin = req.headers.origin;
    if (!local.test(req.headers.host ?? '') || (origin !== undefined && !local.test(origin.replace(/^http:\/\//, '')))) {
      throw new UserError('Open Peshi from this computer.', 403);
    }
    next();
  });
  app.use('/fonts', express.static(path.join(ROOT, 'node_modules', '@fontsource-variable'), { maxAge: '30d' }));
  app.use((_req, res, next) => {
    res.set({
      'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    });
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(ROOT, 'public')));

  app.get('/api/state', (_req, res) => {
    const matters = db.prepare('SELECT id, court, case_number AS caseNumber, cnr, title FROM matters ORDER BY id DESC').all();
    const saved = db
      .prepare('SELECT id, matter_id AS matterId, order_date AS date, order_no AS number, judge FROM orders ORDER BY order_date DESC, id DESC')
      .all();
    res.json({
      today: istToday(),
      courts: COURTS,
      matters: matters.map((m) => ({ ...m, orders: saved.filter((o) => o.matterId === m.id) })),
      names: db.prepare('SELECT name_key AS key, name FROM advocate_names ORDER BY name').all(),
      hearings: hearings(db),
      lists: listStatus(db),
    });
  });

  app.post('/api/matters', (req, res) => {
    const court = courtById(field(req.body, 'court', 40));
    if (!court) throw new UserError('Choose a court.');
    const caseNumber = field(req.body, 'caseNumber', 80);
    const [key, ...more] = caseKeys(caseNumber);
    if (!key || more.length > 0) throw new UserError('Write one case number with its type and year, such as W.P.(C) 1234/2026.');
    const cnr = cnrField(req.body);
    const title = field(req.body, 'title', 200) || null;
    if (db.prepare('SELECT 1 FROM matters WHERE court = ? AND case_key = ?').get(court.id, key)) {
      throw new UserError('You already follow this case.', 409);
    }
    db.prepare('INSERT INTO matters (court, case_number, case_key, cnr, title) VALUES (?, ?, ?, ?, ?)').run(court.id, caseNumber, key, cnr, title);
    res.status(201).end();
  });

  app.patch('/api/matters/:id', (req, res) => {
    const cnr = cnrField(req.body);
    const { changes } = db.prepare('UPDATE matters SET cnr = ? WHERE id = ?').run(cnr, idParam(req, 'id'));
    if (!changes) throw new UserError('That case is no longer here.', 404);
    res.status(204).end();
  });

  // Saved orders are the person's records, so a case that has some is kept.
  app.delete('/api/matters/:id', (req, res) => {
    const id = idParam(req, 'id');
    if (db.prepare('SELECT 1 FROM orders WHERE matter_id = ?').get(id)) {
      throw new UserError('This case has saved orders, so it cannot be removed.', 409);
    }
    db.prepare('DELETE FROM matters WHERE id = ?').run(id);
    res.status(204).end();
  });

  app.post('/api/names', (req, res) => {
    const name = field(req.body, 'name', 120);
    const key = nameKey(name);
    if (key.length < 3) throw new UserError('Write the full name as courts print it, or a Supreme Court code such as AOR 1234.');
    db.prepare('INSERT OR REPLACE INTO advocate_names (name_key, name) VALUES (?, ?)').run(key, name);
    res.status(201).end();
  });

  app.delete('/api/names/:key', (req, res) => {
    db.prepare('DELETE FROM advocate_names WHERE name_key = ?').run(String(req.params.key));
    res.status(204).end();
  });

  app.post('/api/lists/refresh', (_req, res) => {
    for (const court of Object.keys(SOURCES)) {
      const last = db.prepare('SELECT checked_at FROM readings WHERE court = ?').get(court);
      if (!last || Date.now() - Date.parse(String(last.checked_at)) >= REFRESH_GAP_MS) void refresh(db, court);
    }
    res.status(202).end();
  });

  app.post('/api/matters/:id/order-search', async (req, res) => {
    res.status(201).json(await orders.start(idParam(req, 'id')));
  });
  app.post('/api/order-searches/:search/captcha', async (req, res) => {
    res.json({ captcha: await orders.newCaptcha(req.params.search) });
  });
  app.post('/api/order-searches/:search', async (req, res) => {
    const captcha = field(req.body, 'captcha', 10);
    if (!captcha) throw new UserError('Type the characters in the picture.');
    res.json({ orders: await orders.submit(req.params.search, captcha) });
  });
  app.get('/api/order-searches/:search/:index/file', async (req, res) => {
    sendPdf(res, await orders.pdf(req.params.search, idParam(req, 'index')), 'order.pdf');
  });
  app.post('/api/order-searches/:search/:index/save', async (req, res) => {
    await orders.save(req.params.search, idParam(req, 'index'));
    res.status(201).end();
  });
  app.get('/api/orders/:id/file', async (req, res) => {
    const id = idParam(req, 'id');
    sendPdf(res, await orders.saved(id), `order-${id}.pdf`);
  });

  app.use('/api', () => {
    throw new UserError('Not found.', 404);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof UserError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error(err);
    // Errors from courtFetch say which court site failed, which the person needs to know.
    res.status(502).json({ error: err instanceof Error && /ecourts\.gov\.in|court portal/.test(err.message) ? err.message : 'Something went wrong. Try again.' });
  });
  return app;
}
