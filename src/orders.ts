/** Order searches in progress, and the orders saved from them. */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PortalSession, type FoundOrder } from './courts/ecourts.ts';
import { UserError } from './errors.ts';
import type { Db } from './db.ts';

interface Search {
  matterId: number;
  cnr: string;
  session: PortalSession;
  orders: FoundOrder[];
  /** Downloaded in this search, so opening then saving asks the court once. */
  files: Map<number, Uint8Array>;
  expiresAt: number;
}

/** The portal ends a visit after a while; so do we. */
const LIFETIME_MS = 15 * 60_000;

export class Orders {
  readonly #db: Db;
  readonly #dir: string;
  readonly #searches = new Map<string, Search>();

  constructor(db: Db, dir: string) {
    this.#db = db;
    this.#dir = dir;
  }

  #search(id: string): Search {
    for (const [key, s] of this.#searches) if (s.expiresAt < Date.now()) this.#searches.delete(key);
    const search = this.#searches.get(id);
    if (!search) throw new UserError('This search has expired. Start it again.', 410);
    return search;
  }

  async start(matterId: number): Promise<{ searchId: string; captcha: string }> {
    const matter = this.#db.prepare('SELECT cnr FROM matters WHERE id = ?').get(matterId);
    if (!matter) throw new UserError('That case is no longer here.', 404);
    if (!matter.cnr) throw new UserError('Add the CNR to this case first. The court finds orders by CNR.');
    const session = new PortalSession();
    const captcha = await session.captcha();
    // One search per case: starting again replaces the last.
    for (const [key, s] of this.#searches) if (s.matterId === matterId) this.#searches.delete(key);
    const searchId = randomUUID();
    this.#searches.set(searchId, {
      matterId, cnr: String(matter.cnr), session, orders: [], files: new Map(), expiresAt: Date.now() + LIFETIME_MS,
    });
    return { searchId, captcha };
  }

  newCaptcha(searchId: string): Promise<string> {
    return this.#search(searchId).session.captcha();
  }

  async submit(searchId: string, captcha: string) {
    const search = this.#search(searchId);
    search.orders = await search.session.search(search.cnr, captcha);
    search.files.clear();
    return search.orders.map(({ date, number, judge }, index) => ({ index, date, number, judge }));
  }

  async pdf(searchId: string, index: number): Promise<Uint8Array> {
    const search = this.#search(searchId);
    const order = search.orders[index];
    if (!order) throw new UserError('That order is not in this search.', 404);
    let bytes = search.files.get(index);
    if (!bytes) {
      bytes = await search.session.pdf(order);
      search.files.set(index, bytes);
    }
    return bytes;
  }

  async save(searchId: string, index: number): Promise<void> {
    const bytes = await this.pdf(searchId, index);
    const { matterId, orders } = this.#search(searchId);
    const order = orders[index]!;
    const hash = createHash('sha256').update(bytes).digest('hex');
    const file = path.join(String(matterId), `${order.date ?? 'undated'}-${hash.slice(0, 12)}.pdf`);
    await mkdir(path.join(this.#dir, String(matterId)), { recursive: true });
    await writeFile(path.join(this.#dir, file), bytes);
    this.#db
      .prepare('INSERT OR IGNORE INTO orders (matter_id, order_date, order_no, judge, file, hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(matterId, order.date, order.number, order.judge, file, hash);
  }

  async saved(orderId: number): Promise<Uint8Array> {
    const row = this.#db.prepare('SELECT file FROM orders WHERE id = ?').get(orderId);
    if (!row) throw new UserError('That order is no longer here.', 404);
    return readFile(path.join(this.#dir, String(row.file)));
  }
}
