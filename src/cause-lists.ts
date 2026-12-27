/**
 * Reads the courts' cause lists into the database.
 *
 * A list is one file for the whole court: it is fetched once, kept as
 * entries, and matched for everyone. A case added later is found on lists
 * already read.
 */

import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { sendAlerts } from './alerts.ts';
import type { ParsedEntry } from './courts/parsers.ts';
import { readList } from './courts/read-list.ts';
import { SOURCES, type PublishedList } from './courts/sources.ts';
import { addDays, istToday, latestSlot } from './dates.ts';
import type { Json } from './database.types.ts';
import { courtFetch, isPdf, readBytes } from './http.ts';
import type { Mailer } from './mail.ts';
import { must, ok, type Db } from './supabase.ts';

/** Lists older than this are deleted. What people were listed for is kept. */
const KEEP_DAYS = 7;
/** Between two files from the same court, to go easy on its website. */
const PAUSE_MS = 1_000;

export async function storeList(admin: Db, court: string, list: PublishedList, hash: string, entries: ParsedEntry[]): Promise<void> {
  ok(await admin.rpc('store_cause_list', {
    p_court: court, p_date: list.date, p_title: list.title, p_url: list.url, p_hash: hash, p_entries: entries as unknown as Json,
  }));
}

/** Reads one court's current lists. One bad file does not stop the others. */
async function readCourt(admin: Db, court: string): Promise<void> {
  const lists = await SOURCES[court]!.find(istToday());
  const known = new Map(
    must(await admin.from('cause_lists').select('url, hash').eq('court', court)).map((l) => [l.url, l.hash]),
  );
  const problems: string[] = [];
  for (const list of lists) {
    try {
      const bytes = await readBytes(await courtFetch(list.url));
      if (!isPdf(bytes)) throw new Error('The court sent something other than a PDF.');
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (known.get(list.url) !== hash) await storeList(admin, court, list, hash, await readList(court, bytes));
    } catch (err) {
      console.error(`${court}: ${list.url}`, err);
      problems.push(`${list.title} (${list.date})`);
    }
    await sleep(PAUSE_MS);
  }
  if (problems.length > 0) throw new Error(`Some lists could not be read: ${problems.join('; ')}. Open them on the court’s page.`);
}

/** As in claim_reading(): a reading older than this has died. */
const GIVE_UP_MS = 6 * 60_000;

export const isReading = (startedAt: string | null | undefined): boolean =>
  !!startedAt && Date.now() - Date.parse(startedAt) < GIVE_UP_MS;

/** Reads a court now, unless it is already being read. Never throws; the outcome is recorded. */
export async function refresh(admin: Db, court: string): Promise<void> {
  try {
    if (!must(await admin.rpc('claim_reading', { p_court: court }))) return;
    const slot = latestSlot();
    let error: string | null = null;
    try {
      await readCourt(admin, court);
    } catch (err) {
      console.error(`${court}: reading failed`, err);
      error = err instanceof Error && !err.message.startsWith('Supabase') ? err.message : 'The lists could not be read.';
    }
    // Even a partly failed reading may have found something new for someone.
    ok(await admin.rpc('save_listings', { p_from: istToday(), p_notified: false }));
    // After a failure the slot stays as it was, so the court is tried again.
    ok(await admin.from('readings').upsert({
      court, checked_at: new Date().toISOString(), started_at: null, error, ...(error ? {} : { slot }),
    }));
  } catch (err) {
    console.error(`${court}: the outcome could not be saved`, err);
  }
}

/** After a failure, how long before trying again. */
const RETRY_MS = 15 * 60_000;

/** Courts whose latest scheduled reading has not been completed. */
export async function dueCourts(admin: Db, now = new Date()): Promise<string[]> {
  const slot = latestSlot(now);
  const readings = new Map(must(await admin.from('readings').select('*')).map((r) => [r.court, r]));
  return Object.keys(SOURCES).filter((court) => {
    const last = readings.get(court);
    if (!last?.checked_at) return true;
    if (last.slot === slot) return false;
    return !last.error || now.getTime() - Date.parse(last.checked_at) >= RETRY_MS;
  });
}

/** Reads the courts that are due, then sends one email per person for all of them. Returns how many emails failed. */
export async function runSchedule(admin: Db, mailer: Mailer | null, baseUrl: string): Promise<number> {
  ok(await admin.rpc('clean_up', { p_before: addDays(istToday(), -KEEP_DAYS) }));
  await Promise.all((await dueCourts(admin)).map((court) => refresh(admin, court)));
  return mailer ? sendAlerts(admin, mailer, baseUrl) : 0;
}

const TICK_MS = 60_000;

/** For a copy that keeps running: checks every minute, so a reading missed while it was stopped is caught up on. */
export function startSchedule(admin: Db, mailer: Mailer | null, baseUrl: string): void {
  let busy = false;
  let mailAfter = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const failed = await runSchedule(admin, Date.now() >= mailAfter ? mailer : null, baseUrl);
      if (failed > 0) mailAfter = Date.now() + RETRY_MS;
    } catch (err) {
      console.error('Schedule', err);
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(() => void tick(), TICK_MS).unref();
}
