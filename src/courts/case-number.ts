/**
 * Case numbers and advocate names in one comparable form.
 *
 * The same case is printed as "W.P.(C)-19534/2026", "W.P.(C) 19534/2026" or
 * "WP(C) No. 19534 of 2026". Its key is the case type's letters, the number
 * and the year: "WPC/19534/2026". A match is always on the whole key, so
 * 19534/2026 of another type never matches.
 */

/** A range such as "SLP(C) No. 13666-13771/2023" lists every case in it. */
const MAX_RANGE = 1_000;

// type, optional "No.", number or range, "/" "-" or "of", year
const CASE = /([A-Z][A-Z.()&,\s/-]*?)[\s.-]*(\d{1,7})(?:\s*-\s*(\d{1,7}))?\s*(?:\/|-|\bOF\b)\s*((?:19|20)\d{2})(?!\d)/g;

/** Words that join one case to another: the case type is what follows the last one. */
const JOINERS = /\b(?:CONNECTED|WITH|AND|IN)\b/;

function typeKey(raw: string): string {
  return raw.split(JOINERS).at(-1)!.replace(/\bNOS?\b\.?\s*$/, '').replace(/[^A-Z]/g, '');
}

/** Every case number in a piece of text, as keys, in the order printed. */
export function caseKeys(text: string): string[] {
  const keys = new Set<string>();
  for (const [, rawType, from, to, year] of text.toUpperCase().matchAll(CASE)) {
    const type = typeKey(rawType!);
    if (!type) continue;
    const first = Number(from);
    const last = to ? Number(to) : first;
    if (last < first || last - first > MAX_RANGE) continue;
    for (let n = first; n <= last; n++) keys.add(`${type}/${n}/${year}`);
  }
  return [...keys];
}

/** A 16-character CNR without its spaces and dashes, or null. */
export function normaliseCnr(text: string): string | null {
  const cnr = text.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z]{4}[A-Z0-9]{2}\d{10}$/.test(cnr) ? cnr : null;
}

const TITLES = /^(?:MR|MRS|MS|DR|SH|SHRI|SMT|ADV|ADVOCATE)\b[\s.]*/;

/**
 * A name as cause lists are matched on: letters only, so "K.P. S. Kohli" and
 * "KPS KOHLI" agree. A Supreme Court AOR code ("AOR 1626") keys as "AOR1626".
 */
export function nameKey(text: string): string {
  const upper = text.toUpperCase().trim();
  const aor = /^AOR[\s.:-]*(?:CODE)?[\s.:-]*(\d{1,5})$/.exec(upper);
  if (aor) return `AOR${Number(aor[1])}`;
  let name = upper;
  while (TITLES.test(name)) name = name.replace(TITLES, '');
  return name.replace(/[^\p{L}]/gu, '');
}
