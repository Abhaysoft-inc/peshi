/** The web app: pages, and a JSON API over Supabase and the courts. */

import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { waitUntil } from '@vercel/functions';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { calendarFeed, type CalendarEvent } from './calendar.ts';
import { roomName } from './alerts.ts';
import { isReading, refresh, runSchedule } from './cause-lists.ts';
import type { Config } from './config.ts';
import { caseKeys, nameKey, normaliseCnr } from './courts/case-number.ts';
import { asPrinted, COURTS, courtById, courtName, seatKey } from './courts/courts.ts';
import { SOURCES } from './courts/sources.ts';
import { addDays, istToday } from './dates.ts';
import { UserError } from './errors.ts';
import { Limiter } from './limiter.ts';
import { createMailer } from './mail.ts';
import { deleteFiles, OrderSearches, savedOrderLink } from './orders.ts';
import { anonymousClient, must, ok, userClient, type Db } from './supabase.ts';

const ROOT = path.join(import.meta.dirname, '..');
/** The least time between two readings asked for by hand. */
const REFRESH_GAP_MS = 10 * 60_000;
/** Of the five minutes Vercel gives a run; the rest is for the emails. */
const CRON_READING_MS = 240_000;
const MIN_PASSWORD = 10;
const HISTORY_ROWS = 200;

const field = (body: unknown, name: string, max: number): string => {
  const value = (body as Record<string, unknown> | undefined)?.[name];
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) throw new UserError('That is too long.');
  return text;
};

const has = (body: unknown, name: string): boolean => typeof body === 'object' && body !== null && name in body;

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

function uuidField(body: unknown, name: string): string {
  const text = field(body, name, 36);
  if (!/^[0-9a-f-]{36}$/.test(text)) throw new UserError('Not found.', 404);
  return text;
}

function dateField(body: unknown, name: string): string | null {
  const text = field(body, name, 10);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) throw new UserError('That is not a date.');
  return text;
}

function emailField(body: unknown): string {
  const email = field(body, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('Write your email address.');
  return email;
}

/** Passwords are used exactly as typed. */
function passwordField(body: unknown, name = 'password'): string {
  const value = (body as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' ? value.slice(0, 200) : '';
}

function newPassword(body: unknown): string {
  const password = passwordField(body);
  if (password.length < MIN_PASSWORD) throw new UserError(`Use at least ${MIN_PASSWORD} characters for the password.`);
  if (Buffer.byteLength(password) > 72) throw new UserError('That password is too long. Use at most 72 characters.');
  return password;
}

/** Supabase's sign-in errors, in words that help. */
function authError(error: { code?: string; status?: number; message: string }): Error {
  switch (error.code) {
    case 'invalid_credentials':
      return new UserError('The email or password is not right.', 401);
    case 'email_not_confirmed':
      return new UserError('Confirm your email first. Open the link we sent you.', 403);
    case 'weak_password':
      return new UserError('That password is too easy to guess. Choose another.');
    case 'otp_expired':
    case 'flow_state_expired':
    case 'flow_state_not_found':
      return new UserError('This link has expired or was already used. Ask for a new one.', 410);
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return new UserError('Too many emails or tries just now. Wait an hour and try again.', 429);
    case 'email_address_invalid':
    case 'email_address_not_authorized':
      return new UserError('We could not send an email to that address.');
    default:
      return new Error(`Supabase sign-in: ${error.code ?? ''} ${error.message}`, { cause: error });
  }
}

/** In pieces: Vercel refuses a whole answer over 4.5 MB, and scanned orders can be larger. */
async function sendPdf(res: Response, bytes: Uint8Array): Promise<void> {
  res.set({ 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="order.pdf"' });
  await pipeline(Readable.from(pieces(bytes)), res);
}
function* pieces(bytes: Uint8Array, size = 256 * 1024): Generator<Buffer> {
  for (let i = 0; i < bytes.length; i += size) yield Buffer.from(bytes.subarray(i, i + size));
}

const sameText = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

interface Signed {
  id: string;
  email: string;
  db: Db;
}

export function createApp(config: Config, admin: Db, searches = new OrderSearches(admin)): Express {
  const app = express();
  app.disable('x-powered-by');
  // Online, one proxy in front handles HTTPS and says who is calling.
  if (config.baseUrl.startsWith('https:')) app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => {
    res.send('ok');
  });

  // Vercel's schedule calls this, at an address of its own: see vercel.json.
  app.get('/api/cron', async (req, res) => {
    if (!config.cronSecret || !sameText(req.headers.authorization ?? '', `Bearer ${config.cronSecret}`)) throw new UserError('Not found.', 404);
    // Each court is read in a run of its own, so one large list cannot use up the time or memory of the rest.
    const read = async (court: string) => {
      const answer = await fetch(`${config.baseUrl}/api/cron/${court}`, { headers: { authorization: `Bearer ${config.cronSecret}` } })
        .catch((err: unknown) => err as Error);
      if (answer instanceof Error || !answer.ok) console.error(`${court}: its run failed`, answer);
    };
    const failed = await runSchedule(admin, createMailer(config), config.baseUrl, read, CRON_READING_MS);
    res.status(failed > 0 ? 500 : 200).json({ emailsFailed: failed });
  });

  app.get('/api/cron/:court', async (req, res) => {
    const { court } = req.params;
    if (!config.cronSecret || !sameText(req.headers.authorization ?? '', `Bearer ${config.cronSecret}`) || !SOURCES[court]) throw new UserError('Not found.', 404);
    await refresh(admin, court);
    res.json({ done: true });
  });

  // Requests that change something must come from Peshi's own pages.
  app.use((req, _res, next) => {
    const origin = req.headers.origin;
    if (req.headers.host !== new URL(config.baseUrl).host || (origin !== undefined && origin !== config.baseUrl)) {
      throw new UserError(`Open Peshi at ${config.baseUrl}`, 403);
    }
    next();
  });
  app.use('/fonts', express.static(path.join(ROOT, 'node_modules', '@fontsource-variable'), { maxAge: '30d' }));
  app.use((_req, res, next) => {
    res.set({
      'content-security-policy':
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      ...(config.baseUrl.startsWith('https:') ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  /** Who is signed in, checked against Supabase's signature, or null. */
  async function whoIs(req: Request, res: Response): Promise<Signed | null> {
    if (!req.headers.cookie) return null;
    const db = userClient(config, req, res);
    const { data } = await db.auth.getClaims();
    return data ? { id: data.claims.sub, email: String(data.claims.email ?? ''), db } : null;
  }
  async function signedIn(req: Request, res: Response): Promise<Signed> {
    const who = await whoIs(req, res);
    if (!who) throw new UserError('Sign in to continue.', 401);
    return who;
  }

  // --- Pages ---------------------------------------------------------------

  const page = (file: string) => (_req: Request, res: Response) => {
    res.sendFile(path.join(ROOT, 'public', file));
  };
  app.get('/', async (req, res) => {
    if (await whoIs(req, res)) res.redirect('/app');
    else page('landing.html')(req, res);
  });
  app.get('/app', async (req, res) => {
    if (await whoIs(req, res)) page('app.html')(req, res);
    else res.redirect('/signin');
  });
  for (const name of ['/signin', '/signup', '/forgot', '/confirm', '/reset']) app.get(name, page('account.html'));
  app.get('/privacy', page('privacy.html'));
  app.use(express.static(path.join(ROOT, 'public'), { index: false }));

  // --- Accounts ------------------------------------------------------------

  const signInTries = new Limiter(admin, 'signin', 10, 15);
  const addressTries = new Limiter(admin, 'address', 60, 15);
  const emailsAsked = new Limiter(admin, 'email', 3, 60);
  const portalVisits = new Limiter(admin, 'portal', 40, 60);
  const additions = new Limiter(admin, 'add', 300, 60);

  app.get('/api/auth/options', (_req, res) => {
    res.json({ needsCode: config.signupCode !== null });
  });

  app.post('/api/auth/signup', async (req, res) => {
    const name = field(req.body, 'name', 120);
    const email = emailField(req.body);
    const password = newPassword(req.body);
    if (!name) throw new UserError('Write your name.');
    await addressTries.use(`${req.ip}`);
    if (config.signupCode !== null && field(req.body, 'code', 100) !== config.signupCode) {
      throw new UserError('That invite code is not right.', 403);
    }
    await emailsAsked.use(`signup ${email}`);
    // Supabase answers the same for an address that already has an account.
    const { error } = await userClient(config, req, res).auth.signUp({
      email, password, options: { data: { name }, emailRedirectTo: `${config.baseUrl}/confirm` },
    });
    if (error) throw authError(error);
    res.status(201).end();
  });

  app.post('/api/auth/signin', async (req, res) => {
    const email = emailField(req.body);
    await addressTries.use(`${req.ip}`);
    await signInTries.use(`${req.ip} ${email}`);
    const { error } = await userClient(config, req, res).auth.signInWithPassword({ email, password: passwordField(req.body) });
    if (error) throw authError(error);
    res.status(204).end();
  });

  app.post('/api/auth/signout', async (req, res) => {
    await userClient(config, req, res).auth.signOut({ scope: 'local' });
    res.status(204).end();
  });

  app.post('/api/auth/forgot', async (req, res) => {
    const email = emailField(req.body);
    await addressTries.use(`${req.ip}`);
    await emailsAsked.use(`forgot ${email}`);
    const { error } = await userClient(config, req, res).auth.resetPasswordForEmail(email, { redirectTo: `${config.baseUrl}/reset` });
    if (error) throw authError(error);
    res.status(204).end();
  });

  /** Signs in from an emailed link: Peshi's own emails carry a token, Supabase's standard ones a code. */
  async function openLink(req: Request, res: Response, type: 'email' | 'recovery'): Promise<Db> {
    await addressTries.use(`${req.ip}`);
    const db = userClient(config, req, res);
    const token = field(req.body, 'token_hash', 500);
    const { error } = token
      ? await db.auth.verifyOtp({ type, token_hash: token })
      : await db.auth.exchangeCodeForSession(field(req.body, 'code', 500));
    if (error) {
      // A code only works in the browser that asked for it.
      if (!token && error.code !== 'flow_state_expired') throw new UserError('Open the link in the browser you started in, or ask for a new one.', 410);
      throw authError(error);
    }
    return db;
  }
  app.post('/api/auth/confirm', async (req, res) => {
    await openLink(req, res, 'email');
    res.status(204).end();
  });
  app.post('/api/auth/reset', async (req, res) => {
    const password = newPassword(req.body);
    const db = await openLink(req, res, 'recovery');
    const { error } = await db.auth.updateUser({ password });
    // The link works once, so choosing the old password again is let through.
    if (error && error.code !== 'same_password') throw authError(error);
    await db.auth.signOut({ scope: 'others' });
    res.status(204).end();
  });

  app.patch('/api/account', async (req, res) => {
    const { id, db } = await signedIn(req, res);
    const change: { name?: string; email_alerts?: boolean; calendar_token?: string } = {};
    if (has(req.body, 'name')) change.name = field(req.body, 'name', 120);
    if (has(req.body, 'emailAlerts')) change.email_alerts = req.body.emailAlerts === true;
    if (req.body?.newCalendarLink === true) change.calendar_token = crypto.randomUUID();
    ok(await db.from('profiles').update(change).eq('id', id));
    res.status(204).end();
  });

  /** Checks the current password without touching this session. */
  async function checkPassword(req: Request, who: Signed, name: string): Promise<void> {
    await signInTries.use(`${req.ip} ${who.email}`);
    const client = anonymousClient(config);
    const { error } = await client.auth.signInWithPassword({ email: who.email, password: passwordField(req.body, name) });
    if (error?.code === 'invalid_credentials') throw new UserError('Your current password is not right.', 403);
    if (error) throw authError(error);
    await client.auth.signOut({ scope: 'local' });
  }

  app.post('/api/account/password', async (req, res) => {
    const who = await signedIn(req, res);
    const password = newPassword(req.body);
    await checkPassword(req, who, 'current');
    const { error } = await who.db.auth.updateUser({ password });
    if (error?.code === 'same_password') throw new UserError('That is already your password.');
    if (error) throw authError(error);
    await who.db.auth.signOut({ scope: 'others' });
    res.status(204).end();
  });

  app.delete('/api/account', async (req, res) => {
    const who = await signedIn(req, res);
    await checkPassword(req, who, 'password');
    await deleteFiles(who.db, who.id);
    ok(await admin.auth.admin.deleteUser(who.id)); // Everything else goes with it.
    await who.db.auth.signOut({ scope: 'local' }).catch(() => undefined);
    res.status(204).end();
  });

  // --- Cases, names and listings -------------------------------------------

  app.get('/api/state', async (req, res) => {
    const { email, db } = await signedIn(req, res);
    const today = istToday();
    const [profile, matters, names, hearings, lists, readings] = await Promise.all([
      db.from('profiles').select('*').single(),
      db.from('matters').select('*, orders(count)').order('id', { ascending: false }),
      db.from('advocate_names').select('name_key, name').order('name'),
      db.rpc('my_hearings', { p_from: today }),
      db.from('cause_lists').select('court, title, list_date, url, entry_count').gte('list_date', today).order('list_date').order('id'),
      db.from('readings').select('court, checked_at, error, started_at'),
    ]);
    const me = must(profile);
    const read = new Map(must(readings).map((r) => [r.court, r]));
    const current = must(lists);
    res.json({
      today,
      user: { name: me.name, email, emailAlerts: me.email_alerts, calendarUrl: `${config.baseUrl}/calendar/${me.calendar_token}.ics` },
      alertsWork: config.smtpUrl !== null,
      courts: COURTS,
      matters: must(matters).map((m) => ({
        id: m.id, court: m.court, caseNumber: m.case_number, cnr: m.cnr, title: m.title, nextDate: m.next_date, archived: m.archived_at !== null,
      })),
      names: must(names).map((n) => ({ key: n.name_key, name: n.name })),
      hearings: must(hearings).map((h) => ({ ...h, courtName: courtName(h.court) })),
      lists: Object.entries(SOURCES).map(([court, source]) => ({
        court,
        name: courtName(court),
        page: source.page,
        reading: isReading(read.get(court)?.started_at),
        checkedAt: read.get(court)?.checked_at ?? null,
        error: read.get(court)?.error ?? null,
        lists: current.filter((l) => l.court === court),
      })),
    });
  });

  /** Puts what is already listed for a new case or name in its history. */
  const recordListings = async (db: Db) => ok(await db.rpc('save_my_listings', { p_from: istToday() }));

  app.post('/api/matters', async (req, res) => {
    const { id: userId, db } = await signedIn(req, res);
    await additions.use(userId);
    const court = courtById(field(req.body, 'court', 40));
    if (!court) throw new UserError('Choose a court.');
    const caseNumber = asPrinted(court, field(req.body, 'caseNumber', 80));
    const [key, ...more] = caseKeys(caseNumber);
    if (!key || more.length > 0) throw new UserError('Write one case number with its type and year, such as W.P.(C) 1234/2026.');
    const seat = field(req.body, 'seat', 40);
    if (court.seats.length > 0 && !court.seats.includes(seat)) throw new UserError('Choose where the case is heard. Each seat of this court has its own case numbers.');
    const { data, error } = await db.from('matters')
      .insert({ court: court.id, case_number: court.seats.length > 0 ? `${caseNumber}, ${seat}`.slice(0, 80) : caseNumber, case_key: court.seats.length > 0 ? seatKey(seat, key) : key, cnr: cnrField(req.body), title: field(req.body, 'title', 200) })
      .select('id').single();
    if (error?.code === '23505') throw new UserError('You already follow this case. Look in Cases, or in its archive.', 409);
    if (error) throw new Error(`Supabase: ${error.message}`, { cause: error });
    await recordListings(db);
    if (has(req.body, 'searchId')) await searches.attach(uuidField(req.body, 'searchId'), userId, data.id);
    res.status(201).json({ id: data.id });
  });

  /** A case of theirs; the database hides everyone else's. */
  async function findMatter(db: Db, id: number) {
    const matter = (await db.from('matters').select('*').eq('id', id).maybeSingle()).data;
    if (!matter) throw new UserError('That case is no longer here.', 404);
    return matter;
  }

  app.get('/api/matters/:id', async (req, res) => {
    const { db } = await signedIn(req, res);
    const m = await findMatter(db, idParam(req, 'id'));
    const [orders, history] = await Promise.all([
      db.from('orders').select('id, order_date, order_no, judge').eq('matter_id', m.id).order('order_date', { ascending: false }).order('id', { ascending: false }),
      db.from('listings').select('*').eq('matter_id', m.id).order('list_date', { ascending: false }).order('id', { ascending: false }).limit(HISTORY_ROWS),
    ]);
    res.json({
      id: m.id, court: m.court, caseNumber: m.case_number, cnr: m.cnr, title: m.title, notes: m.notes, nextDate: m.next_date,
      archived: m.archived_at !== null,
      orders: must(orders).map((o) => ({ id: o.id, date: o.order_date, number: o.order_no, judge: o.judge })),
      history: must(history),
    });
  });

  app.patch('/api/matters/:id', async (req, res) => {
    const { db } = await signedIn(req, res);
    const m = await findMatter(db, idParam(req, 'id'));
    const change: { cnr?: string | null; title?: string; notes?: string; next_date?: string | null; archived_at?: string | null } = {};
    if (has(req.body, 'cnr')) change.cnr = cnrField(req.body);
    if (has(req.body, 'title')) change.title = field(req.body, 'title', 200);
    if (has(req.body, 'notes')) change.notes = field(req.body, 'notes', 10_000);
    if (has(req.body, 'nextDate')) change.next_date = dateField(req.body, 'nextDate');
    if (has(req.body, 'archived')) change.archived_at = req.body.archived === true ? new Date().toISOString() : null;
    if (Object.keys(change).length > 0) ok(await db.from('matters').update(change).eq('id', m.id));
    if (change.archived_at === null) await recordListings(db);
    res.status(204).end();
  });

  app.delete('/api/matters/:id', async (req, res) => {
    const { id: userId, db } = await signedIn(req, res);
    const m = await findMatter(db, idParam(req, 'id'));
    await deleteFiles(db, userId, m.id);
    ok(await db.from('matters').delete().eq('id', m.id));
    res.status(204).end();
  });

  app.post('/api/names', async (req, res) => {
    const { id: userId, db } = await signedIn(req, res);
    await additions.use(userId);
    const name = field(req.body, 'name', 120);
    const key = nameKey(name);
    if (key.length < 3) throw new UserError('Write the full name as courts print it, or a Supreme Court code such as AOR 1234.');
    ok(await db.from('advocate_names').upsert({ name_key: key, name }, { onConflict: 'user_id,name_key', ignoreDuplicates: true }));
    await recordListings(db);
    res.status(201).end();
  });

  app.delete('/api/names/:key', async (req, res) => {
    const { db } = await signedIn(req, res);
    ok(await db.from('advocate_names').delete().eq('name_key', String(req.params.key)));
    res.status(204).end();
  });

  app.post('/api/lists/refresh', async (req, res) => {
    const { db } = await signedIn(req, res);
    const court = field(req.body, 'court', 40);
    if (!SOURCES[court]) throw new UserError('Peshi does not read this court’s lists.');
    const [last] = must(await db.from('readings').select('checked_at').eq('court', court));
    const due = Date.now() - (Date.parse(last?.checked_at ?? '') || 0) >= REFRESH_GAP_MS;
    if (due) waitUntil(refresh(admin, court)); // Vercel would otherwise stop at the answer.
    res.status(202).json({ started: due });
  });

  // --- Orders --------------------------------------------------------------

  app.post('/api/matters/:id/order-search', async (req, res) => {
    const { id: userId, db } = await signedIn(req, res);
    const matter = await findMatter(db, idParam(req, 'id'));
    await portalVisits.use(userId);
    res.status(201).json(await searches.start(userId, matter));
  });
  /** Finds a case by its CNR alone, to add it. */
  app.post('/api/cnr-search', async (req, res) => {
    const { id: userId } = await signedIn(req, res);
    const cnr = cnrField(req.body);
    if (!cnr) throw new UserError('Write the CNR.');
    if (cnr.startsWith('SCIN')) throw new UserError('Supreme Court cases are not on the site Peshi asks. Add this one by its case number.');
    await portalVisits.use(userId);
    res.status(201).json(await searches.start(userId, { id: null, cnr }));
  });
  app.post('/api/order-searches/:search/captcha', async (req, res) => {
    const { id: userId } = await signedIn(req, res);
    await portalVisits.use(userId);
    res.json({ captcha: await searches.newCaptcha(req.params.search, userId) });
  });
  app.post('/api/order-searches/:search', async (req, res) => {
    const { id: userId } = await signedIn(req, res);
    const captcha = field(req.body, 'captcha', 10);
    if (!captcha) throw new UserError('Type the characters in the picture.');
    res.json(await searches.submit(req.params.search, userId, captcha));
  });
  app.get('/api/order-searches/:search/:index/file', async (req, res) => {
    const { id: userId } = await signedIn(req, res);
    await sendPdf(res, await searches.pdf(req.params.search, userId, idParam(req, 'index')));
  });
  app.post('/api/order-searches/:search/:index/save', async (req, res) => {
    const { id: userId, db } = await signedIn(req, res);
    await searches.save(req.params.search, userId, idParam(req, 'index'), db);
    res.status(201).end();
  });
  app.get('/api/orders/:id/file', async (req, res) => {
    const { db } = await signedIn(req, res);
    res.redirect(await savedOrderLink(db, idParam(req, 'id')));
  });

  // --- Calendar ------------------------------------------------------------

  // Calendar apps cannot sign in, so the address itself is the secret.
  app.get('/calendar/:file', async (req, res) => {
    const token = /^([0-9a-f-]{36})\.ics$/.exec(req.params.file)?.[1];
    const { data: person } = token ? await admin.from('profiles').select('id').eq('calendar_token', token).maybeSingle() : { data: null };
    if (!person) throw new UserError('This calendar link no longer works.', 404);
    const from = addDays(istToday(), -30);
    const [listings, matters] = await Promise.all([
      admin.from('listings').select('*').eq('user_id', person.id).gte('list_date', from).order('id'),
      admin.from('matters').select('id, case_number, title, court, next_date').eq('user_id', person.id).is('archived_at', null).gte('next_date', from),
    ]);
    // A tentative listing gives way to the later one that names a courtroom.
    const events = new Map<string, CalendarEvent>();
    const listedOn = new Set<string>();
    for (const l of must(listings).sort((a, b) => Number(a.court_room !== '') - Number(b.court_room !== ''))) {
      listedOn.add(`${l.matter_id} ${l.list_date}`);
      const where = [roomName(l.court_room), `Item ${l.item_no}`].filter(Boolean).join(', ');
      events.set(`${l.court} ${l.list_date} ${l.case_text}`, {
        uid: `listing-${l.id}`, date: l.list_date, url: l.url, title: `${where}: ${l.parties}`,
        detail: [courtName(l.court), l.case_text, l.judges, l.stage, l.list_title].filter(Boolean).join('\n'),
      });
    }
    for (const m of must(matters)) {
      if (listedOn.has(`${m.id} ${m.next_date}`)) continue;
      events.set(`next ${m.id}`, {
        uid: `next-${m.id}`, date: m.next_date!, title: `Next date: ${m.title || m.case_number}`, detail: `${m.case_number}\n${courtName(m.court)}`,
      });
    }
    res.type('text/calendar').send(calendarFeed([...events.values()]));
  });

  // --- Errors --------------------------------------------------------------

  app.use(() => {
    throw new UserError('This page does not exist.', 404);
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const known = err instanceof UserError;
    const badBody = (err as { type?: string } | null)?.type?.startsWith('entity.') ?? false;
    if (!known && !badBody) console.error(`${req.method} ${req.path}`, err);
    // Errors from courtFetch say which court site failed, which the person needs to know.
    const message = known ? err.message
      : err instanceof Error && /ecourts\.gov\.in|court portal/.test(err.message) ? err.message
        : 'Something went wrong. Try again.';
    res.status(known ? err.status : badBody ? 400 : 502);
    if (req.path.startsWith('/api/')) res.json({ error: message });
    else res.type('text/plain').send(message);
  });
  return app;
}
