import { createHash } from 'node:crypto';
import { UserError } from './errors.ts';
import { must, type Db } from './supabase.ts';

/** Counts tries per key, across every copy of the app, and refuses more than `max` in `minutes`. */
export class Limiter {
  readonly #admin: Db;
  readonly #name: string;
  readonly #max: number;
  readonly #minutes: number;

  constructor(admin: Db, name: string, max: number, minutes: number) {
    this.#admin = admin;
    this.#name = name;
    this.#max = max;
    this.#minutes = minutes;
  }

  async use(key: string): Promise<void> {
    // Hashed, so addresses and emails are not kept.
    const hashed = createHash('sha256').update(`${this.#name} ${key}`).digest('hex');
    const allowed = must(await this.#admin.rpc('count_try', { p_key: hashed, p_max: this.#max, p_seconds: this.#minutes * 60 }));
    if (!allowed) throw new UserError('Too many tries. Wait a few minutes and try again.', 429);
  }
}
