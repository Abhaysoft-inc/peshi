/** Reads one list off the main thread: a long one takes several seconds of work. */

import { parentPort, workerData } from 'node:worker_threads';
import { readPdfLayout } from './pdf-layout.ts';
import { SOURCES } from './sources.ts';

const { court, bytes } = workerData as { court: string; bytes: Uint8Array };
parentPort!.postMessage(SOURCES[court]!.parse(await readPdfLayout(bytes)));
