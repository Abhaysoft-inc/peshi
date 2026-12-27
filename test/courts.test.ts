import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseKeys, nameKey, normaliseCnr } from '../src/courts/case-number.ts';
import { readSearch } from '../src/courts/ecourts.ts';
import { parseDelhi, parseSupremeCourt } from '../src/courts/parsers.ts';
import type { LayoutRow } from '../src/courts/pdf-layout.ts';
import { delhiLists, supremeCourtLists } from '../src/courts/sources.ts';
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
