/**
 * Reads the courts' cause lists and finds the person's matters on them.
 *
 * A list is one file for the whole court: it is fetched once, kept as
 * entries, and matched when the page is opened, so a case added later is
 * found on lists already read.
 */

import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { COURTS } from './courts/courts.ts';
import { readPdfLayout } from './courts/pdf-layout.ts';
import type { ParsedEntry } from './courts/parsers.ts';
import { SOURCES, type PublishedList } from './courts/sources.ts';
import { addDays, istToday, latestSlot } from './dates.ts';
import { transaction, type Db } from './db.ts';
import { courtFetch, isPdf, readBytes } from './http.ts';

/** Lists older than this are deleted. */
const KEEP_DAYS = 7;
/** Between two files from the same court, to go easy on its website. */
const PAUSE_MS = 1_000;

export function storeList(db: Db, court: string, list: PublishedList, hash: string, entries: ParsedEntry[]): void {
  transaction(db, () => {
    db.prepare('DELETE FROM cause_lists WHERE url = ?').run(list.url);
    const { lastInsertRowid: listId } = db
      .prepare('INSERT INTO cause_lists (court, list_date, title, url, hash, entry_count, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(court, list.date, list.title, list.url, hash, entries.length, new Date().toISOString());
    const addEntry = db.prepare(
      `INSERT INTO entries (list_id, item_no, court_room, judges, stage, case_text, parties, remarks, page)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const addKey = db.prepare('INSERT OR IGNORE INTO entry_keys (kind, key, entry_id) VALUES (?, ?, ?)');
    for (const e of entries) {
      const { lastInsertRowid: id } = addEntry.run(
        listId, e.itemNo, e.courtRoom, e.judges, e.stage, e.caseText, e.parties, e.remarks, e.page,
      );
      for (const key of e.caseKeys) addKey.run('case', key, id);
      for (const key of e.advocateKeys) addKey.run('advocate', key, id);
    }
  });
}

/** Reads one court's current lists. One bad file does not stop the others. */
async function readCourt(db: Db, court: string): Promise<void> {
  const source = SOURCES[court]!;
  const lists = await source.find(istToday());
  const problems: string[] = [];
  for (const list of lists) {
    try {
      const bytes = await readBytes(await courtFetch(list.url));
      if (!isPdf(bytes)) throw new Error('The court sent something other than a PDF.');
      const hash = createHash('sha256').update(bytes).digest('hex');
      const known = db.prepare('SELECT hash FROM cause_lists WHERE url = ?').get(list.url);
      if (known?.hash !== hash) storeList(db, court, list, hash, source.parse(await readPdfLayout(bytes)));
    } catch (err) {
      console.error(`${court}: ${list.url}`, err);
      problems.push(`${list.title} (${list.date}): ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    await sleep(PAUSE_MS);
  }
  if (problems.length > 0) throw new Error(`Not every list could be read. ${problems.join(' ')}`);
}

const reading = new Map<string, Promise<void>>();

/** Reads a court now, or joins the reading already under way. Never throws; the outcome is recorded. */
export function refresh(db: Db, court: string): Promise<void> {
  const running = reading.get(court);
  if (running) return running;
  const slot = latestSlot();
  const work = readCourt(db, court)
    .then(() => null)
    .catch((err: unknown) => {
      console.error(`${court}: reading failed`, err);
      return err instanceof Error ? err.message : 'The lists could not be read.';
    })
    .then((error) => {
      db.prepare(
        `INSERT INTO readings (court, slot, checked_at, error) VALUES (?, ?, ?, ?)
         ON CONFLICT (court) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error,
           slot = CASE WHEN excluded.error IS NULL THEN excluded.slot ELSE slot END`,
      ).run(court, error ? '' : slot, new Date().toISOString(), error);
    })
    .finally(() => reading.delete(court));
  reading.set(court, work);
  return work;
}

export const isReading = (court: string): boolean => reading.has(court);

const TICK_MS = 60_000;
/** After a failed reading, how long before trying again. */
const RETRY_MS = 15 * 60_000;

/** Courts whose latest scheduled reading has not been completed. */
export function dueCourts(db: Db, now = new Date()): string[] {
  const slot = latestSlot(now);
  return Object.keys(SOURCES).filter((court) => {
    const last = db.prepare('SELECT slot, checked_at, error FROM readings WHERE court = ?').get(court);
    if (!last) return true;
    if (last.slot === slot) return false;
    return !last.error || now.getTime() - Date.parse(String(last.checked_at)) >= RETRY_MS;
  });
}

/** Keeps the lists current while the app runs, catching up on a reading missed while it was closed. */
export function startSchedule(db: Db): void {
  const tick = () => {
    db.prepare('DELETE FROM cause_lists WHERE list_date < ?').run(addDays(istToday(), -KEEP_DAYS));
    for (const court of dueCourts(db)) void refresh(db, court);
  };
  tick();
  setInterval(tick, TICK_MS).unref();
}

export interface Hearing {
  id: number;
  court: string;
  courtName: string;
  date: string;
  listTitle: string;
  /** The court's PDF, at the page the item is on. */
  url: string;
  itemNo: string;
  courtRoom: string;
  judges: string;
  stage: string;
  caseText: string;
  parties: string;
  remarks: string;
  /** The followed case it matches; null when only the advocate's name matches. */
  matterId: number | null;
  /** The advocate names that match. */
  names: string[];
}

const courtName = (id: string) => COURTS.find((c) => c.id === id)?.name ?? id;

/** Everything listed from `from` on that is the person's, by case number or by name. */
export function hearings(db: Db, from = istToday()): Hearing[] {
  const rows = db
    .prepare(
      `SELECT e.*, l.court, l.list_date, l.title AS list_title, l.url, m.id AS matter_id, NULL AS name
         FROM matters m
         JOIN entry_keys k ON k.kind = 'case' AND k.key = m.case_key
         JOIN entries e ON e.id = k.entry_id
         JOIN cause_lists l ON l.id = e.list_id AND l.court = m.court
        WHERE l.list_date >= ?
       UNION ALL
       SELECT e.*, l.court, l.list_date, l.title, l.url, NULL, a.name
         FROM advocate_names a
         JOIN entry_keys k ON k.kind = 'advocate' AND k.key = a.name_key
         JOIN entries e ON e.id = k.entry_id
         JOIN cause_lists l ON l.id = e.list_id
        WHERE l.list_date >= ?`,
    )
    .all(from, from);

  const found = new Map<number, Hearing>();
  for (const r of rows) {
    const id = Number(r.id);
    let hearing = found.get(id);
    if (!hearing) {
      hearing = {
        id,
        court: String(r.court),
        courtName: courtName(String(r.court)),
        date: String(r.list_date),
        listTitle: String(r.list_title),
        url: `${r.url}#page=${r.page}`,
        itemNo: String(r.item_no),
        courtRoom: String(r.court_room),
        judges: String(r.judges),
        stage: String(r.stage),
        caseText: String(r.case_text),
        parties: String(r.parties),
        remarks: String(r.remarks),
        matterId: null,
        names: [],
      };
      found.set(id, hearing);
    }
    if (r.matter_id !== null) hearing.matterId = Number(r.matter_id);
    if (r.name !== null) hearing.names.push(String(r.name));
  }
  return [...found.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.courtName.localeCompare(b.courtName) || a.courtRoom.localeCompare(b.courtRoom, undefined, { numeric: true }) || a.id - b.id,
  );
}

export function listStatus(db: Db, from = istToday()) {
  return Object.entries(SOURCES).map(([court, source]) => {
    const last = db.prepare('SELECT checked_at, error FROM readings WHERE court = ?').get(court);
    const lists = db
      .prepare('SELECT title, list_date AS date, url, entry_count AS entries FROM cause_lists WHERE court = ? AND list_date >= ? ORDER BY list_date, id')
      .all(court, from);
    return {
      court,
      name: courtName(court),
      page: source.page,
      reading: isReading(court),
      checkedAt: last ? String(last.checked_at) : null,
      error: last?.error ? String(last.error) : null,
      lists,
    };
  });
}
