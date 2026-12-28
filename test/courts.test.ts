import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseKeys, nameKey, normaliseCnr } from '../src/courts/case-number.ts';
import { COURTS, courtNamedIn } from '../src/courts/courts.ts';
import { readCase, readSearch } from '../src/courts/ecourts.ts';
import { parseDelhi, parseGujarat, parseSupremeCourt } from '../src/courts/parsers.ts';
import type { LayoutRow } from '../src/courts/pdf-layout.ts';
import { delhiLists, gujaratList, supremeCourtLists } from '../src/courts/sources.ts';
import { latestSlot } from '../src/dates.ts';

/** "y x:text | x:text" lines, as the courts' PDFs lay them out. People are invented. */
const layout = (page: number, text: string): LayoutRow[] =>
  text.trim().split('\n').map((line) => {
    const [, y, rest] = /^\s*(\d+) (.*)$/.exec(line)!;
    return { page, y: Number(y), cells: rest!.split(' | ').map((c) => ({ x: Number(c.slice(0, c.indexOf(':'))), text: c.slice(c.indexOf(':') + 1) })) };
  });

test('the same case number written differently has one key', () => {
  for (const text of ['W.P.(C)-19534/2026', 'W.P.(C) 19534/2026', 'WP(C) No. 19534 of 2026', 'wp (c) 19534/2026']) {
    assert.deepEqual(caseKeys(text), ['WPC/19534/2026'], text);
  }
  assert.deepEqual(caseKeys('Diary No. 27954-2022 IV-C'), ['DIARY/27954/2022']);
  assert.deepEqual(caseKeys('SLP(C) No. 13666-13668/2023'), ['SLPC/13666/2023', 'SLPC/13667/2023', 'SLPC/13668/2023']);
  assert.deepEqual(caseKeys('CRL.M.(BAIL) 2482/2026 In CRL.A.-765/2026 WITH CRL.A. 975/2026'), ['CRLMBAIL/2482/2026', 'CRLA/765/2026', 'CRLA/975/2026']);
  assert.deepEqual(caseKeys('hello'), []);
  assert.deepEqual(caseKeys('1234/2026'), []);
});

test('names and CNRs ignore spacing, titles and punctuation', () => {
  assert.equal(nameKey('K.P. S. Kohli'), nameKey('KPS KOHLI'));
  assert.equal(nameKey('Adv. Asha Rao'), 'ASHARAO');
  assert.equal(nameKey('AOR code 0162'), 'AOR162');
  assert.equal(normaliseCnr('dlhc01-011893-2021'), 'DLHC010118932021');
  assert.equal(normaliseCnr('DLHC01'), null);
});

test('Delhi: items, courts, headings, page breaks, and no contact details', () => {
  const entries = parseDelhi([
    ...layout(2, `
      1122 57:28.12.2026 | 687:CAUSE LIST
      1092 163:COURT NO. 06
      1077 163:HON’BLE | 216:MR.JUSTICE A B
      1008 57:https://example.com/meet
      783 56:ITEM
      777 97:CASE NUMBER | 229:PARTY NAME | 483:ADVOCATE NAME | 720:OTHER INFORMATION
      771 56:NUMBER
      756 56:FRESH MATTERS
      741 73:1 | 97:LPA-1100/2026 | 229:ALPHA LIMITED | 483:ASHA RAO, VIKRAM
      729 97:CM APPL. 91008/2026 | 229:V/s BETA LIMITED | 483:SETH
      675 229:OTHER DETAILS OF ADVOCATES:
      663 229:NEEL
      651 229:DAS(NEEL@EXAMPLE.COM)(9811000041)(RESP
      640 229:ONDENT)
      84 73:2 | 97:W.P.(C)-10532/2021(Disposed | 229:GAMMA | 483:MIRA SEN | 720:Listing Remarks:
      72 97:off case) | 229:V/s DELTA | 720:AT 3.00 P.M
      51 433:2`),
    ...layout(3, `
      1122 57:28.12.2026 | 687:CAUSE LIST
      1089 97:WITH W.P.(C) 19260/2025 | 483:JAI ROY
      900 163:COURT NO. 34
      890 163:HON'BLE | 216:MS.JUSTICE C
      777 97:CASE NUMBER | 241:PARTY NAME | 439:ADVOCATE NAME | 600:OTHER INFORMATION
      747 56:BAIL
      732 73:1 | 97:BAIL APPLN.-5586/2026 | 241:X @ Y | 439:ASHA RAO | 600:OTHER CASE FILED AGAINST SAME FIR`),
  ]);
  assert.equal(entries.length, 3);
  const [a, b, c] = entries;
  assert.deepEqual([a!.courtRoom, a!.itemNo, a!.stage, a!.parties], ['6', '1', 'FRESH MATTERS', 'ALPHA LIMITED V/s BETA LIMITED']);
  assert.equal(a!.judges, 'HON’BLE MR.JUSTICE A B');
  assert.deepEqual(a!.advocateKeys, ['ASHARAO', 'VIKRAMSETH', 'NEELDAS']);
  assert.deepEqual(b!.caseKeys, ['WPC/10532/2021', 'WPC/19260/2025']);
  assert.deepEqual(b!.advocateKeys, ['MIRASENJAIROY']);
  assert.equal(b!.remarks, 'AT 3.00 P.M');
  assert.deepEqual([c!.courtRoom, c!.stage, c!.remarks, c!.page], ['34', 'BAIL', '', 3]);
  assert.doesNotMatch(JSON.stringify(entries), /EXAMPLE\.COM|9811000041/);
});

test('Supreme Court: items over a page break, connected matters and AOR codes', () => {
  const entries = parseSupremeCourt([
    ...layout(1, `
      714 195:DAILY CAUSE LIST FOR DATED : 04-01-2027
      663 264:COURT NO. : 5
      651 160:HON'BLE MR. JUSTICE A B
      627 255:(TIME : 10:30 AM)
      591 43:SNo. | 69:Case No. | 185:Petitioner / Respondent
      516 217:[FRESH (FOR ADMISSION)]
      492 43:1 | 69:SLP(C) No. | 185:ALPHA | 426:ASHA RAO- 2433
      480 69:13666-13667/2023`),
    ...layout(2, `
      786 195:DAILY CAUSE LIST FOR DATED : 04-01-2027
      777 249:COURT NO. : 5
      765 185:Versus | 426:[P-1], VIKRAM
      753 185:BETA | 426:SETH- 909 [R-1]
      740 185:IA No. 1/2026 - EXEMPTION
      552 46:1.1 Connected | 185:GAMMA | 426:PETITIONER-IN-PERSON
      540 69:Diary No. 71907-2026
      174 43:NEW DELHI`),
  ]);
  assert.equal(entries.length, 2);
  const [a, b] = entries;
  assert.deepEqual([a!.courtRoom, a!.judges, a!.stage], ['5', "HON'BLE MR. JUSTICE A B", 'FRESH (FOR ADMISSION)']);
  assert.equal(a!.parties, 'ALPHA Versus BETA');
  assert.equal(a!.remarks, 'IA No. 1/2026 - EXEMPTION');
  assert.deepEqual(a!.caseKeys, ['SLPC/13666/2023', 'SLPC/13667/2023']);
  assert.deepEqual(a!.advocateKeys, ['ASHARAO', 'AOR2433', 'VIKRAMSETH', 'AOR909']);
  assert.deepEqual([b!.itemNo, b!.caseKeys, b!.advocateKeys], ['1.1', ['DIARY/71907/2026'], []]);
});

test('finds the published lists on each court’s page', () => {
  assert.deepEqual(
    delhiLists('<tr><th>Sr.</th></tr><tr><td>1</td><td>Cause List for 28.12.2026</td><td>28-12-2026</td><td><a href="/files/2026-12/cause-list/c.pdf">Download</a></td></tr>'),
    [{ url: 'https://delhihighcourt.nic.in/files/2026-12/cause-list/c.pdf', title: 'Cause List for 28.12.2026', date: '2026-12-28' }],
  );
  assert.deepEqual(
    supremeCourtLists('<a href="https://api.sci.gov.in/jonew/cl/2027-01-04/M_J_2.pdf"> <a href="https://api.sci.gov.in/jonew/cl/advance/2027-01-05/M_J.pdf">').map((l) => [l.title, l.date]),
    [['Miscellaneous list (supplementary)', '2027-01-04'], ['Miscellaneous advance list (tentative)', '2027-01-05']],
  );
});

test('reads the portal’s answers to an order search', () => {
  assert.throws(() => readSearch('Invalid Captcha'), /did not accept/);
  assert.throws(() => readSearch(''), /no case with this CNR/);
  assert.throws(() => readSearch('THERE IS AN ERROR'), /reported an error/);
  const orders = readSearch(`<table><tr><th>Order Number</th><th>Judge</th><th>Order Date</th><th>Order Details</th></tr>
    <tr><td>1</td><td>A B</td><td>05-08-2021</td><td><a href="cases/display_pdf.php?filename=x&amp;cino=DLHC010000012021">Order</a></td></tr>
    <tr><td>2</td><td>DELHI HIGH COURT,C D,E F</td><td>10-11-2022</td><td><a href="cases/display_pdf.php?filename=y">Order</a></td></tr>
    <tr><td>3</td><td>E</td><td>10-11-2023</td><td><a href="https://elsewhere.example/display_pdf.php?filename=z">Order</a></td></tr></table>`);
  assert.deepEqual(orders.map((o) => [o.number, o.judge, o.date]), [['2', 'C D, E F', '2022-11-10'], ['1', 'A B', '2021-08-05']]);
  assert.equal(orders[1]!.url, 'https://hcservices.ecourts.gov.in/hcservices/cases/display_pdf.php?filename=x&cino=DLHC010000012021');
});

test('lists are due at 07:00 and 19:30 IST', () => {
  assert.equal(latestSlot(new Date('2026-12-28T01:29:00Z')), '2026-12-27T19:30');
  assert.equal(latestSlot(new Date('2026-12-28T01:30:00Z')), '2026-12-28T07:00');
  assert.equal(latestSlot(new Date('2026-12-28T14:00:00Z')), '2026-12-28T19:30');
});

test('case types written out are the ones courts print', () => {
  const same = (a: string, b: string) => assert.deepEqual(caseKeys(a), caseKeys(b), a);
  for (const text of ['W.P.(C) No. 445 / 2026', 'WP (Civil) 445/2026', 'Writ Petition (Civil) No. 445/2026', 'wpc 445 of 2026']) same(text, 'W.P.(C)-445/2026');
  same('Special Leave Petition (Civil) No. 45571/2026', 'SLP(C) No. 45571 / 2026');
  same('Transfer Petition (Civil) 2539/2024', 'T.P.(C) No. 2539 / 2024');
  same('Criminal Appeal No. 7/2026', 'Crl.A. No. 7/2026');
  assert.notDeepEqual(caseKeys('Writ Petition (Criminal) 445/2026'), caseKeys('W.P.(C) 445/2026'));
});

test('every case type offered is one a list can be matched on', () => {
  for (const court of COURTS) {
    const keys = court.types.map(([printed]) => caseKeys(`${printed} 12/2026`));
    assert.ok(keys.every((k) => k.length === 1), court.id);
    assert.equal(new Set(keys.flat()).size, court.types.length, court.id);
    // The long name means the same type, unless it is only a description.
    for (const [printed, meaning] of court.types) if (/^(Writ|Special Leave|Transfer) Petition( \((Civil|Criminal)\))?$/.test(meaning)) assert.deepEqual(caseKeys(`${meaning} 12/2026`).length, 1, printed);
  }
});

test('a court is known by its name, whichever way round', () => {
  assert.equal(courtNamedIn('High Court of Delhi')?.id, 'DELHI_HC');
  assert.equal(courtNamedIn('Punjab and Haryana High Court')?.id, 'PUNJAB_HARYANA_HC');
  assert.equal(courtNamedIn('Bombay High Court, Delhi High Court'), undefined);
  assert.equal(courtNamedIn('District Court, Saket'), undefined);
});

/** One bench's pages as Gujarat prints them. `by` is how far the page is shifted right. */
const gujaratPages = (by: number): LayoutRow[] => layout(2, `
  796 267:FIRST | 286:PAGE
  784 188:HIGH | 233:COURT | 287:OF | 314:GUJARAT
  773 133:IN | 151:THE | 175:DIVISION | 229:COURT | 265:OF
  766 91:HONOURABLE | 157:MR. | 181:JUSTICE | 229:A. | 250:ONE | 417:LIST | 441:DATE: | 470:29/12/2026
  754 196:AND | 393:1st | 412:Sitting:11:00
  743 91:HONOURABLE | 157:MS. | 181:JUSTICE | 229:B. | 250:TWO
  721 46:DAILY | 83:BOARD | 125:COURT | 161:NO | 179:: | 191:5447 | 270:"E" | 294:WING | 414:COURT | 450:ROOM | 480:NO: | 505:39
  573 261:SUMMARY
  536 66:26 | 174:4 | 279:5 | 384:8 | 486:43
  488 38:LIST | 68:DATE: | 104:29/12/2026 | 251:CORAM: | 293:AO,J | 462:COURT: | 504:5447
  476 24:SNO | 78:CASE | 108:DETAILS | 203:NAME | 233:OF | 251:PARTIES | 328:NAME | 359:OF | 377:ADVOCATES | 474:REMARKS
  463 243:FRESH | 279:MATTERS
  451 22:1 | 48:R/CA/5818/2026 | 185:STATE | 221:OF | 239:GUJARAT | 316:GOVERNMENT | 382:PLEADER | 430:1- | 447:FOR | 471:DELAY
  431 48:IN | 185:V/S | 316:3
  401 48:R/SCA/1915/2016
  391 48:(SURAT)
  371 48:LISTED | 90:FIRST | 127:TIME
  359 185:ASHA | 239:RAO | 316:MR | 334:KIRAN | 370:A | 382:SHAH | 412:1.1-
  349 316:1.6
  339 316:RULE | 346:SERVED | 388:2-3
  300 22:2 | 48:R/CR.A/7/2026 | 185:FIRST | 221:PERSON | 316:MS | 334:MEERA | 370:IYER | 412:1
  290 185:V/S
  280 185:STATE
  270 48:R/FA/8/2026 | 185:SECOND | 221:PERSON | 316:MR | 334:DEV | 370:NAIR | 412:2
  260 48:CA/1/2025 | 185:SECOND | 221:PERSON | 316:MR | 334:OM | 370:SEN | 412:2
  240 24:Arising | 72:from | 90:Same | 120:FIR
  230 24:CR-I/9/2003 | 90:-
  220 22:3 | 48:R/X-OBJ/9/2026 | 185:THIRD | 221:PERSON | 316:MR | 334:DEV | 370:NAIR | 412:1
  210 48:IN | 185:V/S
  200 48:R/FA/10/2022 | 185:FOURTH
  20 50:IT CELL | 290:Page 2 of
`).map((row) => ({ ...row, cells: row.cells.map((c) => ({ ...c, x: c.x + by })) }));

test('Gujarat: items, connected cases and advocates, on pages shifted either way', () => {
  for (const by of [0, 30]) {
    const entries = parseGujarat(gujaratPages(by));
    assert.deepEqual(entries.map((e) => [e.itemNo, e.caseKeys]), [
      ['1', ['CA/5818/2026', 'SCA/1915/2016']], ['2', ['CRLA/7/2026']], ['2', ['FA/8/2026']], ['3', ['XOBJ/9/2026', 'FA/10/2022']],
    ], `shifted by ${by}`);
    const [first, , connected] = entries;
    assert.equal(first!.courtRoom, 'Court Room 39');
    assert.equal(first!.judges, 'HONOURABLE MR. JUSTICE A. ONE, HONOURABLE MS. JUSTICE B. TWO');
    assert.equal(first!.stage, 'FRESH MATTERS');
    assert.equal(first!.caseText, 'R/CA/5818/2026 IN R/SCA/1915/2016 (SURAT)');
    assert.equal(first!.parties, 'STATE OF GUJARAT V/S ASHA RAO');
    assert.deepEqual(first!.advocateKeys, ['KIRANASHAH']);
    // The application inside FA/8/2026 adds its advocate, not a case of its own.
    assert.deepEqual(connected!.advocateKeys, ['DEVNAIR', 'OMSEN']);
  }
});

test('Gujarat: a criminal appeal is not a civil revision, and R/ is not part of the type', () => {
  assert.deepEqual(caseKeys('R/SCA/1915/2016'), caseKeys('SCA 1915/2016'));
  assert.deepEqual(caseKeys('Special Civil Application No. 1915 of 2016'), caseKeys('R/SCA/1915/2016'));
  assert.notDeepEqual(caseKeys('R/CR.A/7/2026'), caseKeys('R/CRA/7/2026'));
  assert.notDeepEqual(caseKeys('F/FA/7/2026'), caseKeys('R/FA/7/2026'));
});

test('Gujarat: a day has a list, has none, or the page has changed', () => {
  const list = gujaratList({ finaldata: [{ courtdata: [] }] }, '2026-12-29');
  assert.equal(new URLSearchParams(list?.form?.fields).get('listingdate'), '29/12/2026');
  assert.equal(gujaratList({ finaldata: [{ ERRORS: [{ ERROR: 'CAUSE LIST NOT AVAILABLE FOR 30/12/2026' }] }] }, '2026-12-30'), null);
  assert.throws(() => gujaratList({}, '2026-12-29'), /page has changed/);
  assert.throws(() => gujaratList({ finaldata: [{ ERRORS: [{ ERROR: 'DATABASE DOWN' }] }] }, '2026-12-29'), /page has changed/);
});

test('the portal\'s case page gives the number, court and names', () => {
  const page = (rows: string) => `<h2>High Court of Delhi</h2><table>${rows}</table>`;
  const found = readCase(page('<tr><td>Case Type</td><td>W.P.(C)</td></tr><tr><td>Registration Number</td><td>445/2026</td></tr><tr><td>ASHA RAO Vs STATE</td></tr>'));
  assert.deepEqual(found, { court: 'DELHI_HC', caseNumber: 'W.P.(C) 445/2026', parties: 'ASHA RAO Vs STATE' });
  // Nothing certain is better than a wrong case.
  assert.equal(readCase(page('<tr><td>Filing Number</td><td>9/2026</td></tr>')).caseNumber, null);
});
