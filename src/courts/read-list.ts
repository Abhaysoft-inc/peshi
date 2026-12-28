import { Worker } from 'node:worker_threads';
import type { ParsedEntry } from './parsers.ts';

/** A PDF, the web answers that make up a list, or a PDF for each bench. */
export type ListFile = Uint8Array | string[] | Uint8Array[];

export interface ReadList {
  entries: ParsedEntry[];
  /** The day printed at its top, where there is one. */
  printedDate: string | null;
  /** Benches' files that could not be read. */
  unread: number;
}

/** A list that takes longer than this is treated as unreadable. */
const TIMEOUT_MS = 3 * 60_000;

/** Vercel compiles these files to JavaScript; elsewhere Node runs them as they are. */
const WORKER = import.meta.url.endsWith('.ts') ? new URL('./list-worker.ts', import.meta.url) : new URL('./list-worker.js', import.meta.url);

/** One court's list, read in a worker so the app stays responsive. */
export function readList(court: string, file: ListFile): Promise<ReadList> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, { workerData: { court, file } });
    const timer = setTimeout(() => {
      reject(new Error('The list took too long to read.'));
      void worker.terminate();
    }, TIMEOUT_MS);
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('The list could not be read.')); // No effect once settled.
    });
  });
}
