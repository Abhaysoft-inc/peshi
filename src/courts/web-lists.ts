/** Reads the cause lists of courts that publish them as data or web pages instead of PDFs. */

import { HTMLElement, parse } from 'node-html-parser';
import { caseKeys } from './case-number.ts';
import type { ParsedEntry } from './parsers.ts';
import { advocateKeys, roomNumber } from './table-parser.ts';

const MAX_REMARKS = 500;
const tidy = (text: unknown): string => String(text ?? '').replace(/\\'/g, "'").replace(/\s+/g, ' ').trim();

type MpCase = Record<string, unknown>;

/** Madhya Pradesh answers with one record for each case. */
export function parseMadhyaPradesh(answers: string[]): ParsedEntry[] {
  const seen = new Set<string>();
  return answers.flatMap((answer) => {
    const { data } = JSON.parse(answer) as { data?: MpCase[] };
    return (data ?? []).flatMap((c) => {
      const caseText = `${tidy(c.type)} ${tidy(c.no)}/${tidy(c.year2)}`;
      const keys = caseKeys(caseText);
      const judges = ['jname', 'jname2', 'jname3', 'jname4', 'jname5'].map((k) => tidy(c[k]).replace(/^[\d,]*\s*-\s*/, '')).filter(Boolean).join(', ');
      const itemNo = tidy(c.display_no || c.brd_slno);
      const id = [judges, tidy(c.stagename), itemNo, caseText].join('|');
      if (keys.length === 0 || seen.has(id)) return []; // A special bench is in both answers.
      seen.add(id);
      const advocates = ['pet_adv', 'res_adv', 'p_advname', 'r_advname'].map((k) => tidy(c[k]));
      return [{
        itemNo, courtRoom: roomNumber(tidy(c.jcourt)), judges, stage: tidy(c.stagename).replace(/^\[|\]$/g, ''), caseText,
        parties: [tidy(c.pet_name), tidy(c.res_name)].filter(Boolean).join(' VS '), remarks: tidy(c.br_remark).slice(0, MAX_REMARKS),
        page: 1, caseKeys: keys, advocateKeys: advocateKeys(advocates.map((a) => [a])),
      }];
    });
  });
}

/** Karnataka answers with one web page for each court hall's list. */
export function parseKarnataka(answers: string[]): ParsedEntry[] {
  return answers.flatMap((answer) => {
    const entries: ParsedEntry[] = [];
    let judges: string[] = [];
    let courtRoom = '';
    let stage = '';
    // Its item numbers are in a <b> that is never closed, which would swallow the rest.
    for (const row of parse(answer.replace(/<b>(\s*[\d.]*\s*)<b>/g, '<b>$1</b>')).querySelectorAll('tr')) {
      const cells = row.childNodes.filter((n): n is HTMLElement => n instanceof HTMLElement && n.tagName === 'TD');
      const text = tidy(row.text.replace(/&nbsp;/g, ' '));
      const caseCell = cells.find((c) => c.id === 'casetd');
      if (!caseCell) {
        const hall = /COURT HALL NO\s*:?\s*(\w+)/i.exec(text);
        if (hall) courtRoom = hall[1]!;
        else if (/^THE HON.BLE\b.*JUSTICE/i.test(text) && text.length < 200 && entries.length === 0) judges = [...judges, text.replace(/`/g, "'")];
        else if (cells.length === 1 && cells[0]!.querySelector('b > u') && text.length < 120) stage = text;
        continue;
      }
      const at = cells.indexOf(caseCell);
      const caseText = caseCell.querySelectorAll('a').map((a) => tidy(a.text)).join(' ') || tidy(caseCell.text);
      const keys = caseKeys(caseText);
      if (keys.length === 0) continue;
      const sides = cells.slice(at + 1).filter((c) => c.querySelector('i'));
      const party = (side?: (typeof sides)[number]) => tidy(side?.querySelector('i')?.text).replace(/^\w+:\s*/, '');
      entries.push({
        itemNo: tidy(cells.slice(0, at).map((c) => c.text).join(' ')), courtRoom, judges: judges.join(', '), stage, caseText,
        parties: sides.map(party).filter(Boolean).join(' VS '),
        remarks: tidy(caseCell.text).replace(caseText, '').trim().slice(0, MAX_REMARKS), page: 1, caseKeys: keys,
        advocateKeys: advocateKeys(sides.map((s) => s.innerHTML.replace(/<i>.*?<\/i>/s, '').split(/<br\s*\/?>/).map((line) => tidy(line.replace(/<[^>]*>/g, ' '))).filter(Boolean))),
      });
    }
    return entries;
  });
}

/** Telangana answers with one web page for each court room, holding all of its lists for the day. */
export function parseTelangana(answers: string[]): ParsedEntry[] {
  return answers.flatMap((answer) => {
    const entries: ParsedEntry[] = [];
    const at = { courtRoom: '', judges: '', list: '', stage: '' };
    const lines = (cell: HTMLElement | undefined): string[] =>
      (cell?.innerHTML ?? '').split(/<br\s*\/?>|<\/div>|<\/span>/).map((l) => tidy(parse(l).text)).filter(Boolean);
    for (const row of parse(answer.replace(/<!--.*?-->/gs, '')).querySelectorAll('tr')) {
      const cells = row.querySelectorAll('td');
      const cases = cells[1]?.querySelectorAll('a[data-case-id]').map((a) => tidy(a.text)) ?? [];
      if (cells.length === 1) {
        const text = lines(cells[0]);
        const room = /^COURT NO\.?\s*(\S+)/i.exec(text[0] ?? '')?.[1];
        if (room) Object.assign(at, { courtRoom: roomNumber(room), judges: text.filter((l) => /^THE HONOURABLE\b/i.test(l)).join(', '), list: '', stage: '' });
        else if (cells[0]!.querySelector('.stage-name')) at.stage = text.join(' ');
        else if (text.length === 1 && /LIST/i.test(text[0]!)) at.list = text[0]!;
        continue;
      }
      const keys = caseKeys(cases.join(' ; '));
      if (cells.length < 5 || keys.length === 0) continue;
      const others = lines(cells[1]).filter((l) => !cases.includes(l));
      entries.push({
        itemNo: tidy(cells[0]!.text), courtRoom: at.courtRoom, judges: at.judges, stage: [at.list, at.stage].filter(Boolean).join(': '), caseText: cases.join(', '),
        parties: lines(cells[2]).join(' ').replace(/\bvs\b/, 'VS'), remarks: [...others, ...lines(cells[5])].join('; ').slice(0, MAX_REMARKS),
        page: 1, caseKeys: keys, advocateKeys: advocateKeys([lines(cells[3]), lines(cells[4])]),
      });
    }
    return entries;
  });
}
