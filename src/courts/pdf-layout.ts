import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface LayoutRow {
  /** 1-based page number. */
  page: number;
  /** Distance from the bottom of the page, in PDF points. */
  y: number;
  /** The row's pieces of text, left to right, with where each starts. */
  cells: { x: number; text: string }[];
}

/** Text whose baselines are this close is on the same row. */
const SAME_ROW = 2.5;

/** The text of a digital PDF with where it sits on the page. A scanned page has no rows. */
export async function readPdfLayout(bytes: Uint8Array): Promise<LayoutRow[]> {
  // pdf.js takes ownership of the array it is given, so it gets a copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const rows: LayoutRow[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const pieces = items
        .flatMap((item) =>
          'str' in item && item.str.trim()
            ? [{ x: Number(item.transform[4]), y: Number(item.transform[5]), text: item.str.trim() }]
            : [],
        )
        .sort((a, b) => b.y - a.y);

      let row: LayoutRow | undefined;
      for (const { x, y, text } of pieces) {
        if (!row || row.y - y > SAME_ROW) {
          row = { page: n, y, cells: [] };
          rows.push(row);
        }
        row.cells.push({ x: Math.round(x), text });
      }
      page.cleanup();
    }
    for (const row of rows) row.cells.sort((a, b) => a.x - b.x);
    return rows;
  } finally {
    await task.destroy();
  }
}
