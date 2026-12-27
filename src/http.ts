/** Requests to court websites: named honestly, timed out, size-limited. */

export const USER_AGENT = 'Mozilla/5.0 (compatible; Peshi/0.1; personal use)';

const TIMEOUT_MS = 60_000;
const MAX_BYTES = 40 * 1024 * 1024;

export async function courtFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('user-agent', USER_AGENT);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new Error(`${new URL(url).hostname} ${timedOut ? 'took too long to answer' : 'could not be reached'}.`, { cause: err });
  }
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered with an error (${res.status}).`);
  return res;
}

export async function readBytes(res: Response): Promise<Uint8Array> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error('The court sent a file that is too large to read.');
  return bytes;
}

const pdfStart = (bytes: Uint8Array): number => Buffer.from(bytes.subarray(0, 1024)).indexOf('%PDF-');

export const isPdf = (bytes: Uint8Array): boolean => pdfStart(bytes) >= 0;

/**
 * The PDF without anything sent before it. The High Courts portal puts a
 * byte-order mark first, which shifts every position the PDF refers to.
 */
export const trimPdf = (bytes: Uint8Array): Uint8Array => bytes.subarray(Math.max(0, pdfStart(bytes)));
