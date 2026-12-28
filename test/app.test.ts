import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { alertMail, sendAlerts, type AlertListing } from '../src/alerts.ts';
import { calendarFeed } from '../src/calendar.ts';
import { loadConfig } from '../src/config.ts';
import { OrderSearches } from '../src/orders.ts';
import type { Db } from '../src/supabase.ts';

/** Stands in for the order_searches table: one row per person. */
function searchTable(): Db {
  const rows: any[] = [];
  return {
    from: () => ({
      select: () => ({ eq: async (k: string, v: unknown) => ({ data: structuredClone(rows.filter((r) => r[k] === v)), error: null }) }),
      upsert: async (row: any) => {
        rows.splice(0, rows.length, ...rows.filter((r) => r.user_id !== row.user_id), structuredClone(row));
        return { error: null };
      },
      update: (change: object) => ({
        eq: async (k: string, v: unknown) => {
          for (const r of rows) if (r[k] === v) Object.assign(r, structuredClone(change));
          return { error: null };
        },
      }),
    }),
  } as unknown as Db;
}

test('orders: shows the captcha, sends what was typed once, only for who asked', async (t: TestContext) => {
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
  const count = (part: string) => sent.filter((s) => s.url.includes(part)).length;

  const table = searchTable();
  const searches = new OrderSearches(table);
  await assert.rejects(searches.start('asha', { id: 1, cnr: null }), /Add the CNR/);
  const { searchId, captcha } = await searches.start('asha', { id: 1, cnr: 'DLHC010000012026' });
  assert.match(captcha, /^data:image\/png;base64,/);
  await assert.rejects(searches.submit(searchId, 'mira', 'right'), /expired/);

  await assert.rejects(searches.submit(searchId, 'asha', 'wrong'), /did not accept/);
  assert.equal(count('index_qry'), 1);
  // The next request may reach another copy of the app.
  assert.deepEqual(await new OrderSearches(table).submit(searchId, 'asha', 'right').then((r) => r.orders), [{ index: 0, date: '2021-08-05', number: '1', judge: '' }]);
  const search = sent.findLast((s) => s.url.includes('index_qry'))!;
  assert.equal(search.cookie, 'SESSID=abc');
  assert.match(search.body, /cino=DLHC010000012026/);

  await searches.pdf(searchId, 'asha', 0);
  assert.equal(Buffer.from(await searches.pdf(searchId, 'asha', 0)).toString(), '%PDF-1.4 order');
  assert.equal(count('display_pdf'), 1);
  await assert.rejects(searches.pdf(searchId, 'mira', 0), /expired/);
  await searches.start('asha', { id: 2, cnr: 'DLHC010000022026' });
  await assert.rejects(searches.pdf(searchId, 'asha', 0), /expired/);
});

const listing = (over: Partial<AlertListing>): AlertListing => ({
  id: 1, court: 'DELHI_HC', list_date: '2026-12-29', list_title: 'List', url: 'https://x/d.pdf#page=2', item_no: '4', court_room: '6',
  case_text: 'LPA 1/2026', parties: 'A <B> & CO V/s D', stage: 'FRESH', matter_id: 1, names: [], ...over,
});

test('the alert says when and where, and treats court text as text', () => {
  const one = alertMail('a@example.com', 'Asha', [listing({})], 'https://peshi.example', '2026-12-28');
  assert.equal(one.subject, '1 matter listed tomorrow');
  assert.match(one.text, /Delhi High Court, Court 6, Item 4\nA <B> & CO V\/s D/);
  assert.match(one.html, /A &lt;B&gt; &amp; CO/);
  assert.doesNotMatch(one.html, /<B>/);

  const two = alertMail('a@example.com', '', [listing({}), listing({ list_date: '2027-01-04', matter_id: null, names: ['Asha Rao'], court_room: 'Registrar Court No. 1' })], 'https://peshi.example', '2026-12-28');
  assert.equal(two.subject, '2 matters listed starting tomorrow');
  assert.match(two.text, /Registrar Court No\. 1, Item 4[\s\S]*Name match: Asha Rao\. It may be another advocate\./);
});

test('the calendar feed escapes text and folds long lines', () => {
  const feed = calendarFeed([{ uid: 'x', date: '2026-12-29', title: `Item 4: A, B; ${'न्यायालय '.repeat(20)}`, detail: 'one\ntwo' }], new Date('2026-12-28T00:00:00Z'));
  assert.match(feed, /DTSTART;VALUE=DATE:20261229\r\n/);
  assert.match(feed, /DTSTAMP:20261228T000000Z\r\n/);
  assert.match(feed, /SUMMARY:Item 4: A\\, B\\;/);
  assert.match(feed, /DESCRIPTION:one\\ntwo\r\n/);
  for (const line of feed.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(feed.replaceAll('\r\n ', '').includes('न्यायालय '.repeat(20)));
});

test('settings: keys are required, and a sender once there is a mail service', () => {
  const keys = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'p', SUPABASE_SECRET_KEY: 's' };
  assert.throws(() => loadConfig({}), /SUPABASE_URL is not set/);
  assert.equal(loadConfig(keys).baseUrl, 'http://localhost:4310');
  assert.throws(() => loadConfig({ ...keys, SMTP_URL: 'smtps://x' }), /MAIL_FROM is not set/);
});

test('an alert is marked before it is sent, and unmarked if sending fails', async () => {
  const marks: [number[], string | null][] = [];
  let free = [1, 2];
  const admin = {
    rpc: async () => ({ data: [{ user_id: 'u', email: 'a@example.com', name: '', listings: [listing({ id: 1 }), listing({ id: 2 })] }], error: null }),
    from: () => ({
      update: ({ notified_at }: { notified_at: string | null }) => ({
        in: (_: string, ids: number[]) => {
          marks.push([ids, notified_at]);
          return { error: null, is: () => ({ select: async () => ({ data: free.map((id) => ({ id })), error: null }) }) };
        },
      }),
    }),
  } as unknown as Db;
  const sent: string[] = [];
  const mailer = { send: async (mail: { subject: string }) => void sent.push(mail.subject) };
  free = [2]; // Another copy took the first.
  assert.equal(await sendAlerts(admin, mailer, 'https://peshi.example'), 0);
  assert.match(sent[0]!, /^1 matter listed/);
  free = [];
  await sendAlerts(admin, mailer, 'https://peshi.example');
  assert.equal(sent.length, 1);
  free = [1, 2];
  assert.equal(await sendAlerts(admin, { send: async () => { throw new Error('mail is down (expected in this test)'); } }, 'https://peshi.example'), 1);
  assert.deepEqual(marks.at(-1), [[1, 2], null]);
});
