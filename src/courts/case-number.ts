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
const JOINERS = /\b(?:CONNECTED|WITH|WT|AND|IN(?: CASE)?)\b/;

/** Types people write out, or courts misprint, as courts usually print them. Whole types only. */
const SAME_TYPE: Record<string, string> = {
  WPCIVIL: 'WPC', WRITPETITIONCIVIL: 'WPC', WRITPETITIONC: 'WPC',
  WPCRIMINAL: 'WPCRL', WRITPETITIONCRIMINAL: 'WPCRL', WRITPETITIONCRL: 'WPCRL',
  SLPCIVIL: 'SLPC', SPECIALLEAVEPETITIONCIVIL: 'SLPC', SPECIALLEAVEPETITIONC: 'SLPC',
  SLPCRIMINAL: 'SLPCRL', SPECIALLEAVEPETITIONCRIMINAL: 'SLPCRL', SPECIALLEAVEPETITIONCRL: 'SLPCRL',
  TPCIVIL: 'TPC', TRANSFERPETITIONCIVIL: 'TPC', TRANSFERPETITIONC: 'TPC',
  TPCRIMINAL: 'TPCRL', TRANSFERPETITIONCRIMINAL: 'TPCRL', TRANSFERPETITIONCRL: 'TPCRL',
  CIVILAPPEAL: 'CA', CRIMINALAPPEAL: 'CRLA', CRLAPPEAL: 'CRLA',
  CONTEMPTPETITIONCIVIL: 'CONMTPETC', CONTEMPTPETITIONC: 'CONMTPETC',
  CONTEMPTPETITIONCRIMINAL: 'CONMTPETCRL', CONTEMPTPETITIONCRL: 'CONMTPETCRL',
  REVIEWPETITIONCIVIL: 'RPC', REVIEWPETITIONC: 'RPC', MISCELLANEOUSAPPLICATION: 'MA',
  ARBITPETITON: 'ARBITPETITION', ARBITRATIONPETITION: 'ARBITPETITION',
  SPECIALCIVILAPPLICATION: 'SCA', SPECIALCRIMINALAPPLICATION: 'SCRA', CRIMINALMISCAPPLICATION: 'CRMA',
  CRIMINALMISCELLANEOUSAPPLICATION: 'CRMA', CRIMINALREVISIONAPPLICATION: 'CRRA', CIVILREVISIONAPPLICATION: 'CRA',
  FIRSTAPPEAL: 'FA', SECONDAPPEAL: 'SA', TAXAPPEAL: 'TAXAP', APPEALFROMORDER: 'AO', CROSSOBJECTION: 'XOBJ',
  LETTERSPATENTAPPEAL: 'LPA', BAILAPPLICATION: 'BAILAPPLN', DIARYNUMBER: 'DIARY',
};

function typeKey(raw: string): string {
  const type = raw.split(JOINERS).at(-1)!.replace(/\bNOS?\b\.?\s*$/, '')
    // Gujarat writes R/ before a registered case. F/ stays: a filing number is another number.
    .replace(/^\s*R\s*\//, '')
    // Its CR.A, a criminal appeal, is not CRA, a civil revision.
    .replace(/^\s*CR\.\s*A\b/, 'CRL.A');
  const key = type.replace(/[^A-Z]/g, '');
  return SAME_TYPE[key] ?? key;
}

const NTH = ['', 'FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH'];

/** Every case number in a piece of text, as keys, in the order printed. */
export function caseKeys(text: string): string[] {
  const keys = new Set<string>();
  // Chhattisgarh's WP227 is a petition under Article 227. Uttarakhand's BA1 is a first bail application.
  const plain = text.toUpperCase().replace(/\bWP\s*\(?227\)?(?=\s*[\s/]\s*\d+\s*\/)/g, 'WPARTICLE')
    // Its C482 and C528 are applications under those sections.
    .replace(/\bC\s?(482|528)(?=\s*[\s/]\s*\d+\s*\/)/g, (_, section: string) => (section === '482' ? 'CSECTIONOLD' : 'CSECTIONNEW'))
    .replace(/\bART\.?\s*227\b/g, 'ARTICLE')
    .replace(/\b([A-Z]+)([1-9])(?=[\s/]\s*\d{1,7}\s*\/\s*(?:19|20)\d{2}(?!\d))/g, (_, type: string, n: string) => type + NTH[Number(n)])
    // Punjab & Haryana's CM-17284-CWP-2024 is application CM 17284 of 2024 in a CWP.
    .replace(/\b([A-Z]+)-(\d+)-([A-Z]+(?:-[A-Z]+)*)-\s*((?:19|20)\d{2})\b/g, '$1-$3-$2-$4');
  for (const [, rawType, from, to, year] of plain.matchAll(CASE)) {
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
