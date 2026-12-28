/**
 * Reads the items out of a court's cause-list PDF.
 *
 * Input is the positioned text from pdf-layout.ts: each court prints a table with fixed columns, so a piece of text belongs to
 * the column its x falls in, and an item runs from its number to the next one.
 *
 * Delhi prints advocates' email addresses and phone numbers under each item.
 * Only the names are kept.
 */

import { caseKeys, nameKey } from './case-number.ts';
import type { LayoutRow } from './pdf-layout.ts';

export interface ParsedEntry {
  itemNo: string;
  courtRoom: string;
  judges: string;
  stage: string;
  caseText: string;
  parties: string;
  remarks: string;
  page: number;
  caseKeys: string[];
  advocateKeys: string[];
}

type Column = 'item' | 'case' | 'party' | 'advocate' | 'other';

interface Draft {
  itemNo: string;
  courtRoom: string;
  judges: string;
  stage: string;
  page: number;
  text: Record<Exclude<Column, 'item'>, string[]>;
}

const MAX_REMARKS = 500;
const ITEM = /^(\d+[A-Z]?(?:\.\d+)?)\.?(?:\s+(.*))?$/;
const JUDGE = /JUSTICE|REGISTRAR|JUDGE/i;

const joined = (parts: string[]) => parts.join(' ').replace(/\s+/g, ' ').trim();
const rowText = (row: LayoutRow) => joined(row.cells.map((c) => c.text));

const newDraft = (itemNo: string, page: number, at: { courtRoom: string; judges: string[]; stage: string }): Draft => ({
  itemNo,
  page,
  courtRoom: at.courtRoom,
  judges: at.judges.join(', '),
  stage: at.stage,
  text: { case: [], party: [], advocate: [], other: [] },
});

/** The rightmost column starting at or before x (with a little slack for uneven text). */
function columnAt(x: number, starts: [Column, number][]): Column {
  let found: Column = starts[0]![0];
  for (const [name, start] of starts) if (x >= start - 6) found = name;
  return found;
}

const keysOf = (names: string[]) => [...new Set(names.map(nameKey).filter((k) => k.length > 2))];

// -----------------------------------------------------------------------------
// Delhi High Court
// -----------------------------------------------------------------------------

/** Names from "NAME(emails)(phone)(PETITIONER)", which wraps across lines anywhere. */
function contactNames(text: string): string[] {
  return [...text.matchAll(/([^()]+)\([^()]*\)\s*\([^()]*\)\s*\([^()]*\)/g)]
    .flatMap((m) => m[1]!.split(/,|\bAND\b/i))
    .map((name) => name.trim())
    .filter((name) => !/[@\d]/.test(name));
}

function delhiEntry(d: Draft): ParsedEntry | null {
  const caseText = joined(d.text.case).replace(/\(\s*disposed\s+off\s+case\s*\)/gi, ' ').replace(/\s+/g, ' ').trim();
  const keys = caseKeys(caseText);
  if (keys.length === 0) return null;

  const [names = '', contacts = ''] = joined(d.text.party).split(/OTHER DETAILS OF ADVOCATES\s*:?/i);
  const other = joined(d.text.other);
  // The rest of this column names other people's cases from the same FIR.
  const remarks = /Listing Remarks\s*:\s*(.*)/i.exec(other)?.[1] ?? '';
  return {
    itemNo: d.itemNo,
    courtRoom: d.courtRoom,
    judges: d.judges,
    stage: d.stage,
    caseText,
    parties: names.trim(),
    remarks: remarks.slice(0, MAX_REMARKS),
    page: d.page,
    caseKeys: keys,
    advocateKeys: keysOf([...joined(d.text.advocate).split(','), ...contactNames(contacts)]),
  };
}

export function parseDelhi(rows: LayoutRow[]): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  let columns: [Column, number][] | null = null;
  let draft: Draft | null = null;
  const at = { courtRoom: '', judges: [] as string[], stage: '' };

  const finish = () => {
    const entry = draft && delhiEntry(draft);
    if (entry) entries.push(entry);
    draft = null;
  };

  for (const row of rows) {
    const text = rowText(row);
    // The page's running header and its number.
    if (/^\d{2}\.\d{2}\.\d{4}\b.*CAUSE LIST/i.test(text) || (row.y < 60 && /^\d+$/.test(text))) continue;

    const court = /^COURT NO\.?\s*:?\s*(\S+)$/i.exec(text);
    if (court) {
      finish();
      columns = null;
      Object.assign(at, { courtRoom: court[1]!.replace(/^0+(?=\d)/, ''), judges: [], stage: '' });
      continue;
    }

    const starts = (label: RegExp) => row.cells.find((c) => label.test(c.text))?.x;
    const caseX = starts(/^CASE NUMBER$/i);
    const partyX = starts(/^PARTY NAME$/i);
    if (caseX !== undefined && partyX !== undefined) {
      finish();
      columns = [['item', 0], ['case', caseX], ['party', partyX]];
      const advocateX = starts(/^ADVOCATE NAME$/i);
      const otherX = starts(/^OTHER INFORMATION$/i);
      if (advocateX !== undefined) columns.push(['advocate', advocateX]);
      if (otherX !== undefined) columns.push(['other', otherX]);
      continue;
    }

    if (!columns) {
      if (at.courtRoom && JUDGE.test(text)) at.judges.push(text);
      continue;
    }

    const first = row.cells[0]!;
    let cells = row.cells;
    if (columnAt(first.x, columns) === 'item') {
      const item = ITEM.exec(first.text);
      if (!item) {
        // A heading across the table, or the "ITEM NUMBER" label.
        if (/^(ITEM|NUMBER)$/i.test(text)) continue;
        finish();
        at.stage = text;
        continue;
      }
      finish();
      draft = newDraft(item[1]!, row.page, at);
      cells = row.cells.slice(1);
    }
    if (!draft) continue;
    for (const cell of cells) {
      const column = columnAt(cell.x, columns);
      if (column !== 'item') (draft as Draft).text[column].push(cell.text);
    }
  }
  finish();
  return entries;
}

// -----------------------------------------------------------------------------
// Supreme Court
// -----------------------------------------------------------------------------

/** The Supreme Court's list has the same columns on every page. */
const SC_COLUMNS: [Column, number][] = [['item', 0], ['case', 69], ['party', 185], ['advocate', 426]];
const SC_COURT = /^(CHIEF JUSTICE.?S COURT|(?:REGISTRAR )?COURT NO\.?\s*:?\s*\d+)/i;

/** "GARIMA BAJAJ- 2433 [P-1], ..." gives the name and the AOR code. */
function scAdvocateKeys(text: string): string[] {
  const plain = text.replace(/\[[^\]]*\]/g, ' ').replace(/(?:PETITIONER|RESPONDENT)-IN-\s*PERSON/gi, ' ');
  const names: string[] = [];
  const rest = plain.replace(/([^,\d]+?)-\s*(\d{1,5})\b/g, (_all, name: string, code: string) => {
    names.push(name, `AOR ${code}`);
    return ',';
  });
  return keysOf([...names, ...rest.split(',')]);
}

function supremeCourtEntry(d: Draft): ParsedEntry | null {
  const caseText = joined(d.text.case).replace(/^Connected\s+/i, '');
  const keys = caseKeys(caseText);
  if (keys.length === 0) return null;

  // Petitioner, "Versus", respondent, then applications and notes.
  const lines = d.text.party;
  const versus = lines.findIndex((l) => /^Versus$/i.test(l));
  const note = lines.findIndex((l, i) => i > Math.max(versus, 0) && /^(IA\b|FOR |ONLY |\{|\[|LISTED |TO BE )/i.test(l));
  const end = note === -1 ? lines.length : note;
  return {
    itemNo: d.itemNo,
    courtRoom: d.courtRoom,
    judges: d.judges,
    stage: d.stage,
    caseText,
    parties: joined(lines.slice(0, end)),
    remarks: joined(lines.slice(end)).slice(0, MAX_REMARKS),
    page: d.page,
    caseKeys: keys,
    advocateKeys: scAdvocateKeys(joined(d.text.advocate)),
  };
}

export function parseSupremeCourt(rows: LayoutRow[]): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  let draft: Draft | null = null;
  const at = { courtRoom: '', judges: [] as string[], stage: '' };
  /** Between a court's name and its first item, where its judges are printed. */
  let heading = false;

  const finish = () => {
    const entry = draft && supremeCourtEntry(draft);
    if (entry) entries.push(entry);
    draft = null;
  };

  for (const row of rows) {
    const text = rowText(row);
    if (/^(DAILY|ADVANCE)\b.*CAUSE LIST/i.test(text) || /^SNo\./i.test(text)) continue;

    const court = SC_COURT.exec(text);
    if (court) {
      const room = court[1]!.replace(/\s*:\s*/, ' ').replace(/^COURT NO\.?\s*/i, '');
      // Every page repeats its court's name; only a new one ends the item.
      if (room !== at.courtRoom) {
        finish();
        Object.assign(at, { courtRoom: room, judges: [], stage: '' });
        heading = true;
      }
      continue;
    }

    const first = row.cells[0]!;
    const item = first.x < 63 ? ITEM.exec(first.text) : null;
    if (item) {
      finish();
      heading = false;
      draft = newDraft(item[1]!, row.page, at);
      for (const cell of row.cells.slice(1)) {
        const column = columnAt(cell.x, SC_COLUMNS);
        if (column !== 'item') draft.text[column].push(cell.text);
      }
      continue;
    }
    if (first.x < 63) {
      // "NEW DELHI", the date and the Registrar's name close the list.
      finish();
      continue;
    }

    if (heading && JUDGE.test(text) && !text.startsWith('[')) {
      at.judges.push(text);
      continue;
    }
    // Section headings are centred, so they start at none of the columns.
    const inColumn = SC_COLUMNS.some(([, start]) => Math.abs(first.x - start) <= 3);
    if (!inColumn) {
      finish();
      if (!/^\(TIME/i.test(text)) at.stage = text.replace(/^\[|\]$/g, '');
      continue;
    }
    if (!draft) continue;
    for (const cell of row.cells) {
      const column = columnAt(cell.x, SC_COLUMNS);
      if (column !== 'item') (draft as Draft).text[column].push(cell.text);
    }
  }
  finish();
  return entries;
}

// -----------------------------------------------------------------------------
// Gujarat High Court
// -----------------------------------------------------------------------------

/** Where the columns start on an unshifted page. Facing pages sit 30 points further right. */
const GUJARAT_COLUMNS: [Column, number][] = [['item', 0], ['case', 48], ['party', 185], ['advocate', 316], ['other', 447]];
/** Where "SNO" and "FIRST PAGE" start on an unshifted page. */
const GUJARAT_SNO = 24;
const GUJARAT_FIRST_PAGE = 267;
const GUJARAT_FOOTER = 30;

const GUJARAT_CASE = /^(?:[RF]\/)?[A-Z][A-Z.&()-]*\/\d+\/\d{4}/;
/** What the advocates' column says besides names. */
const NOT_A_NAME = /\b(?:SERVED|UNSERVED|NOTICE|RULE|COPY|EXPIRED|DECEASED|LITIGANT|HEIRS|REPRESTENTATIVES|DELETED|FILED|RECD|POLICE|THROUGH|PLEADER|PROSECUTOR|PP|FOR R)\b/i;

/**
 * Case keys of "R/CA/5818/2026 IN R/SCA/1915/2016 (CA/8781/2017)". A number
 * with neither R/ nor F/ before it, such as CA/1/2025, only counts the
 * applications inside one case, so by itself it names no case. In brackets it
 * is the number the case had before.
 */
const gujaratKeys = (text: string): string[] =>
  [...new Set([...text.matchAll(/(?:\b[RF]\/|\()[A-Z][A-Z.&()-]*\/\d+\/\d{4}/g)].flatMap((m) => caseKeys(m[0].replace('(', ''))))];

/** "MR MANAN A SHAH 1.1-1.6 RULE SERVED 2-3": each name ends with the parties it is for. */
const gujaratNames = (text: string): string[] =>
  text.replace(/\([A-Z\d]{1,6}\)/g, ' ').split(/\d[\d.,/\s-]*/).filter((part) => !NOT_A_NAME.test(part) && !/^\s*FOR\s*$/i.test(part));

export function parseGujarat(rows: LayoutRow[]): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  let draft: Draft | null = null;
  const at = { courtRoom: '', judges: [] as string[], stage: '' };
  let board = '';
  let roomKnown = false;
  /** contents: before a court. heading: its judges and room. table: its cases. */
  let part: 'contents' | 'heading' | 'table' = 'contents';
  let shift = 0;
  let item = '';
  /** The case column goes on to "LISTED 3 TIMES", which is not part of the number. */
  let caseDone = false;

  const finish = () => {
    if (!draft) return;
    const d = draft;
    draft = null;
    const caseText = joined(d.text.case);
    const keys = gujaratKeys(caseText);
    const advocateKeys = keysOf(gujaratNames(joined(d.text.advocate)));
    const main = entries.at(-1);
    if (keys.length === 0) {
      // An application in the case just above it, listed with that case.
      if (main && main.itemNo === d.itemNo && main.courtRoom === d.courtRoom) main.advocateKeys = [...new Set([...main.advocateKeys, ...advocateKeys])];
      return;
    }
    entries.push({
      itemNo: d.itemNo, courtRoom: d.courtRoom, judges: d.judges, stage: d.stage, caseText,
      parties: joined(d.text.party), remarks: joined(d.text.other).slice(0, MAX_REMARKS),
      page: d.page, caseKeys: keys, advocateKeys,
    });
  };

  for (const row of rows) {
    if (row.y < GUJARAT_FOOTER) continue;
    const text = rowText(row);

    if (text === 'FIRST PAGE') {
      finish();
      shift = row.cells[0]!.x - GUJARAT_FIRST_PAGE;
      Object.assign(at, { courtRoom: '', judges: [], stage: '' });
      board = '';
      roomKnown = false;
      part = 'heading';
      continue;
    }
    if (/^SNO CASE DETAILS/.test(text)) {
      shift = row.cells[0]!.x - GUJARAT_SNO;
      part = 'table';
      continue;
    }
    if (/^LIST DATE:.*CORAM:/.test(text) || part === 'contents') continue;

    if (part === 'heading') {
      const named = /^(.*?) BOARD\b.*COURT NO/.exec(text);
      if (named) {
        board = named[1] === 'DAILY' ? '' : `${named[1]!.charAt(0)}${named[1]!.slice(1).toLowerCase()} board`;
        const room = /COURT ROOM NO:?\s*(\d+)/.exec(text)?.[1];
        // The number after "COURT NO" is the registry's own, not a door anyone can find.
        at.courtRoom = room ? `Court Room ${room}` : (/CHAMBER NO\.?\s*\d+/.exec(text)?.[0].replace(/^CHAMBER NO\.?\s*/, 'Chamber ') ?? '');
        at.stage = board;
        roomKnown = true;
        at.judges = joined(at.judges).split(/\s+AND\s+(?=HON)/).filter(Boolean);
        continue;
      }
      // Sitting times are printed to the right of the judges.
      const left = joined(row.cells.filter((c) => c.x - shift < 390).map((c) => c.text));
      if (!roomKnown && !/^(HIGH COURT OF|IN THE\b.*\bCOURT OF$|$)/.test(left) && /^(?:[A-Z.\s()'-]|AND)+$/.test(left)) at.judges.push(left);
      continue;
    }

    const cells = row.cells.map((c) => ({ x: c.x - shift, text: c.text }));
    const first = cells[0]!;
    const second = cells[1];
    const starts = (c: { x: number; text: string } | undefined) => !!c && Math.abs(c.x - 48) <= 3 && GUJARAT_CASE.test(c.text);
    const numbered = first.x < 40 && /^\d+$/.test(first.text) && starts(second);
    // Another case under the same item: not one that follows "IN".
    const connected: boolean = starts(first) && (draft as Draft | null)?.text.case.at(-1) !== 'IN';
    if (numbered || connected) {
      finish();
      if (numbered) item = first.text;
      draft = newDraft(item, row.page, at);
      caseDone = false;
      if (numbered) cells.shift();
    } else if (first.x < 40) {
      // "Arising from same FIR", other people's cases, or the closing note.
      finish();
      continue;
    } else if (first.x > 100 && first.x < 440 && !/^\d/.test(first.text) && !GUJARAT_COLUMNS.some(([, x]) => Math.abs(first.x - x) <= 3)) {
      // Section headings are centred, so they start at none of the columns.
      if (/\bOn Leave\b/i.test(text)) continue;
      finish();
      at.stage = [board, text].filter(Boolean).join(': ');
      continue;
    }
    if (!draft) continue;

    if (cells.some((c) => c.text === 'LISTED' && Math.abs(c.x - 48) <= 3)) caseDone = true;
    for (const cell of cells) {
      const column = columnAt(cell.x, GUJARAT_COLUMNS);
      if (column === 'item' || (column === 'case' && caseDone)) continue;
      (draft as Draft).text[column].push(cell.text);
    }
  }
  finish();
  return entries;
}
