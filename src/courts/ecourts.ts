/**
 * Order search on the shared High Courts portal (hcservices.ecourts.gov.in).
 *
 * The portal asks for a captcha. This opens a session, hands its picture to
 * the person, and sends back exactly what they typed, once. Nothing here
 * reads, guesses or retries a captcha.
 */

import { parse, type HTMLElement } from 'node-html-parser';
import { fromDayFirst } from '../dates.ts';
import { UserError } from '../errors.ts';
import { courtFetch, isPdf, readBytes, trimPdf } from '../http.ts';

const BASE = 'https://hcservices.ecourts.gov.in/hcservices/';

export type FoundOrder = {
  url: string;
  date: string | null;
  number: string;
  judge: string;
};

/** One visit to the portal; its cookies tie the captcha to the search. */
export class PortalSession {
  readonly #cookies: Map<string, string>;

  /** Continues an earlier visit when given its cookies. */
  constructor(cookies: Record<string, string> = {}) {
    this.#cookies = new Map(Object.entries(cookies));
  }

  get cookies(): Record<string, string> {
    return Object.fromEntries(this.#cookies);
  }

  async #request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('referer', `${BASE}main.php`);
    if (this.#cookies.size > 0) headers.set('cookie', [...this.#cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await courtFetch(new URL(path, BASE).href, { ...init, headers });
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) this.#cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    return res;
  }

  /** A new captcha picture, as a data URL. */
  async captcha(): Promise<string> {
    if (this.#cookies.size === 0) await (await this.#request('main.php')).arrayBuffer();
    const res = await this.#request(`securimage/securimage_show.php?${Date.now()}`);
    const type = res.headers.get('content-type')?.split(';')[0] ?? '';
    if (!/^image\/(png|jpeg|gif)$/.test(type)) throw new Error('The court portal did not send a captcha picture.');
    return `data:${type};base64,${Buffer.from(await readBytes(res)).toString('base64')}`;
  }

  async search(cnr: string, captcha: string): Promise<FoundOrder[]> {
    const res = await this.#request('cases_qry/index_qry.php', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'XMLHttpRequest' },
      body: new URLSearchParams({
        captcha,
        cino: cnr,
        appFlag: 'web',
        action_code: 'fetchStateDistCourtNew',
        caseStatusSearchType: 'CNRNumber',
      }).toString(),
    });
    return readSearch(await res.text());
  }

  async pdf(order: FoundOrder): Promise<Uint8Array> {
    const bytes = await readBytes(await this.#request(order.url));
    if (!isPdf(bytes)) throw new UserError('The court did not send the order. Its page may have expired: search again.', 502);
    return trimPdf(bytes);
  }
}

/** The portal's answer: its error texts, or the case page with its orders. */
export function readSearch(answer: string): FoundOrder[] {
  const text = answer.replace(/^\uFEFF/, '').trim();
  if (/^invalid captcha/i.test(text)) throw new UserError('The court did not accept those characters. Try the new picture.', 422);
  if (text === '' || /^record not found/i.test(text)) {
    throw new UserError('The court has no case with this CNR. Check the CNR and try again.', 404);
  }
  if (/ERROR_VAL|THERE IS AN ERROR/i.test(text)) {
    throw new UserError('The court portal reported an error. Try again in a few minutes.', 502);
  }
  return readOrders(text);
}

/** The orders table: each row has an order number, the judge, a date and a link to the PDF. */
export function readOrders(html: string): FoundOrder[] {
  const orders = new Map<string, FoundOrder>();
  for (const link of parse(html).querySelectorAll('a')) {
    // The parser decodes &amp; in attributes; spaces are encoded by URL below.
    const href = link.getAttribute('href');
    if (!href || !/display_pdf\.php\?/.test(href)) continue;
    // The page's own links are relative to main.php. Never follow one elsewhere.
    const url = new URL(href, BASE);
    if (url.origin !== new URL(BASE).origin || orders.has(url.href)) continue;

    const row = link.closest('tr');
    const cells = row?.querySelectorAll('td').map((c) => c.text.replace(/\s+/g, ' ').trim()) ?? [];
    const headings = headingsOf(row);
    const under = (label: RegExp) => cells[headings.findIndex((h) => label.test(h))];
    orders.set(url.href, {
      url: url.href,
      date: fromDayFirst(under(/date/i) ?? '') ?? cells.map(fromDayFirst).find((d) => d !== null) ?? null,
      number: under(/order\s*(no|number)/i) ?? cells.find((c) => /^\d{1,4}$/.test(c)) ?? '',
      judge: judges(under(/judge|coram|bench/i) ?? ''),
    });
  }
  return [...orders.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

/** "DELHI HIGH COURT,A,B" as "A, B": the portal sometimes lists the court itself as a judge. */
const judges = (text: string): string =>
  text.split(',').map((name) => name.trim()).filter((name) => name && !/HIGH COURT$/i.test(name)).join(', ');

function headingsOf(row: HTMLElement | null | undefined): string[] {
  const first = row?.closest('table')?.querySelector('tr');
  return first && first !== row ? first.querySelectorAll('th, td').map((c) => c.text.trim()) : [];
}
