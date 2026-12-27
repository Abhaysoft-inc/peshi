import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { dueCourts, storeList } from '../src/cause-lists.ts';
import type { ParsedEntry } from '../src/courts/parsers.ts';
import { istToday, latestSlot } from '../src/dates.ts';
import { openDb } from '../src/db.ts';
import { Orders } from '../src/orders.ts';

const db = openDb(':memory:');
let dir: string;
let server: Server;
let base: string;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'peshi-'));
  server = createApp(db, new Orders(db, dir)).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true });
});

const realFetch = globalThis.fetch;
const send = (method: string, url: string, body?: unknown) =>
  realFetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const state = async () => (await (await send('GET', '/api/state')).json()) as any;

const entry = (itemNo: string, caseKeys: string[], advocateKeys: string[]): ParsedEntry => ({
  itemNo, courtRoom: '6', judges: '', stage: '', caseText: '', parties: '', remarks: '', page: 4, caseKeys, advocateKeys,
});

test('finds matters by case and by name, only in the right court', async () => {
  const date = istToday();
  const entries = [entry('1', ['WPC/1/2026'], ['ASHARAO']), entry('2', ['LPA/1/2026'], ['ASHARAO']), entry('3', ['WPC/11/2026'], ['MIRASEN'])];
  storeList(db, 'DELHI_HC', { url: 'https://x/d.pdf', title: 'D', date }, 'h', entries);
  storeList(db, 'SUPREME_COURT', { url: 'https://x/s.pdf', title: 'S', date }, 'h', [entry('9', ['WPC/1/2026'], [])]);

  assert.equal((await send('POST', '/api/matters', { court: 'DELHI_HC', caseNumber: 'WP(C) 1/2026', cnr: 'DLHC010000012026' })).status, 201);
  assert.equal((await send('POST', '/api/matters', { court: 'DELHI_HC', caseNumber: 'W.P.(C)-1/2026' })).status, 409);
  assert.equal((await send('POST', '/api/names', { name: 'Adv. Asha Rao' })).status, 201);

  const { hearings, matters } = await state();
  assert.deepEqual(hearings.map((h: any) => [h.itemNo, h.matterId, h.names]), [['1', matters[0].id, ['Adv. Asha Rao']], ['2', null, ['Adv. Asha Rao']]]);
  assert.equal(hearings[0].url, 'https://x/d.pdf#page=4');

  // Reading a changed file replaces what was read before.
  storeList(db, 'DELHI_HC', { url: 'https://x/d.pdf', title: 'D', date }, 'h2', [entries[2]!]);
  assert.deepEqual((await state()).hearings, []);
});

test('refuses unclear input and other websites', async () => {
  assert.equal((await send('POST', '/api/matters', { court: 'DELHI_HC', caseNumber: '12 of last year' })).status, 400);
  assert.equal((await send('POST', '/api/matters', { court: 'NOWHERE', caseNumber: 'LPA 1/2026' })).status, 400);
  assert.equal((await send('POST', '/api/matters', { court: 'DELHI_HC', caseNumber: 'LPA 5/2026', cnr: '12' })).status, 400);
  const status = (headers: Record<string, string>) =>
    new Promise((resolve) => http.get(`${base}/api/state`, { headers }, (res) => { res.resume(); resolve(res.statusCode); }));
  assert.equal(await status({ origin: 'https://evil.example' }), 403);
  assert.equal(await status({ host: 'evil.example' }), 403);
  assert.equal(await status({}), 200);
});

test('a court is read once per slot, and retried 15 minutes after a failure', () => {
  const now = new Date();
  const set = (slot: string, minutesAgo: number, error: string | null) =>
    db.prepare('INSERT OR REPLACE INTO readings (court, slot, checked_at, error) VALUES (?, ?, ?, ?)')
      .run('DELHI_HC', slot, new Date(now.getTime() - minutesAgo * 60_000).toISOString(), error);
  const due = () => dueCourts(db, now).includes('DELHI_HC');
  assert.equal(due(), true);
  set(latestSlot(now), 1, null);
  assert.equal(due(), false);
  set('older', 1, null);
  assert.equal(due(), true);
  set('older', 5, 'down');
  assert.equal(due(), false);
  set('older', 16, 'down');
  assert.equal(due(), true);
});

test('orders: shows the captcha, sends what was typed once, and saves the PDF', async (t: TestContext) => {
  const sent: { url: string; cookie: string | null; body: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    sent.push({ url, cookie: new Headers(init.headers).get('cookie'), body: String(init.body ?? '') });
    if (url.endsWith('main.php')) return new Response('', { headers: { 'set-cookie': 'SESSID=abc; path=/; HttpOnly' } });
    if (url.includes('securimage_show')) return new Response('png', { headers: { 'content-type': 'image/png' } });
    if (url.includes('index_qry')) {
      return new Response(String(init.body).includes('captcha=right')
        ? '<table><tr><th>Order Number</th><th>Order Date</th><th></th></tr><tr><td>1</td><td>05-08-2021</td><td><a href="cases/display_pdf.php?filename=x">Order</a></td></tr></table>'
        : 'Invalid Captcha');
    }
    if (url.includes('display_pdf')) return new Response('\uFEFF%PDF-1.4 order');
    throw new Error(`Unexpected request to ${url}`);
  });

  const { id } = (await state()).matters[0];
  const { searchId, captcha } = (await (await send('POST', `/api/matters/${id}/order-search`)).json()) as any;
  assert.match(captcha, /^data:image\/png;base64,/);

  assert.equal((await send('POST', `/api/order-searches/${searchId}`, { captcha: 'wrong' })).status, 422);
  assert.equal(sent.filter((s) => s.url.includes('index_qry')).length, 1);

  const found = (await (await send('POST', `/api/order-searches/${searchId}`, { captcha: 'right' })).json()) as any;
  assert.deepEqual(found.orders, [{ index: 0, date: '2021-08-05', number: '1', judge: '' }]);
  const search = sent.findLast((s) => s.url.includes('index_qry'))!;
  assert.equal(search.cookie, 'SESSID=abc');
  assert.match(search.body, /cino=DLHC010000012026/);

  assert.equal((await send('POST', `/api/order-searches/${searchId}/0/save`)).status, 201);
  assert.equal((await send('POST', `/api/order-searches/${searchId}/0/save`)).status, 201);
  const { orders } = (await state()).matters[0];
  assert.equal(orders.length, 1);
  assert.equal(await (await send('GET', `/api/orders/${orders[0].id}/file`)).text(), '%PDF-1.4 order');
  assert.equal((await send('DELETE', `/api/matters/${id}`)).status, 409);
});
