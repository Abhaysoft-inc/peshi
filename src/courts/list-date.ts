import type { LayoutRow } from './pdf-layout.ts';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const NAMES = MONTHS.map((m) => `${m}[A-Z]*`).join('|');
/** "28th day of December 2026", "22nd December, 2026" */
const DAY_FIRST = new RegExp(String.raw`\b(\d{1,2})\s*(?:ST|ND|RD|TH)?\s*(?:DAY\s*)?(?:OF\s*)?[,-]?\s*(${NAMES})[\s,.-]*(20\d{2})\b`);
/** "December 24, 2026" */
const MONTH_FIRST = new RegExp(String.raw`\b(${NAMES})\s*(\d{1,2})\s*(?:ST|ND|RD|TH)?[\s,]*(20\d{2})\b`);
const NUMBERS = /\b(\d{2})\s*[-/.]\s*(\d{2})\s*[-/.]\s*(20\d{2})\b/;

const iso = (year: string, month: number, day: string): string | null => {
  const text = `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return month >= 1 && month <= 12 && !Number.isNaN(Date.parse(text)) ? text : null;
};

/** The first date in a line, "YYYY-MM-DD", or null. */
export function dateInText(text: string): string | null {
  const upper = text.toUpperCase();
  const first = DAY_FIRST.exec(upper);
  if (first) return iso(first[3]!, MONTHS.indexOf(first[2]!.slice(0, 3)) + 1, first[1]!);
  const second = MONTH_FIRST.exec(upper);
  if (second) return iso(second[3]!, MONTHS.indexOf(second[1]!.slice(0, 3)) + 1, second[2]!);
  const numbers = NUMBERS.exec(upper);
  return numbers && iso(numbers[3]!, Number(numbers[2]), numbers[1]!);
}

/** The top of a list: past this, a date is part of a case. */
const TOP_ROWS = 40;

/** The day a list is for, as printed at its top. */
export function printedDate(rows: LayoutRow[]): string | null {
  for (const row of rows.slice(0, TOP_ROWS)) {
    const text = row.cells.map((c) => c.text).join(' ');
    const date = /\bNOTI(?:CE|FICATION)\b|\bUPLOADED\b|\bPRINTED\b|\bDATED\b(?!.*\bCR NO\b)/i.test(text) ? null : dateInText(text);
    if (date) return date;
  }
  return null;
}
