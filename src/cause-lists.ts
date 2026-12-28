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
import { courtById, seatKey } from './courts/courts.ts';
import type { ParsedEntry } from './courts/parsers.ts';
import { fetchFiles } from './courts/portal-lists.ts';
import { readList, type ListFile } from './courts/read-list.ts';
import { fetchList, fetchParts, SOURCES, type PublishedList } from './courts/sources.ts';
import { istToday, latestSlot } from './dates.ts';
import type { Json } from './database.types.ts';
import { isPdf, readBytes } from './http.ts';
import type { Mailer } from './mail.ts';
import { must, ok, type Db } from './supabase.ts';

/** Between two files from the same court, to go easy on its website. */
const PAUSE_MS = 1_000;

export async function storeList(admin: Db, court: string, list: PublishedList, hash: string, read: ParsedEntry[]): Promise<void> {
  const seats = list.seat ? [list.seat] : courtById(court)?.seats ?? [];
  const entries = seats.length === 0 ? read : read.map((e) => ({ ...e, caseKeys: seats.flatMap((seat) => e.caseKeys.map((key) => seatKey(seat, key))) }));
  ok(await admin.rpc('store_cause_list', {
    p_court: court, p_date: list.date, p_title: list.title, p_url: list.url, p_hash: hash, p_entries: entries as unknown as Json,
  }));
}

/** A list's file or files, and how many of them the court does not open. */
async function fetchAll(list: PublishedList): Promise<{ file: ListFile; missing: number }> {
  if (list.files) {
    const { pdfs, missing } = await fetchFiles(list.files);
    return { file: pdfs, missing };
  }
  if (list.parts) return { file: await fetchParts(list.parts), missing: 0 };
  const file = await readBytes(await fetchList(list));
  if (!isPdf(file)) throw new Error('The court sent something other than a PDF.');
  return { file, missing: 0 };
}

/** Change this when a reader gets better, so lists already read are read again. */
const READERS = '2026-12-28';

function hashOf(file: ListFile): string {
  const hash = createHash('sha256').update(READERS);
  for (const part of file instanceof Uint8Array ? [file] : file) hash.update(part).update('\n');
  return hash.digest('hex');
}

/** Reads one court's current lists. One bad file does not stop the others. */
async function readCourt(admin: Db, court: string): Promise<void> {
  const today = istToday();
  const lists = await SOURCES[court]!.find(today);
  const known = new Map(
    must(await admin.from('cause_lists').select('url, hash').eq('court', court)).map((l) => [l.url, l.hash]),
  );
  const problems: string[] = [];
  for (const list of lists) {
    try {
      if (list.problem) throw new Error(list.problem);
      const { file, missing } = await fetchAll(list);
      const hash = hashOf(file);
      if (known.get(list.url) !== hash) {
        const { entries, printedDate, unread } = await readList(court, file);
        const date = list.date || printedDate;
        const lost = missing + unread;
        // Said in the title, so nobody takes a partial list for the whole one.
        const title = lost === 0 ? list.title
          : missing === list.files!.length ? `${list.title} (not opened by the court yet)` : `${list.title} (${lost} of ${list.files!.length} files could not be opened)`;
        // Some pages keep old lists up, and only the list says so.
        if (date && date >= today) await storeList(admin, court, { ...list, title, date }, hash, entries);
        else if (!date && entries.length > 0) throw new Error('The list does not say which day it is for.');
      }
    } catch (err) {
      console.error(`${court}: ${list.url}`, err);
      problems.push(`${list.title} (${list.date})`);
    }
    await sleep(PAUSE_MS);
  }
  // A corrected list often has a new address, and the one it replaces is taken down.
  const current = new Set(lists.map((l) => l.url));
  const replaced = [...known.keys()].filter((url) => !current.has(url));
  if (problems.length === 0 && lists.length > 0) for (const url of replaced) ok(await admin.from('cause_lists').delete().eq('url', url));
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

/** Courts read at the same time. Those on the shared portal take turns, in a lane of their own. */
const LANES = 3;

/**
 * Reads the courts that are due, then sends one email per person for all of
 * them. Returns how many emails failed. On Vercel `read` hands each court to a
 * run of its own, and `stopAfterMs` leaves time for the emails: courts still
 * unread then are read by the next schedule.
 */
export async function runSchedule(
  admin: Db, mailer: Mailer | null, baseUrl: string, read = (court: string) => refresh(admin, court), stopAfterMs = Infinity,
): Promise<number> {
  const stopAt = Date.now() + stopAfterMs;
  // What people were listed for is kept.
  ok(await admin.rpc('clean_up', { p_before: istToday() }));
  const followed = new Set(must(await admin.from('matters').select('court').is('archived_at', null)).map((m) => m.court));
  const due = (await dueCourts(admin)).sort((a, b) => Number(followed.has(b)) - Number(followed.has(a)));
  const lane = async (queue: string[]) => {
    for (let court = queue.shift(); court && Date.now() < stopAt; court = queue.shift()) await read(court);
  };
  const own = due.filter((court) => !SOURCES[court]!.portal);
  const work = Promise.all([...Array.from({ length: LANES }, () => lane(own)), lane(due.filter((court) => SOURCES[court]!.portal))]);
  await (stopAfterMs === Infinity ? work : Promise.race([work, sleep(stopAfterMs, undefined, { ref: false })]));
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
