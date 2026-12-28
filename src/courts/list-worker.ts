/** Reads one list off the main thread: a long one takes several seconds of work. */

import { parentPort, workerData } from 'node:worker_threads';
import { printedDate } from './list-date.ts';
import { readPdfLayout } from './pdf-layout.ts';
import type { ListFile, ReadList } from './read-list.ts';
import { SOURCES } from './sources.ts';

const { court, file } = workerData as { court: string; file: ListFile };
const source = SOURCES[court]!;
let read: ReadList;
if (file instanceof Uint8Array) {
  const rows = await readPdfLayout(file);
  read = { entries: source.parse(rows), printedDate: printedDate(rows), unread: 0 };
} else if (typeof file[0] === 'string') {
  read = { entries: source.parseParts!(file as string[]), printedDate: null, unread: 0 };
} else {
  read = { entries: [], printedDate: null, unread: 0 };
  for (const pdf of file as Uint8Array[]) {
    try {
      read.entries.push(...source.parse(await readPdfLayout(pdf)));
    } catch (err) {
      // One bench's damaged file does not lose the others.
      console.error(`${court}: a bench's file could not be read`, err);
      read.unread++;
    }
  }
}
parentPort!.postMessage(read);
