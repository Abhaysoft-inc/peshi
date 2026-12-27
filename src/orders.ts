/** Order searches in progress, and the orders saved from them. */

import { createHash, randomUUID } from 'node:crypto';
import { PortalSession, type FoundOrder } from './courts/ecourts.ts';
import { UserError } from './errors.ts';
import { must, ok, type Db } from './supabase.ts';

interface Search {
  userId: string;
  matterId: number;
  cnr: string;
  session: PortalSession;
  orders: FoundOrder[];
  /** The last order downloaded, so opening then saving asks the court once. */
  last: { index: number; bytes: Uint8Array } | null;
  expiresAt: number;
}

/** The portal ends a visit after a while; so do we. */
const LIFETIME_MS = 15 * 60_000;
const BUCKET = 'orders';

export class OrderSearches {
  readonly #searches = new Map<string, Search>();

  /** Only the person who started a search can use it. */
  #get(id: string, userId: string): Search {
    this.#expire();
    const search = this.#searches.get(id);
    if (!search || search.userId !== userId) throw new UserError('This search has expired. Start it again.', 410);
    return search;
  }

  #expire(): void {
    for (const [key, s] of this.#searches) if (s.expiresAt < Date.now()) this.#searches.delete(key);
  }

  async start(userId: string, matter: { id: number; cnr: string | null }): Promise<{ searchId: string; captcha: string }> {
    if (!matter.cnr) throw new UserError('Add the CNR to this case first. The court finds orders by CNR.');
    this.#expire();
    const session = new PortalSession();
    const captcha = await session.captcha();
    // One search per person: starting again replaces the last.
    for (const [key, s] of this.#searches) if (s.userId === userId) this.#searches.delete(key);
    const searchId = randomUUID();
    this.#searches.set(searchId, {
      userId, matterId: matter.id, cnr: matter.cnr, session, orders: [], last: null, expiresAt: Date.now() + LIFETIME_MS,
    });
    return { searchId, captcha };
  }

  newCaptcha(id: string, userId: string): Promise<string> {
    return this.#get(id, userId).session.captcha();
  }

  async submit(id: string, userId: string, captcha: string) {
    const search = this.#get(id, userId);
    search.orders = await search.session.search(search.cnr, captcha);
    search.last = null;
    return search.orders.map(({ date, number, judge }, index) => ({ index, date, number, judge }));
  }

  async pdf(id: string, userId: string, index: number): Promise<Uint8Array> {
    const search = this.#get(id, userId);
    const order = search.orders[index];
    if (!order) throw new UserError('That order is not in this search.', 404);
    if (search.last?.index !== index) search.last = { index, bytes: await search.session.pdf(order) };
    return search.last!.bytes;
  }

  async save(id: string, userId: string, index: number, db: Db): Promise<void> {
    const bytes = await this.pdf(id, userId, index);
    const { matterId, orders } = this.#get(id, userId);
    const order = orders[index]!;
    const hash = createHash('sha256').update(bytes).digest('hex');
    const path = `${userId}/${matterId}/${hash}.pdf`;
    const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'application/pdf' });
    // The name is the content's hash, so a file already there is this one.
    if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`Supabase storage: ${error.message}`, { cause: error });
    ok(await db.from('orders').upsert(
      { matter_id: matterId, order_date: order.date, order_no: order.number, judge: order.judge, path, hash },
      { onConflict: 'matter_id,hash', ignoreDuplicates: true },
    ));
  }
}

export async function savedOrder(db: Db, orderId: number): Promise<Uint8Array> {
  const { data } = await db.from('orders').select('path').eq('id', orderId).maybeSingle();
  if (!data) throw new UserError('That order is no longer here.', 404);
  return new Uint8Array(await must(await db.storage.from(BUCKET).download(data.path)).arrayBuffer());
}

/** Deletes saved files: one case's, or all of a person's when no case is given. */
export async function deleteFiles(db: Db, userId: string, matterId?: number): Promise<void> {
  let query = db.from('orders').select('path').eq('user_id', userId);
  if (matterId !== undefined) query = query.eq('matter_id', matterId);
  const paths = must(await query).map((o) => o.path);
  for (let i = 0; i < paths.length; i += 100) ok(await db.storage.from(BUCKET).remove(paths.slice(i, i + 100)));
}
