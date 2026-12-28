/**
 * Cause lists on the High Courts' shared eCourts page, which asks for a date
 * and no captcha. It gives one PDF for each bench sitting that day; they are
 * kept together as one list for each seat of the court.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { addDays } from '../dates.ts';
import { courtFetch, isPdf, readBytes, trimPdf } from '../http.ts';
import type { PublishedList } from './sources.ts';

const CASES = 'https://hcservices.ecourts.gov.in/ecourtindiaHC/cases/';
/** Lists come out a working day or two ahead, so this spans a long weekend. */
const DAYS_AHEAD = 4;
/**
 * Between requests. The portal shuts out visitors who ask for a lot at once,
 * and people's order searches go to the same site, so this never hurries.
 */
const PAUSE_MS = 1_200;
const TRIES = 3;

/** A seat of a High Court: its number on the portal, and its city. */
export type Seat = readonly [code: number, place: string];

export const portalPage = (state: number, code: number, court: string): string =>
  `${CASES}highcourt_causelist.php?${new URLSearchParams({ state_cd: String(state), dist_cd: '1', court_code: String(code), stateNm: court })}`;

/** Tries again after a dropped connection, but never after the portal says no. */
async function patiently<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    await sleep(PAUSE_MS * attempt);
    try {
      return await request();
    } catch (err) {
      const dropped = err instanceof Error && err.cause !== undefined;
      if (!dropped || attempt === TRIES) throw err;
    }
  }
}

/** One row of the portal's answer for a day: "1~judges~kind~21-12-2026~file~…", ending in "^#". */
export function portalRows(answer: string): { kind: string; file: string }[] {
  const text = answer.replace(/^\uFEFF/, '').trim();
  if (/^error/i.test(text)) throw new Error('The High Courts portal answered with an error.');
  return text.split('^#').filter((row) => row.includes('~')).map((row) => {
    const fields = row.split('~');
    if (!fields[4]) throw new Error('The High Courts portal has changed and its lists were not found.');
    return { kind: fields[2]!.trim(), file: fields[4] };
  });
}

/** Finds the lists of a court's seats. `state` is the court's number on the portal. */
export const portalLists = (state: number, court: string, seats: readonly Seat[]) => async (from: string): Promise<PublishedList[]> => {
  const lists: PublishedList[] = [];
  for (const [code, place] of seats) {
    const page = portalPage(state, code, court);
    const visit = await patiently(() => courtFetch(page));
    const headers = { cookie: visit.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), referer: page };
    if (!(await visit.text()).includes('causelist_dt')) throw new Error('The High Courts portal has changed and its lists were not found.');
    for (let ahead = 0; ahead <= DAYS_AHEAD; ahead++) {
      const date = addDays(from, ahead);
      const body = new URLSearchParams({
        action_code: 'pulishedCauselist', causelist_dt: date.split('-').reverse().join('-'), state_code: String(state), dist_code: '1', court_code: String(code),
      });
      const rows = portalRows(await patiently(async () => (await courtFetch(`${CASES}highcourt_causelist_qry.php`, { method: 'POST', headers, body })).text()));
      // A weekly list does not say which day a case comes up.
      const files = rows.filter((r) => !/weekly/i.test(r.kind)).map(({ file }) => ({ action: `${CASES}display_causelist.php?filename=${file}`, headers }));
      if (files.length > 0) lists.push({ url: `${page}#${date}`, title: place ? `Daily lists, ${place}` : 'Daily lists', ...(place && { seat: place }), date, files });
    }
  }
  return lists;
};

/** The PDFs of a day's list, and how many the court names but does not open. */
export async function fetchFiles(files: NonNullable<PublishedList['files']>): Promise<{ pdfs: Uint8Array[]; missing: number }> {
  const pdfs: Uint8Array[] = [];
  for (const { action, headers } of files) {
    const bytes = await patiently(async () => readBytes(await courtFetch(action, { headers })));
    if (isPdf(bytes)) pdfs.push(trimPdf(bytes));
  }
  if (pdfs.length === 0) throw new Error('The court lists these files but does not open them.');
  return { pdfs, missing: files.length - pdfs.length };
}
