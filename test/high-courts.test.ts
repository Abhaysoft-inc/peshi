/** The readers for the High Courts that share the table layouts, and what surrounds them. People are invented. */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storeList } from '../src/cause-lists.ts';
import { caseKeys } from '../src/courts/case-number.ts';
import { asPrinted, COURTS, courtById, seatKey } from '../src/courts/courts.ts';
import { dateInName, datedLinks } from '../src/courts/open-courts.ts';
import type { LayoutRow } from '../src/courts/pdf-layout.ts';
import { portalRows } from '../src/courts/portal-lists.ts';
import { SOURCES } from '../src/courts/sources.ts';
import { parseTelangana } from '../src/courts/web-lists.ts';
import type { Db } from '../src/supabase.ts';

const layout = (page: number, text: string): LayoutRow[] =>
  text.trim().split('\n').map((line) => {
    const [, y, rest] = /^\s*(\d+) (.*)$/.exec(line)!;
    return { page, y: Number(y), cells: rest!.split(' | ').map((c) => ({ x: Number(c.slice(0, c.indexOf(':'))), text: c.slice(c.indexOf(':') + 1) })) };
  });

test('Bombay: bench, room, section, a wrapped case and its advocates', () => {
  const entries = SOURCES.BOMBAY_HC!.parse(layout(1, `
    720 241:BOMBAY HIGHCOURT
    703 236:DAILY MAIN CAUSELIST
    690 200:For Monday The 21 | 312:December 2026
    660 187:COURT NO. 18 1st Floor, Annex Building.
    643 271:DIVISION
    626 263:AT 10:30 AM
    605 191:HON'BLE SHRI JUSTICE A. ONE
    592 183:HON'BLE SMT JUSTICE B. TWO
    565 208:FOR ADMISSION
    549 46:1 | 71:WP/10/2026 | 173:MEERA DEVI | 325:Rao Asha K. | 447:GOVT. PLEADER
    536 71:[Civil] | 173:VS
    523 173:THE STATE
    500 46:2 | 71:WP(L)/11/2026 | 173:RAVI KUMAR | 325:Sen Mohan L. | 447:GOVT. PLEADER
    488 71:[Civil] | 173:VS
    476 173:THE STATE
  `));
  assert.deepEqual(entries.map((e) => [e.itemNo, e.courtRoom, e.stage, e.caseKeys]), [
    ['1', '18', 'FOR ADMISSION', ['WP/10/2026']], ['2', '18', 'FOR ADMISSION', ['WPL/11/2026']],
  ]);
  assert.equal(entries[0]!.judges, "HON'BLE SHRI JUSTICE A. ONE, HON'BLE SMT JUSTICE B. TWO");
  assert.equal(entries[0]!.parties, 'MEERA DEVI VS THE STATE');
  assert.ok(entries[0]!.advocateKeys.includes('RAOASHAK'));
});

test('Lucknow: its own layout, and an application is found by the case it is made in', () => {
  const entries = SOURCES.ALLAHABAD_HC!.parse(layout(2, `
    786 246:04-01-2027 AT 10:15 AM
    770 272:(Court No.1)
    757 238:HON'BLE JUSTICE A. ONE
    698 45:Sr. No. | 96:Case No | 192:Party Name | 314:Petitioner Counsel | 437:Respondent Counsel
    679 194:Additional List (From Sr.No. 3001 To Sr.No. 3002)
    648 45:3001 | 70:PO | 96:SPLA/74/2013 | 192:MEERA DEVI | 314:ASHA RAO | 437:C.S.C.
    639 96:(Bahraich) | 192:VS
    628 192:RAVI KUMAR
    600 45:3002 | 70:TU | 96:CMRA/174/2026 | 192:A BANK LTD. | 314:MOHAN SEN | 437:C.S.C.
    590 192:VS
    580 192:SUNITA AND OTHERS
    570 43:High Court No.:WRIC/13291/2026
    560 43:------------------------------------------------------------------------------------------
    550 43:Details of Cases filed earlier with same Police Station,Crime No. & District
    540 43:BAIL/99/2025 SOMEONE ELSE
    27 45:04-01-2027 | 281:2/480 | 498:Court No.->1
  `));
  assert.deepEqual(entries.map((e) => [e.itemNo, e.courtRoom, e.caseKeys]), [
    ['3001', '1', ['SPLA/74/2013']], ['3002', '1', ['CMRA/174/2026', 'WRIC/13291/2026']],
  ]);
  assert.match(entries[0]!.stage, /^Additional List/);
});

test('Telangana: a court room’s page, with the lists on it', () => {
  const row = (item: string, id: string, party: string, advocate: string) => `<tr><td><span>${item}</span></td>
    <td><a id="caseNumber" data-case-id="${id}">${id}</a><br><div data-case-id="IA 1/2026">IA 1/2026</div></td>
    <td><span>${party}</span><span>vs</span><span>The State</span></td><td><div>${advocate}</div></td><td><div>GP FOR HOME</div></td><td>RANGA REDDY</td></tr>`;
  const entries = parseTelangana([`<table><!-- <tr><td>old</td></tr> --><thead><tr><td><span>COURT NO. 6</span><div>THE HONOURABLE SRI JUSTICE A. ONE</div></td></tr></thead>
    <tr><td><span>MOTION LIST</span></td></tr><tr><td><span class="stage-name">ADMISSION</span></td></tr>
    ${row('1', 'WP/44078/2026', 'Meera Devi', 'ASHA RAO')}</table>`]);
  assert.equal(entries.length, 1);
  const [e] = entries;
  assert.deepEqual([e!.itemNo, e!.courtRoom, e!.stage, e!.caseKeys, e!.parties], ['1', '6', 'MOTION LIST: ADMISSION', ['WP/44078/2026'], 'Meera Devi VS The State']);
  assert.ok(e!.advocateKeys.includes('ASHARAO'));
});

test('the portal’s list of files: rows, an error, a change', () => {
  assert.deepEqual(portalRows('\uFEFF1~A. ONE~Daily List~21-12-2026~abc~x^#2~B. TWO~Weekly List~21-12-2026~def~x^#').map((r) => [r.kind, r.file]), [['Daily List', 'abc'], ['Weekly List', 'def']]);
  assert.deepEqual(portalRows(''), []);
  assert.throws(() => portalRows('ERROR'), /answered with an error/);
  assert.throws(() => portalRows('1~2^#'), /has changed/);
});

test('days in file names, and only links to current lists', () => {
  assert.equal(dateInName('causelist_28122026.pdf'), '2026-12-28');
  assert.equal(dateInName('DAILY DT. 04-01-2027.pdf'), '2027-01-04');
  assert.equal(dateInName('notice.pdf'), null);
  const html = '<a href="upload\\causelist_28122026.pdf">a</a><a href="upload/causelist_01122026.pdf">b</a><a href="upload/notice_29122026.pdf">c</a>';
  assert.deepEqual(datedLinks(html, 'https://court.example/', /^cause/i, '2026-12-28').map((l) => l.url), ['https://court.example/upload/causelist_28122026.pdf']);
});

test('case types with numbers in them are read, however they are spaced', () => {
  assert.deepEqual(caseKeys('WP227/12/2026'), caseKeys('WP227 12/2026'));
  assert.deepEqual(caseKeys('C528/12/2026'), caseKeys('C528 12/2026'));
  assert.notDeepEqual(caseKeys('C482/12/2026'), caseKeys('C528/12/2026'));
  assert.notDeepEqual(caseKeys('BA1/12/2026'), caseKeys('BA2/12/2026'));
});

test('a case type written out is saved as that court prints it', () => {
  const key = (court: string, text: string) => caseKeys(asPrinted(courtById(court)!, text));
  assert.deepEqual(key('BOMBAY_HC', 'Writ Petition No. 16832 / 2026'), ['WP/16832/2026']);
  assert.deepEqual(key('PATNA_HC', 'Civil Writ Jurisdiction Case No. 12 of 2026'), ['CWJC/12/2026']);
  assert.deepEqual(key('UTTARAKHAND_HC', 'First Bail Application 12/2026'), ['BAFIRST/12/2026']);
  assert.deepEqual(key('BOMBAY_HC', 'WP(L) 7/2026'), ['WPL/7/2026']);
  for (const court of COURTS) for (const [printed, meaning] of court.types) {
    if (/^[A-Za-z ().]+$/.test(meaning) && court.types.filter(([, m]) => m === meaning).length === 1) assert.deepEqual(key(court.id, `${meaning} No. 12/2026`), caseKeys(`${printed} 12/2026`), `${court.id} ${meaning}`);
  }
});

test('a list is matched for its own seat, or for every seat when it does not say', async () => {
  const saved: { caseKeys: string[] }[][] = [];
  const db = { rpc: async (_: string, args: { p_entries: { caseKeys: string[] }[] }) => { saved.push(args.p_entries); return { data: null, error: null }; } } as unknown as Db;
  const entry = { itemNo: '1', courtRoom: '', judges: '', stage: '', caseText: '', parties: '', remarks: '', page: 1, caseKeys: ['WP/1/2026'], advocateKeys: [] };
  const list = { url: 'https://court.example/', title: 'List', date: '2026-12-28' };
  await storeList(db, 'BOMBAY_HC', { ...list, seat: 'Nagpur' }, 'h', [entry]);
  await storeList(db, 'JAMMU_KASHMIR_LADAKH_HC', list, 'h', [entry]);
  await storeList(db, 'DELHI_HC', list, 'h', [entry]);
  assert.deepEqual(saved.map(([e]) => e!.caseKeys), [
    [seatKey('Nagpur', 'WP/1/2026')], ['Jammu', 'Srinagar', 'Ladakh'].map((s) => seatKey(s, 'WP/1/2026')), ['WP/1/2026'],
  ]);
});

test('every court said to have cause lists has a reader, and the reverse', () => {
  assert.deepEqual(COURTS.filter((c) => c.causeList).map((c) => c.id).sort(), Object.keys(SOURCES).sort());
  for (const c of COURTS) if (c.unread?.seat) assert.ok(c.seats.includes(c.unread.seat), c.id);
});
