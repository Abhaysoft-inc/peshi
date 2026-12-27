/** Where each court publishes its cause lists, and how to read them. */

import { parse } from 'node-html-parser';
import { fromDayFirst } from '../dates.ts';
import { courtFetch } from '../http.ts';
import { parseDelhi, parseSupremeCourt, type ParsedEntry } from './parsers.ts';
import type { LayoutRow } from './pdf-layout.ts';

export interface PublishedList {
  url: string;
  title: string;
  /** The day the matters are listed, "YYYY-MM-DD". */
  date: string;
}

export interface Source {
  /** The court's own cause-list page, for the person to check. */
  page: string;
  /** Lists for `from` and later. */
  find(from: string): Promise<PublishedList[]>;
  parse(rows: LayoutRow[]): ParsedEntry[];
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

export const SOURCES: Record<string, Source> = {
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
