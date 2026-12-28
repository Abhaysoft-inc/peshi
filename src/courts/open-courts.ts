/** High Courts whose cause lists anyone can open: where each says which lists exist, and how to read them. */

import { parse } from 'node-html-parser';
import { addDays } from '../dates.ts';
import { courtFetch } from '../http.ts';
import { portalLists, portalPage } from './portal-lists.ts';
import type { PublishedList, Source } from './sources.ts';
import { parseTable, type Table } from './table-parser.ts';
import * as tables from './tables.ts';
import { parseKarnataka, parseMadhyaPradesh, parseTelangana } from './web-lists.ts';

/** Lists come out a working day or two ahead, so this spans a long weekend. */
const DAYS_AHEAD = 4;
const daysFrom = (from: string): string[] => Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => addDays(from, i));
/** "2026-12-28" as "28-12-2026". */
const dayFirst = (date: string, by = '-'): string => date.split('-').reverse().join(by);

const text = async (url: string, init?: RequestInit): Promise<string> => (await courtFetch(url, init)).text();
const post = (url: string, fields: Record<string, string>): Promise<string> => text(url, { method: 'POST', body: new URLSearchParams(fields) });
const reader = (table: Table) => (rows: Parameters<Source['parse']>[0]) => parseTable(rows, table);
const changed = (court: string): Error => new Error(`The ${court} page has changed and its lists were not found.`);

/** The day in a file's name: "causelist_28122026.pdf", "DT. 04-01-2027.pdf". */
export function dateInName(name: string): string | null {
  const m = /(?<!\d)(\d{2})[-_. ]?(\d{2})[-_. ]?(20\d{2})(?!\d)/.exec(name);
  return m && Number(m[2]) <= 12 ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** The PDFs a page links to whose names say the day, from `from` on. */
export function datedLinks(html: string, page: string, wanted: RegExp, from: string): { url: string; name: string; date: string }[] {
  const found = new Map<string, { url: string; name: string; date: string }>();
  for (const link of parse(html).querySelectorAll('a[href]')) {
    // Jammu writes its links with backslashes.
    const url = new URL(link.getAttribute('href')!.trim().replace(/\\/g, '/').replace(/^\/\/upload/, '/upload'), page).href;
    const name = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
    const date = dateInName(name);
    if (/\.pdf$/i.test(name) && wanted.test(name) && date && date >= from) found.set(url, { url, name, date });
  }
  return [...found.values()];
}

/** Chhattisgarh, Madras and Madurai run the same page. */
function sharedPage(base: string, place = ''): (from: string) => Promise<PublishedList[]> {
  const kinds = [['1', 'Daily list'], ['2', 'Supplementary list']] as const;
  return async (from) => {
    const lists = new Map<string, PublishedList>();
    for (const [kind, title] of kinds) {
      const days = JSON.parse(await text(`${base}api/getDate.php?toc=${kind}`)) as { doc: string }[];
      for (const date of new Set(days.map((d) => d.doc).filter((d) => d >= from))) {
        const answer = await post(`${base}courtlist.php`, { clistgroup: kind, ct_date: date });
        const file = /[\w-]+\.pdf/i.exec(answer)?.[0];
        const url = `${base}causelists/pdf/${file}`;
        // Madras gives the same file for both.
        if (file && !lists.has(url)) lists.set(url, { url, title: place ? `${title}, ${place}` : title, date });
      }
    }
    return [...lists.values()];
  };
}

const CALCUTTA_FILES = 'https://www.calcuttahighcourt.gov.in/downloads/old_cause_lists/';
const CALCUTTA_BENCHES = [['AS/cla', 'Appellate Side'], ['OS/cl', 'Original Side'], ['J/clj', 'Jalpaiguri'], ['PB/clpb', 'Port Blair']] as const;

const JAMMU = 'https://jkhighcourt.nic.in/';
const PUNJAB = 'https://livedb9010.phhc.gov.in/public/daily-causelist-pdf/';
const KERALA_PAGE = 'https://hckinfo.keralacourts.in/digicourt/Casedetailssearch/causelistsearch';
const MADRAS_LISTS = 'https://mhc.tn.gov.in/judis/clists/';
const KARNATAKA_LISTS = 'https://judiciary.karnataka.gov.in/causelistp_data.php';

/** Allahabad and Lucknow: a page of days, then one file for all of a day's courts. */
async function allahabadLists(host: string, code: string, place: string, from: string): Promise<PublishedList[]> {
  const days = await post(`${host}/causelist/input1${code}.jsp`, { listType: 'Z' });
  if (!/name="?listType/i.test(days)) throw changed('Allahabad High Court');
  const dates = [...days.matchAll(/<option value=["']?(\d{2})[-/](\d{2})[-/](\d{4})/g)].map((m) => `${m[3]}-${m[2]}-${m[1]}`);
  const lists: PublishedList[] = [];
  for (const date of new Set(dates.filter((d) => d >= from))) {
    const answer = await post(`${host}/causelist/viewlist${code}.jsp`, { courtNo: '-99', location: code, listType: 'Z', listDate: dayFirst(date, code === 'L' ? '/' : '-') });
    const url = /href=["']?([^"'\s>]+\.pdf)/i.exec(answer)?.[1];
    if (url) lists.push({ url: new URL(url, host).href, title: `Combined list, ${place}`, seat: place, date });
  }
  return lists;
}

const BOMBAY = 'https://bombayhighcourt.gov.in/bhc/';
const BOMBAY_SEATS = [['B', 'Mumbai'], ['N', 'Nagpur'], ['A', 'Aurangabad'], ['G', 'Goa'], ['K', 'Kolhapur']] as const;

/** Bombay's page keeps the chosen seat for the visit, then joins a day's lists into one file. */
async function bombayLists(from: string): Promise<PublishedList[]> {
  const page = `${BOMBAY}causelistFinal`;
  const lists: PublishedList[] = [];
  for (const [seat, place] of BOMBAY_SEATS) {
    const cookies = new Map<string, string>();
    const visit = async (url: string, init: RequestInit = {}, allowed: number[] = []): Promise<Response> => {
      const res = await courtFetch(url, { ...init, headers: { ...init.headers as Record<string, string>, cookie: [...cookies.values()].join('; ') } }, allowed);
      for (const cookie of res.headers.getSetCookie()) cookies.set(cookie.split('=')[0]!, cookie.split(';')[0]!);
      return res;
    };
    await (await visit(page)).text();
    await visit(`${BOMBAY}bench/change?bench=${seat}`, { redirect: 'manual' }, [301, 302, 303]);
    const form = parse(await (await visit(page)).text()).querySelector('form.pdfcauselist_form');
    const fields = Object.fromEntries((form?.querySelectorAll('input[type="hidden"]') ?? []).map((i) => [i.getAttribute('name') ?? '', i.getAttribute('value') ?? '']));
    if (fields.m_juris !== seat || !fields._token) throw changed('Bombay High Court');
    for (const date of daysFrom(from)) {
      const answer = await (await visit(`${BOMBAY}causelist/get-data`, {
        method: 'POST', headers: { referer: page, 'x-csrf-token': fields._token, 'x-requested-with': 'XMLHttpRequest', accept: 'application/json' },
        body: new URLSearchParams({ ...fields, m_causedt: dayFirst(date) }),
      })).json() as { page?: string };
      // The first form is "Entire Causelist"; the others are one bench's each.
      const entire = parse(answer.page ?? '').querySelector('form');
      if (!entire || !/Entire Causelist/i.test(entire.text)) continue;
      const sent = entire.querySelectorAll('input[type="hidden"]').map((i): [string, string] => [i.getAttribute('name') ?? '', i.getAttribute('value') ?? '']);
      lists.push({
        url: `${page}#${place}-${date}`, title: `Entire cause list, ${place}`, seat: place, date,
        form: { action: entire.getAttribute('action')!, fields: sent, headers: { referer: page, cookie: [...cookies.values()].join('; ') } },
      });
    }
  }
  return lists;
}

const TELANGANA = 'https://causelist.tshc.gov.in/';

/** Telangana has a page for each court room; a day is kept as one list. */
async function telanganaLists(from: string): Promise<PublishedList[]> {
  const page = `${TELANGANA}showDailyCauseList`;
  const options = (html: string) => parse(html).querySelectorAll('select option').map((o) => o.getAttribute('value') ?? '');
  const days = options(await text(page)).filter((d) => dateInName(d));
  if (days.length === 0) throw changed('Telangana High Court');
  const lists: PublishedList[] = [];
  for (const day of days) {
    const date = dateInName(day)!;
    if (date < from) continue;
    // It remembers the chosen day in a cookie, then redirects to the day's court rooms.
    const chosen = await courtFetch(`${TELANGANA}courtCauseList`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ hiddenInput: day, selectedDate: day }) }, [302]);
    const html = await text(`${TELANGANA}courtCauseList`, { headers: { cookie: chosen.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') } });
    const rooms = options(html).filter((room) => /^COURT NO/i.test(room));
    if (!html.includes(`value="${day}"`) || rooms.length === 0) throw changed('Telangana High Court');
    lists.push({
      url: `${page}#${date}`, title: 'Daily list', date,
      parts: rooms.map((court) => ({ action: `${TELANGANA}courtWiseView`, fields: { listDate: day, court } })),
    });
  }
  return lists;
}

/** Courts read from the High Courts' shared page: their number there, and which seats it opens. */
const portal = (state: number, name: string, table: Table, seats: Parameters<typeof portalLists>[2] = [[1, '']]): Source => ({
  portal: true, page: portalPage(state, seats[0]![0], name), parse: reader(table), find: portalLists(state, name, seats),
});

export const OPEN_COURTS: Record<string, Source> = {
  BOMBAY_HC: { page: `${BOMBAY}causelistFinal`, parse: reader(tables.BOMBAY), find: bombayLists },
  TELANGANA_HC: { page: `${TELANGANA}showDailyCauseList`, parse: () => [], parseParts: parseTelangana, find: telanganaLists },
  MANIPUR_HC: portal(25, 'Manipur', tables.MANIPUR),
  MEGHALAYA_HC: portal(21, 'Meghalaya', tables.MEGHALAYA),
  PATNA_HC: portal(8, 'Patna', tables.PATNA),
  // The portal names Jodhpur's lists too, but none of them opens.
  RAJASTHAN_HC: portal(9, 'Rajasthan', tables.RAJASTHAN, [[1, 'Jaipur']]),
  TRIPURA_HC: portal(20, 'Tripura', tables.TRIPURA),
  ALLAHABAD_HC: {
    page: 'https://www.allahabadhighcourt.in/causelist/indexA.html',
    parse: (rows) => parseTable(rows, rows.some((r) => r.cells.some((c) => /^Court No\.->/.test(c.text))) ? tables.LUCKNOW : tables.ALLAHABAD),
    find: async (from) => [
      ...await allahabadLists('https://www.allahabadhighcourt.in', 'A', 'Allahabad', from),
      ...await allahabadLists('https://hclko.allahabadhighcourt.in', 'L', 'Lucknow', from),
    ],
  },
  ANDHRA_PRADESH_HC: {
    page: 'https://aphc.gov.in/',
    parse: reader(tables.ANDHRA),
    // One address whose file is replaced every day.
    find: async () => [{ url: 'https://aphc.gov.in/Hcdbs/upload/apclist.pdf', title: 'Daily list', date: '' }],
  },
  CALCUTTA_HC: {
    page: 'https://www.calcuttahighcourt.gov.in/Causelist',
    parse: reader(tables.CALCUTTA),
    // Its page works out the same addresses, and asks which exist.
    async find(from) {
      const tries = daysFrom(from).flatMap((date) => CALCUTTA_BENCHES.flatMap(([file, bench]) => [['', 'Daily list'], ['supplementary/', 'Supplementary list']].map(([folder, title]) => ({
        url: `${CALCUTTA_FILES}${folder}${file}${dayFirst(date, '')}.pdf`, title: `${title}, ${bench}`, seat: bench!.includes('Side') ? 'Kolkata' : bench!, date,
      }))));
      const lists: PublishedList[] = [];
      for (let i = 0; i < tries.length; i += 4) {
        const there = await Promise.all(tries.slice(i, i + 4).map(({ url }) => courtFetch(url, { method: 'HEAD' }, [404]).then((r) => r.ok)));
        lists.push(...tries.slice(i, i + 4).filter((_, n) => there[n]));
      }
      return lists;
    },
  },
  CHHATTISGARH_HC: {
    page: 'https://highcourt.cg.gov.in/clists/',
    parse: reader(tables.CHHATTISGARH),
    find: sharedPage('https://highcourt.cg.gov.in/clists/'),
  },
  GAUHATI_HC: {
    portal: true,
    page: 'https://ghconline.gov.in/index.php/consolidated-cause-list/',
    parse: reader(tables.GAUHATI),
    async find(from) {
      const page = OPEN_COURTS.GAUHATI_HC!.page;
      const html = await text(page);
      if (!html.includes('/NewCList/')) throw changed('Gauhati High Court');
      const kinds: Record<string, string> = { dl: 'Daily list', sl: 'Supplementary list', lz: 'Lawazima list' };
      const own = datedLinks(html, page, /^(?:dl|sl|lz)-/i, from).map(({ url, name, date }) => ({ url, title: `${kinds[name.slice(0, 2).toLowerCase()]!}, Guwahati`, seat: 'Guwahati', date }));
      try {
        return [...own, ...await portalLists(6, 'Gauhati', [[2, 'Kohima'], [3, 'Aizawl'], [4, 'Itanagar']])(from)];
      } catch (err) {
        // Guwahati's own lists are still good.
        return [...own, { url: portalPage(6, 2, 'Gauhati'), title: 'Kohima, Aizawl and Itanagar', date: from, problem: err instanceof Error ? err.message : String(err) }];
      }
    },
  },
  JAMMU_KASHMIR_LADAKH_HC: {
    page: `${JAMMU}causelistj.php`,
    parse: reader(tables.JAMMU_KASHMIR),
    async find(from) {
      const lists: PublishedList[] = [];
      for (const [file, bench] of [['causelistj.php', 'Jammu'], ['causelistk.php', 'Srinagar'], ['causelistl.php', 'Ladakh']]) {
        const html = await text(JAMMU + file);
        if (!/causelist/i.test(html)) throw changed('Jammu & Kashmir High Court');
        for (const { url, name, date } of datedLinks(html, JAMMU, /^(?:cause|sup)/i, from)) {
          lists.push({ url, title: `${/sup/i.test(name) ? 'Supplementary' : 'Daily'} list, ${bench}`, ...(bench !== 'Ladakh' && { seat: bench! }), date });
        }
      }
      return lists;
    },
  },
  JHARKHAND_HC: {
    page: 'https://jharkhandhighcourt.nic.in/entire_causelist',
    parse: reader(tables.JHARKHAND),
    async find(from) {
      const page = OPEN_COURTS.JHARKHAND_HC!.page;
      const html = await text(page);
      if (!/CAUSELIST/.test(html)) throw changed('Jharkhand High Court');
      return datedLinks(html, page, /cause\s*_?list/i, from).map(({ url, name, date }) => ({
        url, title: /^DAILY/i.test(name) ? 'Daily list' : name.replace(/[_ ]*(?:DT\.?)?\s*\d{2}-?\d{2}-?\d{4}.*$/i, '').replace(/_/g, ' '), date,
      }));
    },
  },
  KARNATAKA_HC: {
    page: 'https://judiciary.karnataka.gov.in/causelistSearch.php',
    parse: () => [],
    parseParts: parseKarnataka,
    // Each court hall's list is a page of its own; a bench's day is kept as one list.
    async find(from) {
      const lists: PublishedList[] = [];
      for (const [bench, place] of [['B', 'Bengaluru'], ['D', 'Dharwad'], ['K', 'Kalaburagi']] as const) {
        const html = await post(KARNATAKA_LISTS, { data: bench, flg: '1', pub_arr: '' });
        if (!/table-head/.test(html)) throw changed('Karnataka High Court');
        const days = new Map<string, PublishedList>();
        for (const row of parse(html).querySelectorAll('tr')) {
          const date = dateInName(row.querySelector('td')?.text.trim() ?? '');
          const code = /getcausedata\('([^']+)'/.exec(row.innerHTML)?.[1];
          if (!date || !code || date < from) continue;
          const list = days.get(date) ?? { url: `${OPEN_COURTS.KARNATAKA_HC!.page}#${place}-${date}`, title: `Daily list, ${place}`, date, parts: [] };
          list.parts!.push({ action: KARNATAKA_LISTS, fields: { data: code, flg: '2' } });
          days.set(date, list);
        }
        lists.push(...days.values());
      }
      return lists;
    },
  },
  KERALA_HC: {
    page: KERALA_PAGE,
    parse: reader(tables.KERALA),
    async find(from) {
      const visit = await courtFetch(KERALA_PAGE);
      const cookie = visit.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      const lists: PublishedList[] = [];
      for (const date of daysFrom(from)) {
        const [year, month, day] = date.split('-');
        const answer = await text('https://hckinfo.keralacourts.in/digicourt/index.php/Casedetailssearch/clistbyDate', {
          method: 'POST', headers: { cookie, 'x-requested-with': 'XMLHttpRequest' }, body: new URLSearchParams({ clist_date: `${month}/${day}/${year}` }),
        });
        // The weekly list repeats the daily ones.
        const daily = parse(answer).querySelectorAll('a[href*="/viewentirelist/"]').filter((a) => /\(Daily\)/i.test(a.text)).map((a) => a.getAttribute('href')!.trim());
        // A corrected list is added beside the first. The time is in the file's name, which the address ends with in base64.
        const time = (url: string) => /(\d{6})\.pdf$/.exec(Buffer.from(decodeURIComponent(url.split('/').at(-1)!), 'base64').toString())?.[1] ?? '';
        const [latest] = daily.sort((a, b) => time(b).localeCompare(time(a)));
        if (latest) lists.push({ url: latest, title: 'Complete list', date });
      }
      return lists;
    },
  },
  MADHYA_PRADESH_HC: {
    page: 'https://mphc.gov.in/causelist',
    parse: () => [],
    parseParts: parseMadhyaPradesh,
    async find(from) {
      const lists: PublishedList[] = [];
      for (const date of daysFrom(from)) {
        for (const [branch, place] of [['1', 'Jabalpur'], ['2', 'Indore'], ['3', 'Gwalior']]) {
          const parts = [['M', 'S'], ['M', 'D'], ['F', 'S'], ['F', 'D']].map(([head, bench]) => ({
            action: `https://mphc.gov.in/causelist-by-judge?branch=${branch}&judgeID=0&date=${date}&mainHead=${head}&bench=${bench}${head === 'F' ? `&from_date=${date}&to_date=${date}` : ''}`,
          }));
          // A day with no single-bench motion list has none of the others.
          const { data } = await (await courtFetch(parts[0]!.action)).json() as { data?: unknown[] };
          if (data && data.length > 0) lists.push({ url: `${OPEN_COURTS.MADHYA_PRADESH_HC!.page}#${place}-${date}`, title: `Daily list, ${place}`, date, parts });
        }
      }
      return lists;
    },
  },
  MADRAS_HC: {
    page: `${MADRAS_LISTS}clists-madras/`,
    parse: reader(tables.MADRAS),
    find: async (from) => [
      ...await sharedPage(`${MADRAS_LISTS}clists-madras/`, 'Chennai')(from),
      ...await sharedPage(`${MADRAS_LISTS}clists-madurai/`, 'Madurai')(from),
    ],
  },
  ORISSA_HC: {
    page: 'https://www.orissahighcourt.nic.in/cause-list/',
    parse: reader(tables.ORISSA),
    async find() {
      const lists: PublishedList[] = [];
      const rows = parse(await text(OPEN_COURTS.ORISSA_HC!.page)).querySelectorAll('tr');
      if (!rows.some((r) => r.querySelector('a[href*="/cause-list-pdf-view/"]'))) throw changed('Orissa High Court');
      for (const row of rows) {
        const view = row.querySelector('a[href*="/cause-list-pdf-view/"]')?.getAttribute('href');
        const title = row.querySelector('td')?.text.trim() ?? '';
        if (!view || /notice|weekly/i.test(title)) continue; // The weekly list gives no day for each case.
        const url = /(?:data|src|href)="([^"]+\/uploads\/cause_list\/[^"]+\.pdf)/i.exec(await text(view))?.[1];
        if (url) lists.push({ url: new URL(url, view).href, title, date: '' });
      }
      return lists;
    },
  },
  PUNJAB_HARYANA_HC: {
    page: 'https://highcourtchd.gov.in/?mod=causelist',
    parse: reader(tables.PUNJAB_HARYANA),
    async find(from) {
      const names = new Map((await (await courtFetch(`${PUNJAB}list-types`)).json() as { code: string; description: string }[]).map((t) => [t.code, t.description]));
      const lists: PublishedList[] = [];
      for (const date of daysFrom(from)) {
        const kinds = await (await courtFetch(`${PUNJAB}list?cl_date=${date}`)).json() as { list_type: string; main_suppl: string }[];
        // The complete list holds all the others.
        const complete = kinds.filter((k) => k.list_type === 'C');
        for (const { list_type: kind, main_suppl: part } of complete.length > 0 ? complete : kinds) {
          const name = (names.get(kind) ?? kind).toLowerCase();
          lists.push({ url: `${PUNJAB}${date}/${kind}/${part}`, title: `${name[0]!.toUpperCase()}${name.slice(1)}${part === 'S' ? ' (supplementary)' : ''}`, date });
        }
      }
      return lists;
    },
  },
  SIKKIM_HC: {
    page: 'https://hcs.gov.in/hcs/cause-list',
    parse: reader(tables.SIKKIM),
    async find() {
      const page = OPEN_COURTS.SIKKIM_HC!.page;
      const links = parse(await text(page)).querySelectorAll('a[href*="Cause%20List/"]');
      if (links.length === 0) throw changed('Sikkim High Court');
      return links.map((a) => ({ url: new URL(a.getAttribute('href')!, page).href, title: 'Cause list', date: '' }));
    },
  },
  UTTARAKHAND_HC: {
    page: 'https://ehcr.uk.gov.in/uk_causelist/',
    parse: reader(tables.UTTARAKHAND),
    async find(from) {
      const page = OPEN_COURTS.UTTARAKHAND_HC!.page;
      const lists: PublishedList[] = [];
      for (const date of daysFrom(from)) {
        const { data } = JSON.parse(await post(`${page}view_causelist_ajax.php`, { rad_val: 'a', cause_date: date })) as { data?: string };
        for (const row of parse(data ?? '').querySelectorAll('tr')) {
          const href = row.querySelector('a[href$=".pdf"]')?.getAttribute('href');
          const title = row.querySelectorAll('td')[1]?.innerHTML.split(/<br/i)[0]!.replace(/<[^>]*>/g, '').trim() ?? '';
          if (href) lists.push({ url: new URL(href, page).href, title: title ? title[0] + title.slice(1).toLowerCase() : 'Cause list', date });
        }
      }
      return lists;
    },
  },
};
