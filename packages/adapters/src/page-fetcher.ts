// Opens a pasted link to a job posting. Every hop is checked: a public page can
// redirect to an address the server must not reach, so redirects are followed by
// hand, and a page is read only up to a size cap.
import { blockedLink, type PageFetcher } from '@isim/core';
import type { FetchLike } from './llm/http.ts';

/** A job posting page is rarely past 1 MB; one this large is not worth reading. */
export const MAX_PAGE_BYTES = 2_000_000;
const MAX_REDIRECTS = 4;

export class HttpPageFetcher implements PageFetcher {
  // Called through a wrapper: a bare `fetch` kept on an object throws "Illegal invocation" in Workers.
  constructor(private readonly f: FetchLike = (input, init) => fetch(input, init)) {}

  async fetchPage(start: URL, signal: AbortSignal): Promise<string> {
    let url = start;
    for (let hop = 0; ; hop++) {
      if (blockedLink(url)) throw new Error(`refused ${url.hostname}`);
      const res = await this.f(url.toString(), {
        redirect: 'manual', signal,
        headers: {
          // A plain browser-like request: some boards turn away a bare client.
          'user-agent': 'Mozilla/5.0 (compatible; InterviewPractice/1.0; job posting reader)',
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'accept-language': 'en',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const to = res.headers.get('location');
        await res.body?.cancel();
        if (!to || hop >= MAX_REDIRECTS) throw new Error(`redirect ${res.status} without an end`);
        url = new URL(to, url);
        continue;
      }
      if (!res.ok) { await res.body?.cancel(); throw new Error(`status ${res.status}`); }
      const type = res.headers.get('content-type') ?? '';
      if (type && !/html|text\/plain|xml/i.test(type)) { await res.body?.cancel(); throw new Error(`not a page: ${type}`); }
      return readCapped(res);
    }
  }
}

/** The body as text, stopping at MAX_PAGE_BYTES: the posting is near the top anyway. */
async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= MAX_PAGE_BYTES) { await reader.cancel(); break; }
  }
  const all = new Uint8Array(Math.min(size, MAX_PAGE_BYTES));
  let at = 0;
  for (const c of chunks) {
    const part = c.subarray(0, all.length - at);
    all.set(part, at);
    at += part.length;
    if (at >= all.length) break;
  }
  return new TextDecoder().decode(all);
}
