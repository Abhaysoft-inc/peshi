import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { alertMail, type AlertListing } from '../src/alerts.ts';
import { calendarFeed } from '../src/calendar.ts';
import { loadConfig } from '../src/config.ts';
import { Limiter } from '../src/limiter.ts';
import { OrderSearches } from '../src/orders.ts';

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

  const searches = new OrderSearches();
  await assert.rejects(searches.start('asha', { id: 1, cnr: null }), /Add the CNR/);
  const { searchId, captcha } = await searches.start('asha', { id: 1, cnr: 'DLHC010000012026' });
  assert.match(captcha, /^data:image\/png;base64,/);
  await assert.rejects(searches.submit(searchId, 'mira', 'right'), /expired/);

  await assert.rejects(searches.submit(searchId, 'asha', 'wrong'), /did not accept/);
  assert.equal(count('index_qry'), 1);
  assert.deepEqual(await searches.submit(searchId, 'asha', 'right'), [{ index: 0, date: '2021-08-05', number: '1', judge: '' }]);
  const search = sent.findLast((s) => s.url.includes('index_qry'))!;
  assert.equal(search.cookie, 'SESSID=abc');
  assert.match(search.body, /cino=DLHC010000012026/);

  await searches.pdf(searchId, 'asha', 0);
  assert.equal(Buffer.from(await searches.pdf(searchId, 'asha', 0)).toString(), '%PDF-1.4 order');
  assert.equal(count('display_pdf'), 1);
  await assert.rejects(searches.pdf(searchId, 'mira', 0), /expired/);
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

test('the limiter refuses after its limit, then lets go', () => {
  const limiter = new Limiter(2, 1000);
  limiter.use('a', 0);
  limiter.use('a', 1);
  limiter.use('b', 1);
  assert.throws(() => limiter.use('a', 2), /Too many tries/);
  limiter.use('a', 1000);
});

test('settings: keys are required, and mail too once online', () => {
  const keys = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'p', SUPABASE_SECRET_KEY: 's' };
  assert.throws(() => loadConfig({}), /SUPABASE_URL is not set/);
  assert.equal(loadConfig(keys).baseUrl, 'http://localhost:4310');
  assert.throws(() => loadConfig({ ...keys, BASE_URL: 'https://peshi.example/' }), /SMTP_URL is not set/);
});
