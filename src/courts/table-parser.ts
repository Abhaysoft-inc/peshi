/**
 * Reads the cause lists that share one shape: a bench's heading, then a table
 * whose rows start with an item number and a case number.
 *
 * What differs between courts (where columns start, how a bench is headed, what
 * is printed under a case) is a small Table for each, in tables.ts.
 */

import { caseKeys, nameKey } from './case-number.ts';
import type { ParsedEntry } from './parsers.ts';
import type { LayoutRow } from './pdf-layout.ts';

/** Where the columns start. Some courts give each side's advocates a column. */
export type Columns = readonly [caseX: number, partyX: number, advocateX: number, secondAdvocateX?: number, afterX?: number];

export interface Table {
  /** A list may use several layouts; the item's own row tells which. */
  columns: readonly Columns[];
  /** Its columns move from bench to bench, so they are measured on the list itself. For PDFs that keep a cell's text in one piece. */
  measure?: boolean;
  /** Item numbers start left of this. */
  itemBefore: number;
  /** The row that starts a bench's heading. Nothing before the first one is read. */
  heading: RegExp;
  /** Finds the court room in the heading: its first group with anything in it. */
  room: RegExp;
  /** Finds the court's number at the top of a bench's later pages, where the heading gives only the bench. */
  pageRoom?: RegExp;
  /** The heading names each judge before the room, so its later rows match `heading` too. */
  judgesFirst?: boolean;
  /** A narrow column between the item and the case that is not kept: where it starts and ends. */
  ignore?: readonly [from: number, to: number];
  /** Section names cannot be told apart from the notes around them, so none is kept. */
  noStage?: boolean;
  /** What is in brackets under a case number describes it, and is not part of its type. */
  bracketNotes?: boolean;
  /** Rows to pass over: running headers and footers. */
  skip?: RegExp;
  /** Rows lower than this are the page's footer. */
  footer?: number;
  /** A line that starts a case's notes, which run across the columns. */
  note?: RegExp;
  /** In the case column, what ends the case number and starts remarks about it. */
  remark?: RegExp;
  /** A section's heading, where it starts in line with a column. */
  section?: RegExp;
  /** Under an application, a line naming the case it is made in: its first group. */
  mainCase?: RegExp;
  /** After remarks, a line that is a case number again. */
  resume?: RegExp;
}

const MAX_REMARKS = 500;
/** "wt3" is item 3, heard with the one before it. */
const ITEM = /^\(?(?:wt)?(\d{1,4}(?:\.\d{1,3}|\(\d{1,3}\))?[A-Z]?)\s*[.)]*(?:\s*With)?$/i;
/** An item number and its case printed as one piece of text. */
const ITEM_AND_CASE = /^(\d{1,4}(?:\.\d{1,3})?)[.)]?\s+([A-Z].*)$/;
const NUMBER = String.raw`[/\s(-]\s*\d{1,7}\s*/\s*(?:19|20)\d{2}(?!\d)`;
/** "W.P.(C)/123/2026", "WP(C) 123/2026" or "CRM (A)/4392/2026", at the start of a line. */
const CASE = new RegExp(String.raw`^[A-Z][A-Z.()&\s/-]*?${NUMBER}`, 'i');
const CONNECTED = new RegExp(String.raw`^WITH$|^(?:WITH|IN|in|AND|&)\b.*${NUMBER}`);
const JUDGE = /JUSTICE|\bREGISTRAR\b|\bJ\.$/i;
const NOT_JUDGE = /^CHIEF JUSTICE\.?$|AUTHORITY|SHALL|MATTER|DETERMINATION|COMPRISING|LORDSHIP|COURT OF|BEFORE|WILL|ITEM|LIST/i;
const VERSUS = /^(?:V\/?S\.?|VERSUS)$/i;
/** Counts the applications inside one case, so by itself it names no case. */
const APPLICATION = /^(?:IA|GA|CAN|CRAN)\//;

/** Some courts number their registrar's room 99 or 999. */
export const roomNumber = (room: string): string => (/^99+$/.test(room) ? 'Registrar' : room);

const joined = (parts: string[]) => parts.join(' ').replace(/\s+/g, ' ').trim();

interface Draft {
  itemNo: string;
  page: number;
  case: string[];
  party: string[];
  advocates: [string[], string[]];
  notes: string[];
  /** Where text goes now: the columns, or notes across them. */
  inNotes: boolean;
  /** The case number is complete; the rest of its column is remarks. */
  caseDone: boolean;
}

export function advocateKeys(columns: string[][]): string[] {
  const keys = new Set<string>();
  for (const lines of columns) {
    // A name may wrap on to the next line, so each pair of lines is tried too.
    const texts = [...lines, ...lines.slice(1).map((line, i) => `${lines[i]} ${line}`)];
    for (const text of texts) {
      const names = text.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\bM\/S\b\.?/gi, ',').split(/[,;/]|\bAND\b|\bFOR\b(?: (?:PET|RES|CAVEAT)\w*)?|^(?:PET|RES)\b|\d+/i);
      for (const name of names) {
        const key = nameKey(name);
        if (key.length > 4) keys.add(key);
      }
    }
  }
  return [...keys];
}

/** A line that starts at none of the columns: a section's heading. */
function isCentred({ x, text }: { x: number; text: string }, [caseX, partyX, advocateX]: Columns, inNotes: boolean): boolean {
  if (VERSUS.test(text)) return false;
  return (x > partyX + 8 && x < advocateX - 8) || (!inNotes && x > caseX + 25 && x < partyX - 5);
}

/** Every layout a list uses, from its complete item rows: item, case, party, advocates. Commonest first. */
function measureColumns(rows: LayoutRow[], table: Table): readonly Columns[] {
  const [from, to] = table.ignore ?? [0, 0];
  const caseXs = table.columns.map(([caseX]) => caseX);
  const seen = new Map<string, { columns: Columns; count: number }>();
  for (const row of rows) {
    const [item, ...rest] = row.cells.filter((c) => c.x < from || c.x >= to);
    if (!item || item.x >= table.itemBefore || !ITEM.test(item.text)) continue;
    const start = rest[0];
    if (!start || !caseXs.some((x) => Math.abs(start.x - x) <= 8)) continue;
    // The number may be a second piece of text beside its type.
    const after = rest.slice(1).filter((c) => c.x > start.x + 60);
    const sides = after.length - 1; // One column of advocates, or one for each side.
    if ((sides !== 1 && sides !== 2) || after[1]!.x - after[0]!.x < 100 || (sides === 2 && after[2]!.x - after[1]!.x < 80)) continue;
    if (!table.columns.some((c) => (c.length > 3 ? 2 : 1) === sides)) continue;
    const columns: Columns = sides === 2 ? [start.x, after[0]!.x, after[1]!.x, after[2]!.x] : [start.x, after[0]!.x, after[1]!.x];
    const key = columns.join();
    const known = seen.get(key);
    if (known) known.count++;
    else seen.set(key, { columns, count: 1 });
  }
  const measured = [...seen.values()].sort((a, b) => b.count - a.count).map((s) => s.columns);
  return [...measured, ...table.columns];
}

/** The layout an item's row fits best, if it fits any. */
function layoutOf(cells: { x: number }[], layouts: readonly Columns[]): Columns | undefined {
  const off = (x: number) => Math.min(...cells.map((c) => Math.abs(c.x - x)));
  let best: { layout: Columns; distance: number } | undefined;
  for (const layout of layouts) {
    const [caseX, partyX, advocateX] = layout;
    if (Math.abs(cells[0]!.x - caseX) > 5 || off(partyX) > 3) continue;
    // The advocates' cell can be empty, so being far from it counts only so much.
    const distance = Math.abs(cells[0]!.x - caseX) + off(partyX) + Math.min(off(advocateX), 20);
    if (!best || distance < best.distance) best = { layout, distance };
  }
  return best?.layout;
}

/** Some courts print an item's number a little above its case. */
function joinItemRows(rows: LayoutRow[], table: Table): LayoutRow[] {
  const joinedRows: LayoutRow[] = [];
  for (const row of rows) {
    const above = joinedRows.at(-1);
    const lone = above?.cells.length === 1 && above.page === row.page && above.y - row.y <= 8 && above.cells[0]!.x < table.itemBefore && ITEM.test(above.cells[0]!.text);
    if (lone && table.columns.some(([caseX]) => Math.abs(row.cells[0]!.x - caseX) <= 5)) {
      joinedRows[joinedRows.length - 1] = { ...row, cells: [above.cells[0]!, ...row.cells] };
    } else joinedRows.push(row);
  }
  return joinedRows;
}

export function parseTable(rows: LayoutRow[], table: Table): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  const at = { courtRoom: '', judges: [] as string[], stage: '' };
  const layouts = table.measure ? measureColumns(rows, table) : table.columns;
  let columns = layouts[0]!;
  let headingPage = 0;
  /** Where the current bench's entries start. */
  let bench = 0;
  let draft: Draft | null = null;
  let part: 'before' | 'heading' | 'table' = 'before';

  const finish = () => {
    if (!draft) return;
    const d = draft;
    draft = null;
    const caseText = joined(d.case).replace(/\(INCOMPLETE\)\s*/i, '');
    const all = caseKeys(table.bracketNotes ? caseText.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ' ') : caseText);
    if (all.length === 0) return;
    const cases = all.filter((key) => !APPLICATION.test(key));
    entries.push({
      itemNo: d.itemNo, courtRoom: at.courtRoom, judges: at.judges.join(', '), stage: table.noStage ? '' : at.stage, caseText,
      parties: joined(d.party), remarks: joined(d.notes).slice(0, MAX_REMARKS), page: d.page,
      caseKeys: cases.length > 0 ? cases : all, advocateKeys: advocateKeys(d.advocates),
    });
  };

  for (const row of joinItemRows(rows, table)) {
    if (row.y < (table.footer ?? 0)) continue;
    const text = joined(row.cells.map((c) => c.text));
    const pageRoom = part === 'table' ? table.pageRoom?.exec(text)?.[1] : undefined;
    if (pageRoom && at.courtRoom !== pageRoom) {
      at.courtRoom = pageRoom;
      for (const entry of entries.slice(bench)) entry.courtRoom = pageRoom;
    }
    if (table.skip?.test(text)) continue;

    const headed = table.heading.test(text);
    if (headed && !(table.judgesFirst && part === 'heading' && row.page === headingPage)) {
      finish();
      Object.assign(at, { courtRoom: '', judges: [], stage: '' });
      part = 'heading';
      headingPage = row.page;
      bench = entries.length;
    }
    if (part === 'before') continue;
    if (part === 'heading') {
      const room = table.room.exec(text);
      if (room) at.courtRoom = roomNumber(joined([room.slice(1).find(Boolean) ?? '']).replace(/^0+(?=\d)|^\W+$/, ''));
      if (room || (headed && !table.judgesFirst)) continue;
    }

    let cells = row.cells;
    if (table.ignore) {
      const [from, to] = table.ignore;
      const kept = cells.filter((c) => c.x < from || c.x >= to);
      if (part === 'table' || (kept.length < cells.length && ITEM.test(cells[0]!.text))) cells = kept;
      if (cells.length === 0) continue;
    }
    const printed = cells.length;
    const joint = cells[0]!.x < table.itemBefore ? ITEM_AND_CASE.exec(cells[0]!.text) : null;
    if (joint && CASE.test(joint[2]!)) {
      cells = [{ x: cells[0]!.x, text: joint[1]! }, { x: columns[0], text: joint[2]! }, ...cells.slice(1)];
    }
    const item = cells[0]!.x < table.itemBefore ? ITEM.exec(cells[0]!.text) : null;
    const second = cells[1];
    if (item && second) {
      const rest = cells.slice(1);
      const layout = layoutOf(rest, layouts) ?? columns;
      const caseCell = joined(rest.filter((c) => c.x < layout[1] - 4).map((c) => c.text));
      // A long case number wraps, so a case and a party in their places are enough.
      const inPlace = /^\(?[A-Z\d]/i.test(caseCell) && rest.some((c) => Math.abs(c.x - layout[1]) <= 3);
      if (Math.abs(second.x - layout[0]) <= 5 && (inPlace || CASE.test(caseCell))) {
        finish();
        part = 'table';
        columns = layout;
        draft = { itemNo: item[1]!, page: row.page, case: [], party: [], advocates: [[], []], notes: [], inNotes: false, caseDone: false };
        cells = rest;
      }
    }

    if (part === 'heading') {
      if (JUDGE.test(text) && !NOT_JUDGE.test(text) && !text.endsWith(']') && text.length < 110) at.judges.push(text.replace(/^AND\s+|\s*,$|\s+\d{1,2}:\d{2}\s*[AP]M\b.*$/gi, ''));
      // The last short line before the first item names the section.
      else if ((table.section?.test(text) || isCentred(cells[0]!, columns, false)) && text.length < 70 && text.length > 2 && !/[;,:]$|^\W+$|^AND$|HTTP|\bAT \d|\bMODE\b/i.test(text)) at.stage = text.replace(/^[-[\s]+|[-\]\s]+$/g, '');
      continue;
    }
    const current = draft as Draft | null;
    const startsNote = !!current && !!table.note?.test(text);
    if (!startsNote && cells.length === printed && (table.section?.test(text) || isCentred(cells[0]!, columns, current?.inNotes ?? false))) {
      finish();
      if (text.length > 2) at.stage = text.replace(/^[-[\s]+|[-\]\s]+$/g, '');
      continue;
    }
    if (!current) continue;
    const mainCase = table.mainCase?.exec(text)?.[1];
    if (mainCase) {
      current.case.push(`In ${mainCase}`);
      continue;
    }
    if (startsNote) current.inNotes = true;
    if (current.inNotes) {
      current.notes.push(text);
      continue;
    }

    const [, partyX, advocateX, secondX = Infinity, afterX = Infinity] = columns;
    const within = (from: number, to: number) => joined(cells.filter((c) => c.x >= from - 4 && c.x < to - 4).map((c) => c.text));
    const caseLine = within(-Infinity, partyX);
    if (caseLine) {
      if (current.case.length > 0 && table.remark?.test(caseLine)) current.caseDone = true;
      else if (CONNECTED.test(caseLine) || table.resume?.test(caseLine)) current.caseDone = false;
      (current.caseDone ? current.notes : current.case).push(caseLine);
    }
    const party = within(partyX, advocateX);
    if (party) current.party.push(party);
    const [one, two] = [within(advocateX, secondX), within(secondX, afterX)];
    if (one) current.advocates[0].push(one);
    if (two) current.advocates[1].push(two);
  }
  finish();
  return entries;
}
