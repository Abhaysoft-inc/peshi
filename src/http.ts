/** Requests to court websites: named honestly, timed out, size-limited. */

import { constants } from 'node:crypto';
import https from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';

export const USER_AGENT = 'Mozilla/5.0 (compatible; Peshi/0.1; personal use)';

const TIMEOUT_MS = 120_000;
const RETRY_AFTER_MS = 2_000;
/** Servers too old for the renegotiation check in current TLS. Their certificates are still checked. */
const OLD_TLS = new Set(['bombayhighcourt.gov.in', 'ehcr.uk.gov.in']);
const MAX_BYTES = 40 * 1024 * 1024;

function oldTlsFetch(url: string, init: RequestInit, headers: Headers, signal: AbortSignal): Promise<Response> {
  const form = init.body instanceof URLSearchParams ? init.body.toString() : undefined;
  if (form !== undefined) headers.set('content-type', 'application/x-www-form-urlencoded');
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: init.method ?? 'GET', headers: Object.fromEntries(headers), signal, secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) req.destroy(new Error('Too large.'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        const answer = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) answer.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 502, headers: answer }));
      });
    });
    req.on('error', reject);
    req.end(form);
  });
}

/** `allowed` are answers other than success that the caller can use, such as 404 for "no list that day". */
export async function courtFetch(url: string, init: RequestInit = {}, allowed: number[] = []): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('user-agent', USER_AGENT);
  const visit = () => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    return OLD_TLS.has(new URL(url).hostname) ? oldTlsFetch(url, init, headers, signal) : fetch(url, { ...init, headers, signal });
  };
  let res: Response;
  try {
    res = await visit().catch(async (err: unknown) => {
      // A connection dropped now and then should not cost a whole reading. Forms are not sent twice.
      if (init.method === 'POST' || (err instanceof Error && err.name === 'TimeoutError')) throw err;
      await sleep(RETRY_AFTER_MS);
      return visit();
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new Error(`${new URL(url).hostname} ${timedOut ? 'took too long to answer' : 'could not be reached'}.`, { cause: err });
  }
  // How the High Courts portal turns away a visitor who has asked for too much.
  if (res.status === 405) throw new Error(`${new URL(url).hostname} is refusing visits for now. Peshi tries again at the next reading.`);
  if (!res.ok && !allowed.includes(res.status)) throw new Error(`${new URL(url).hostname} answered with an error (${res.status}).`);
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
