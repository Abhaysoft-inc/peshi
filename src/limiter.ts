import { UserError } from './errors.ts';

/** Counts tries per key in this process, and refuses more than `max` in `windowMs`. */
export class Limiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #tries = new Map<string, { count: number; until: number }>();

  constructor(max: number, windowMs: number) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  use(key: string, now = Date.now()): void {
    if (this.#tries.size > 10_000) for (const [k, t] of this.#tries) if (t.until <= now) this.#tries.delete(k);
    const current = this.#tries.get(key);
    if (!current || current.until <= now) {
      this.#tries.set(key, { count: 1, until: now + this.#windowMs });
      return;
    }
    if (current.count >= this.#max) throw new UserError('Too many tries. Wait a few minutes and try again.', 429);
    current.count++;
  }
}
