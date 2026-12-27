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
