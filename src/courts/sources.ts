/** Where each court publishes its cause lists, and how to read them. */

import { setTimeout as sleep } from 'node:timers/promises';
import { parse } from 'node-html-parser';
import { addDays, fromDayFirst } from '../dates.ts';
import { courtFetch } from '../http.ts';
import { OPEN_COURTS } from './open-courts.ts';
import { parseDelhi, parseGujarat, parseSupremeCourt, type ParsedEntry } from './parsers.ts';
import type { LayoutRow } from './pdf-layout.ts';

/** A form as the court's own page sends it; with no fields, a plain address. */
export interface Form {
  action: string;
  /** The same name can be sent several times. */
  fields?: Record<string, string> | [string, string][];
  headers?: Record<string, string>;
}

export interface PublishedList {
  /** Where a person can open it. Different for every list. */
  url: string;
  /** What to send to get the file, where the court gives it only in answer to a form. */
  form?: Form;
  /** The requests whose answers together are the list, where it is not a PDF. */
  parts?: Form[];
  /** The PDFs that together are the list, where each bench has its own. */
  files?: { action: string; headers: Record<string, string> }[];
  title: string;
  /** The seat it is for, where the court's seats number cases separately. Without one it is matched for all of them. */
  seat?: string;
  /** Why it could not be found, where others were. */
  problem?: string;
  /** The day the matters are listed, "YYYY-MM-DD". Empty where only the list itself says. */
  date: string;
}

export interface Source {
  /** The court's own cause-list page, for the person to check. */
  page: string;
  /** Lists for `from` and later. */
  find(from: string): Promise<PublishedList[]>;
  parse(rows: LayoutRow[]): ParsedEntry[];
  /** Reads the answers of a list made of `parts`. */
  parseParts?(answers: string[]): ParsedEntry[];
  /** Uses the High Courts' shared portal, which must not be asked for much at once. */
  portal?: true;
}

const DELHI_PAGE = 'https://delhihighcourt.nic.in/web/cause-lists/cause-list';
/** Ten lists a page, newest first; a busy day runs to a few pages. */
const DELHI_MAX_PAGES = 6;

export function delhiLists(html: string): PublishedList[] {
  return parse(html)
    .querySelectorAll('tr')
    .flatMap((row) => {
      const href = row.querySelector('a[href*="/cause-list/"]')?.getAttribute('href');
      const cells = row.querySelectorAll('td').map((c) => c.text.replace(/\s+/g, ' ').trim());
      const date = cells.map((c) => (/^\d{2}-\d{2}-\d{4}$/.test(c) ? fromDayFirst(c) : null)).find(Boolean);
      if (!href || !/\.pdf$/i.test(href) || !date) return [];
      return [{ url: new URL(href, DELHI_PAGE).href, title: cells[1] || 'Cause list', date }];
    });
}

const SC_PAGE = 'https://www.sci.gov.in/cause-list/';
const SC_KINDS: Record<string, string> = { M_J: 'Miscellaneous', F_J: 'Regular', M_R: 'Registrar' };

export function supremeCourtLists(html: string): PublishedList[] {
  const found = new Map<string, PublishedList>();
  const links = /https:\/\/api\.sci\.gov\.in\/jonew\/cl\/(advance\/)?(\d{4}-\d{2}-\d{2})\/([A-Z]+_[A-Z]+)(?:_(\d))?\.pdf/g;
  for (const [url, advance, date, kind, part] of html.matchAll(links)) {
    const name = SC_KINDS[kind!] ?? kind!.replace('_', ' ');
    const title = advance ? `${name} advance list (tentative)` : `${name} list${part === '2' ? ' (supplementary)' : ''}`;
    found.set(url, { url, title, date: date! });
  }
  return [...found.values()];
}

/** Its Cause Lists page: anyone can ask for a day's complete list, with no captcha. */
const GUJARAT_PAGE = 'https://gujarathc-casestatus.nic.in/gujarathc/';
/** A list comes out a working day or two ahead, so this spans a long weekend. */
const GUJARAT_DAYS_AHEAD = 4;

/** The complete list for a day ("YYYY-MM-DD"), from the court's answer about that day, or null if there is none. */
export function gujaratList(answer: unknown, date: string): PublishedList | null {
  const day = (answer as { finaldata?: { ERRORS?: { ERROR?: string }[]; courtdata?: unknown[] }[] }).finaldata?.[0];
  const problem = day?.ERRORS?.[0]?.ERROR;
  if (problem && /NOT AVAILABLE/i.test(problem)) return null;
  if (!day?.courtdata) throw new Error('The Gujarat High Court page has changed and its lists were not found.');
  const listingdate = date.split('-').reverse().join('/');
  return {
    url: `${GUJARAT_PAGE}#causelist-${date}`,
    title: 'Complete list',
    date,
    form: {
      action: `${GUJARAT_PAGE}printBoardNew`,
      // As the page's own "Get causelist" button sends it: 5 is the complete list.
      fields: {
        coram: '', coramOrder: '', sidecode: '', listflag: '5', courtcode: '0', courtroom: 'undefined-undefined-undefined',
        listingdate, advocatecodeval: '', advocatenameval: '', ccinval: '', download_token: '',
      },
    },
  };
}

const send = ({ action, fields, headers }: Form): Promise<Response> =>
  courtFetch(action, { ...(headers && { headers }), ...(fields && { method: 'POST', body: new URLSearchParams(fields) }) });

/** The list's file. */
export const fetchList = (list: PublishedList): Promise<Response> => send(list.form ?? { action: list.url });

/** Between the parts of one list, to go easy on the court's website. */
const PART_PAUSE_MS = 250;

/** The answers that make up a list which is not a PDF. */
export async function fetchParts(parts: Form[]): Promise<string[]> {
  const answers: string[] = [];
  for (const part of parts) {
    if (answers.length > 0) await sleep(PART_PAUSE_MS);
    // Karnataka's links carry a code that changes at every visit, which would make each reading look new.
    answers.push((await (await send(part)).text()).replace(/href='javascript:[^']*'/g, ''));
  }
  return answers;
}

export const SOURCES: Record<string, Source> = {
  ...OPEN_COURTS,
  DELHI_HC: {
    page: DELHI_PAGE,
    parse: parseDelhi,
    async find(from) {
      const lists: PublishedList[] = [];
      for (let page = 0; page < DELHI_MAX_PAGES; page++) {
        const found = delhiLists(await (await courtFetch(`${DELHI_PAGE}?page=${page}`)).text());
        if (page === 0 && found.length === 0) throw new Error('The Delhi High Court page has changed and its lists were not found.');
        lists.push(...found.filter((l) => l.date >= from));
        if (found.length === 0 || found.some((l) => l.date < from)) break;
      }
      return lists;
    },
  },
  GUJARAT_HC: {
    page: GUJARAT_PAGE,
    parse: parseGujarat,
    async find(from) {
      const lists: PublishedList[] = [];
      for (let ahead = 0; ahead <= GUJARAT_DAYS_AHEAD; ahead++) {
        const date = addDays(from, ahead);
        const answer = await courtFetch(`${GUJARAT_PAGE}GetCauseListData`, {
          method: 'POST', body: new URLSearchParams({ listingdate: date.split('-').reverse().join('/') }),
        });
        const list = gujaratList(await answer.json(), date);
        if (list) lists.push(list);
      }
      return lists;
    },
  },
  SUPREME_COURT: {
    page: SC_PAGE,
    parse: parseSupremeCourt,
    async find(from) {
      const found = supremeCourtLists(await (await courtFetch(SC_PAGE)).text());
      if (found.length === 0) throw new Error('The Supreme Court page has changed and its lists were not found.');
      return found.filter((l) => l.date >= from);
    },
  },
};
