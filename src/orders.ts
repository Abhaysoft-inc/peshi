/** Order searches in progress, and the orders saved from them. */

import { createHash, randomUUID } from 'node:crypto';
import { PortalSession, type FoundOrder } from './courts/ecourts.ts';
import { UserError } from './errors.ts';
import { must, ok, type Db } from './supabase.ts';

/** The portal ends a visit after a while; so do we. */
const LIFETIME_MS = 15 * 60_000;
const BUCKET = 'orders';
/** How long a link to a saved order works: long enough to open it. */
const LINK_SECONDS = 60;

/**
 * Searches live in the database, because the next request may reach another
 * copy of the app.
 */
export class OrderSearches {
  readonly #admin: Db;
  /** The last order downloaded here, so opening then saving usually asks the court once. */
  #last: { key: string; bytes: Uint8Array } | null = null;

  constructor(admin: Db) {
    this.#admin = admin;
  }

  /** Only the person who started a search can use it. */
  async #get(id: string, userId: string) {
    const search = must(await this.#admin.from('order_searches').select('*').eq('user_id', userId))[0];
    if (!search || search.id !== id || Date.parse(search.expires_at) < Date.now()) {
      throw new UserError('This search has expired. Start it again.', 410);
    }
    return { ...search, session: new PortalSession(search.cookies) };
  }

  /** With no matter yet, the search is for adding one: see attach(). */
  async start(userId: string, matter: { id: number | null; cnr: string | null }): Promise<{ searchId: string; captcha: string }> {
    if (!matter.cnr) throw new UserError('Add the CNR to this case first. The court finds orders by CNR.');
    const session = new PortalSession();
    const captcha = await session.captcha();
    const searchId = randomUUID();
    // One search per person: starting again replaces the last.
    ok(await this.#admin.from('order_searches').upsert({
      user_id: userId, id: searchId, matter_id: matter.id, cnr: matter.cnr, cookies: session.cookies, orders: [],
      expires_at: new Date(Date.now() + LIFETIME_MS).toISOString(),
    }));
    return { searchId, captcha };
  }

  async newCaptcha(id: string, userId: string): Promise<string> {
    const { session } = await this.#get(id, userId);
    const captcha = await session.captcha();
    ok(await this.#admin.from('order_searches').update({ cookies: session.cookies }).eq('id', id));
    return captcha;
  }

  async submit(id: string, userId: string, captcha: string) {
    const { session, cnr } = await this.#get(id, userId);
    const { orders, found } = await session.search(cnr, captcha);
    ok(await this.#admin.from('order_searches').update({ cookies: session.cookies, orders }).eq('id', id));
    return { orders: orders.map(({ date, number, judge }, index) => ({ index, date, number, judge })), found };
  }

  /** Makes a search begun from a CNR the new case's own, so its orders can be saved without another captcha. */
  async attach(id: string, userId: string, matterId: number): Promise<void> {
    ok(await this.#admin.from('order_searches').update({ matter_id: matterId }).eq('user_id', userId).eq('id', id).is('matter_id', null));
  }

  async #open(id: string, userId: string, index: number): Promise<{ matterId: number | null; order: FoundOrder; bytes: Uint8Array }> {
    const search = await this.#get(id, userId);
    const order = search.orders[index];
    if (!order) throw new UserError('That order is not in this search.', 404);
    const key = `${id} ${order.url}`;
    if (this.#last?.key !== key) this.#last = { key, bytes: await search.session.pdf(order) };
    return { matterId: search.matter_id, order, bytes: this.#last.bytes };
  }

  async pdf(id: string, userId: string, index: number): Promise<Uint8Array> {
    return (await this.#open(id, userId, index)).bytes;
  }

  async save(id: string, userId: string, index: number, db: Db): Promise<void> {
    const { matterId, order, bytes } = await this.#open(id, userId, index);
    if (matterId === null) throw new UserError('Add the case first.');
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

/** A short-lived link to a saved order, straight from storage. */
export async function savedOrderLink(db: Db, orderId: number): Promise<string> {
  const { data } = await db.from('orders').select('path').eq('id', orderId).maybeSingle();
  if (!data) throw new UserError('That order is no longer here.', 404);
  return must(await db.storage.from(BUCKET).createSignedUrl(data.path, LINK_SECONDS)).signedUrl;
}

/** Deletes saved files: one case's, or all of a person's when no case is given. */
export async function deleteFiles(db: Db, userId: string, matterId?: number): Promise<void> {
  let query = db.from('orders').select('path').eq('user_id', userId);
  if (matterId !== undefined) query = query.eq('matter_id', matterId);
  const paths = must(await query).map((o) => o.path);
  for (let i = 0; i < paths.length; i += 100) ok(await db.storage.from(BUCKET).remove(paths.slice(i, i + 100)));
}
