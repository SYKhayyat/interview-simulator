import { describe, expect, it } from 'vitest';
import { forGemini, GEMINI_INLINE_BYTES, GeminiLlm, opusSamples, webmToOgg } from '../src/index.ts';

// ── A tiny Matroska writer, shaped like Chrome's MediaRecorder output ─────

const idBytes = (id: number) => { const b: number[] = []; for (let x = id; x > 0; x = Math.floor(x / 256)) b.unshift(x & 0xff); return b; };
function size(n: number): number[] {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const b: number[] = [];
      for (let i = 0, x = n; i < len; i++, x = Math.floor(x / 256)) b.unshift(x & 0xff);
      b[0]! |= 0x80 >> (len - 1);
      return b;
    }
  }
  throw new Error('too big');
}
const el = (id: number, ...body: (number[] | Uint8Array)[]) => {
  const data = body.flatMap((x) => [...x]);
  return [...idBytes(id), ...size(data.length), ...data];
};
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const unknownSize = (id: number, ...body: number[][]) => [...idBytes(id), ...UNKNOWN, ...body.flat()];
const text = (s: string) => [...new TextEncoder().encode(s)];
const float = (x: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, x); return [...b]; };

function opusHead(channels: number, preSkip: number) {
  const h = new Uint8Array(19);
  const v = new DataView(h.buffer);
  h.set(new TextEncoder().encode('OpusHead'));
  h[8] = 1; h[9] = channels; v.setUint16(10, preSkip, true); v.setUint32(12, 48000, true);
  return h;
}

function webm(packets: Uint8Array[], opts: { codecPrivate?: boolean } = {}) {
  const simple = (p: Uint8Array, t: number) => el(0xa3, [0x81, (t >> 8) & 0xff, t & 0xff, 0x80], p);
  const track = el(0xae,
    el(0xd7, [1]),
    el(0x86, text('A_OPUS')),
    ...(opts.codecPrivate === false ? [el(0x56aa, [0x63, 0x2e, 0xa0])] : [el(0x63a2, opusHead(1, 312))]), // CodecDelay 6.5 ms
    el(0xe1, el(0x9f, [1]), el(0xb5, float(48000))),
  );
  return new Uint8Array([
    ...el(0x1a45dfa3, el(0x4282, text('webm'))),
    ...unknownSize(0x18538067,
      el(0x1549a966, el(0x2ad7b1, [0x0f, 0x42, 0x40])), // Info, skipped
      el(0x1654ae6b, track),
      unknownSize(0x1f43b675, el(0xe7, [0]), ...packets.map((p, i) => simple(p, i * 20))),
    ),
  ]);
}

// ── An Ogg reader that checks everything a player would ───────────────────

function crc32(b: Uint8Array) {
  let c = 0;
  for (const x of b) {
    c ^= x << 24;
    for (let j = 0; j < 8; j++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    c >>>= 0;
  }
  return c;
}

function readOgg(b: Uint8Array) {
  const pages: { flags: number; granule: number; seq: number }[] = [];
  const packets: Uint8Array[] = [];
  let pending: number[] = [];
  let at = 0;
  while (at < b.length) {
    expect(new TextDecoder().decode(b.subarray(at, at + 4))).toBe('OggS');
    const v = new DataView(b.buffer, b.byteOffset + at);
    const n = b[at + 26]!;
    const lacing = [...b.subarray(at + 27, at + 27 + n)];
    const len = 27 + n + lacing.reduce((x, y) => x + y, 0);
    const copy = b.slice(at, at + len);
    copy.fill(0, 22, 26);
    expect(crc32(copy)).toBe(v.getUint32(22, true));
    pages.push({ flags: b[at + 5]!, granule: v.getUint32(6, true) + v.getUint32(10, true) * 2 ** 32, seq: v.getUint32(18, true) });
    let p = at + 27 + n;
    for (const l of lacing) {
      pending.push(...b.subarray(p, p + l));
      p += l;
      if (l < 255) { packets.push(new Uint8Array(pending)); pending = []; }
    }
    at += len;
  }
  return { pages, packets };
}

const packet = (toc: number, length: number, fill = 7) => { const p = new Uint8Array(length).fill(fill); p[0] = toc; return p; };

describe('WebM to Ogg', () => {
  it('counts the samples in an Opus packet', () => {
    expect(opusSamples(packet(0xf8, 10))).toBe(960); // CELT 20 ms, one frame
    expect(opusSamples(packet(0x08, 10))).toBe(960); // SILK 20 ms
    expect(opusSamples(packet(0xf1, 10))).toBe(960); // CELT 10 ms, two frames
    expect(opusSamples(new Uint8Array([0xfb, 3, 0]))).toBe(2880); // three 20 ms frames
  });

  it('repackages the Opus packets of a live recording without touching them', () => {
    const packets = [packet(0xf8, 80, 1), packet(0xf8, 300, 2), packet(0xf8, 255, 3), ...Array.from({ length: 120 }, (_, i) => packet(0xf8, 60 + i, i))];
    const { pages, packets: out } = readOgg(webmToOgg(webm(packets)));
    expect(new TextDecoder().decode(out[0]!.subarray(0, 8))).toBe('OpusHead');
    expect(new TextDecoder().decode(out[1]!.subarray(0, 8))).toBe('OpusTags');
    expect(out.slice(2)).toEqual(packets);
    expect(pages[0]!.flags).toBe(0x02);
    expect(pages.at(-1)!.flags).toBe(0x04);
    expect(pages.map((p) => p.seq)).toEqual(pages.map((_, i) => i));
    expect(pages.at(-1)!.granule).toBe(312 + 960 * packets.length);
    const granules = pages.slice(2).map((p) => p.granule);
    expect([...granules].sort((a, b) => a - b)).toEqual(granules);
  });

  it('writes its own OpusHead when the WebM has none, from CodecDelay', () => {
    const { packets } = readOgg(webmToOgg(webm([packet(0xf8, 40)], { codecPrivate: false })));
    const head = packets[0]!;
    expect(new DataView(head.buffer, head.byteOffset).getUint16(10, true)).toBe(312);
    expect(head[9]).toBe(1);
  });

  it('sends what Gemini lists, falling back when WebM cannot be read', () => {
    expect(forGemini({ bytes: webm([packet(0xf8, 40)]), mime: 'audio/webm;codecs=opus' }).mime).toBe('audio/ogg');
    expect(forGemini({ bytes: new Uint8Array([1, 2, 3]), mime: 'audio/webm' })).toMatchObject({ mime: 'video/webm' });
    expect(forGemini({ bytes: new Uint8Array(4), mime: 'audio/mp4' }).mime).toBe('video/mp4');
    expect(forGemini({ bytes: new Uint8Array(4), mime: 'audio/ogg; codecs=opus' }).mime).toBe('audio/ogg');
  });
});

describe('Gemini recordings', () => {
  type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
  function fakeGemini() {
    const calls: Call[] = [];
    const fetch = (async (url: string, init: RequestInit = {}) => {
      const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      calls.push({ url, method, headers, body });
      if (url.endsWith('/upload/v1beta/files')) return new Response('{}', { headers: { 'x-goog-upload-url': `https://up.example/${calls.length}` } });
      if (url.startsWith('https://up.example/')) return Response.json({ file: { uri: `https://files/${url.split('/').pop()}`, name: `files/f${url.split('/').pop()}`, state: 'ACTIVE' } });
      if (url.includes(':generateContent')) return Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 } });
      if (method === 'DELETE') return new Response('{}');
      return new Response('not found', { status: 404 });
    }) as typeof globalThis.fetch;
    return { calls, llm: new GeminiLlm({ apiKey: 'k', model: 'gemini-2.5-flash', fetch }) };
  }
  const ask = (llm: GeminiLlm, attachments: { label: string; bytes: Uint8Array; mime: string }[]) =>
    llm.complete({ system: 's', messages: [{ role: 'user', content: 'listen', attachments }] });

  it('sends small recordings inline, WebM as Ogg', async () => {
    const { calls, llm } = fakeGemini();
    await ask(llm, [{ label: 'A1', bytes: webm([packet(0xf8, 40)]), mime: 'audio/webm' }]);
    expect(calls).toHaveLength(1);
    const parts = (calls[0]!.body as { contents: { parts: unknown[] }[] }).contents[0]!.parts;
    expect(parts[1]).toEqual({ text: 'A1:' });
    expect(parts[2]).toMatchObject({ inlineData: { mimeType: 'audio/ogg' } });
  });

  it('uploads large recordings with the Files API and deletes them after', async () => {
    const { calls, llm } = fakeGemini();
    const big = new Uint8Array(GEMINI_INLINE_BYTES / 2 + 1);
    const r = await ask(llm, [{ label: 'A1', bytes: big, mime: 'audio/mpeg' }, { label: 'A2', bytes: big, mime: 'audio/mpeg' }]);
    expect(r.text).toBe('ok');
    const start = calls.find((c) => c.url.endsWith('/upload/v1beta/files'))!;
    expect(start.headers).toMatchObject({ 'x-goog-upload-protocol': 'resumable', 'x-goog-upload-command': 'start', 'x-goog-upload-header-content-type': 'audio/mpeg' });
    const gen = calls.find((c) => c.url.includes(':generateContent'))!;
    const parts = (gen.body as { contents: { parts: Record<string, unknown>[] }[] }).contents[0]!.parts;
    expect(parts.filter((p) => 'fileData' in p)).toHaveLength(2);
    expect(parts.some((p) => 'inlineData' in p)).toBe(false);
    await new Promise((ok) => setTimeout(ok, 0));
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toHaveLength(2);
  });
});
