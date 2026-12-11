// Recordings in a shape Gemini accepts. Browsers record WebM/Opus (Chrome,
// Firefox on some systems), MP4/AAC (Safari) or Ogg/Opus (Firefox). Gemini's
// audio list is WAV, MP3, AIFF, AAC, Ogg and FLAC, so WebM is repackaged into
// Ogg here: the same Opus packets in a different container, no decoding, no
// quality loss, a few milliseconds of work. MP4 goes as video/mp4, which
// Gemini lists as a video type and reads the sound track of.

export interface Recording { bytes: Uint8Array; mime: string }

/** "audio/webm;codecs=opus" → "audio/webm". */
export const bareMime = (mime: string) => mime.split(';')[0]!.trim().toLowerCase();

/** The recording as Gemini wants it. Never throws: if WebM cannot be read it is sent as video/webm, also on Gemini's list. */
export function forGemini(r: Recording): Recording {
  const mime = bareMime(r.mime);
  if (mime === 'audio/webm' || mime === 'video/webm') {
    try {
      return { bytes: webmToOgg(r.bytes), mime: 'audio/ogg' };
    } catch {
      return { bytes: r.bytes, mime: 'video/webm' };
    }
  }
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a' || mime === 'audio/m4a') return { bytes: r.bytes, mime: 'video/mp4' };
  return { bytes: r.bytes, mime };
}

const CHAT_FORMATS: Record<string, string> = {
  'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'video/mp4': 'm4a',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
  'audio/flac': 'flac', 'audio/aac': 'aac', 'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff',
};

/**
 * The recording as an OpenAI-style `input_audio` part wants it (OpenRouter
 * and friends): bytes plus a format name. WebM is not on those lists, so it
 * is repackaged as Ogg, like for Gemini. Throws if WebM cannot be read.
 */
export function forAudioChat(r: Recording): { bytes: Uint8Array; format: string } {
  const mime = bareMime(r.mime);
  if (mime === 'audio/webm' || mime === 'video/webm') return { bytes: webmToOgg(r.bytes), format: 'ogg' };
  const format = CHAT_FORMATS[mime];
  if (!format) throw new Error(`cannot send a ${mime} recording as input_audio`);
  return { bytes: r.bytes, format };
}

// ── WebM (Matroska) reading ────────────────────────────────────────────────

const ID = {
  Segment: 0x18538067, Cluster: 0x1f43b675, Tracks: 0x1654ae6b, TrackEntry: 0xae, BlockGroup: 0xa0, Audio: 0xe1, EBML: 0x1a45dfa3,
  TrackNumber: 0xd7, CodecID: 0x86, CodecPrivate: 0x63a2, CodecDelay: 0x56aa, Channels: 0x9f, SamplingFrequency: 0xb5,
  SimpleBlock: 0xa3, Block: 0xa1,
};
/** Elements whose children are read in place, so unknown sizes (live recordings) need no special handling. */
const OPEN = new Set([ID.Segment, ID.Cluster, ID.Tracks, ID.TrackEntry, ID.BlockGroup, ID.Audio]);

function vint(b: Uint8Array, at: number, keepMarker: boolean): { value: number; length: number; unknown: boolean } {
  const first = b[at];
  if (first === undefined) throw new Error('webm: truncated');
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8 || at + length > b.length) throw new Error('webm: bad size');
  let value = keepMarker ? first : first & (0xff >> length);
  let ones = value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    const x = b[at + i]!;
    value = value * 256 + x;
    if (x !== 0xff) ones = false;
  }
  return { value, length, unknown: !keepMarker && ones };
}

const uint = (b: Uint8Array) => b.reduce((n, x) => n * 256 + x, 0);

interface OpusTrack { number: number; head: Uint8Array | null; channels: number; rate: number; delayNs: number }

/** The Opus packets of the first Opus track, in order. */
export function readWebmOpus(b: Uint8Array): { track: OpusTrack; packets: Uint8Array[] } {
  const tracks: OpusTrack[] = [];
  let cur: (OpusTrack & { codec: string }) | null = null;
  const blocks: Uint8Array[] = [];
  let at = 0;
  while (at < b.length) {
    let id, size;
    try {
      id = vint(b, at, true);
      size = vint(b, at + id.length, false);
    } catch {
      break; // a recording cut off mid-element: keep what was read
    }
    const start = at + id.length + size.length;
    if (id.value === ID.TrackEntry) {
      if (cur?.codec === 'A_OPUS') tracks.push(cur);
      cur = { number: 0, head: null, channels: 1, rate: 48000, delayNs: 0, codec: '' };
    }
    if (OPEN.has(id.value) || size.unknown) { at = start; continue; }
    const data = b.subarray(start, Math.min(start + size.value, b.length));
    at = start + size.value;
    if (cur) {
      if (id.value === ID.TrackNumber) cur.number = uint(data);
      else if (id.value === ID.CodecID) cur.codec = new TextDecoder().decode(data);
      else if (id.value === ID.CodecPrivate) cur.head = data;
      else if (id.value === ID.CodecDelay) cur.delayNs = uint(data);
      else if (id.value === ID.Channels) cur.channels = uint(data);
      else if (id.value === ID.SamplingFrequency) {
        const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
        cur.rate = Math.round(data.length === 4 ? v.getFloat32(0) : v.getFloat64(0));
      }
    }
    if (id.value === ID.SimpleBlock || id.value === ID.Block) blocks.push(data);
  }
  if (cur?.codec === 'A_OPUS') tracks.push(cur);
  const track = tracks[0];
  if (!track) throw new Error('webm: no Opus track');
  const packets: Uint8Array[] = [];
  for (const d of blocks) {
    const n = vint(d, 0, false);
    if (n.value !== track.number) continue;
    const flags = d[n.length + 2]!;
    if (flags & 0x06) throw new Error('webm: laced blocks are not supported');
    const frame = d.subarray(n.length + 3);
    if (frame.length) packets.push(frame);
  }
  if (packets.length === 0) throw new Error('webm: no audio');
  return { track, packets };
}

// ── Ogg writing ────────────────────────────────────────────────────────────

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0;
  for (const x of b) c = ((c << 8) ^ CRC[((c >>> 24) ^ x) & 0xff]!) >>> 0;
  return c;
}

/** Samples at 48 kHz in one Opus packet, from its TOC byte (RFC 6716 §3.1). */
export function opusSamples(p: Uint8Array): number {
  const toc = p[0]!;
  const config = toc >> 3;
  const tenths = config < 12 ? [100, 200, 400, 600][config & 3]! : config < 16 ? [100, 200][config & 1]! : [25, 50, 100, 200][config & 3]!;
  const c = toc & 3;
  const frames = c === 0 ? 1 : c === 3 ? (p[1] ?? 0) & 0x3f : 2;
  return (frames * tenths * 48) / 10;
}

function opusHead(t: OpusTrack): Uint8Array {
  if (t.head && t.head.length >= 19 && new TextDecoder().decode(t.head.subarray(0, 8)) === 'OpusHead') return t.head;
  const h = new Uint8Array(19);
  const v = new DataView(h.buffer);
  h.set(new TextEncoder().encode('OpusHead'));
  h[8] = 1;
  h[9] = t.channels;
  v.setUint16(10, t.delayNs ? Math.round((t.delayNs * 48000) / 1e9) : 312, true);
  v.setUint32(12, t.rate, true);
  return h;
}

function opusTags(): Uint8Array {
  const vendor = new TextEncoder().encode('isim');
  const t = new Uint8Array(8 + 4 + vendor.length + 4);
  t.set(new TextEncoder().encode('OpusTags'));
  new DataView(t.buffer).setUint32(8, vendor.length, true);
  t.set(vendor, 12);
  return t;
}

function page(packets: Uint8Array[], granule: number, seq: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    for (let n = p.length; ; n -= 255) {
      lacing.push(Math.min(n, 255));
      if (n < 255) break;
    }
  }
  const size = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + size);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53]); // "OggS"
  out[5] = flags;
  v.setUint32(6, granule % 0x100000000, true);
  v.setUint32(10, Math.floor(granule / 0x100000000), true);
  v.setUint32(14, 0x15151515, true); // stream serial number
  v.setUint32(18, seq, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) { out.set(p, at); at += p.length; }
  v.setUint32(22, crc32(out), true);
  return out;
}

const segments = (p: Uint8Array) => Math.floor(p.length / 255) + 1;

/** WebM/Opus → Ogg/Opus (RFC 7845). Throws if the WebM holds no Opus audio. */
export function webmToOgg(webm: Uint8Array): Uint8Array {
  const { track, packets } = readWebmOpus(webm);
  const head = opusHead(track);
  const pages = [page([head], 0, 0, 0x02), page([opusTags()], 0, 1, 0)];
  let granule = new DataView(head.buffer, head.byteOffset).getUint16(10, true);
  let batch: Uint8Array[] = [];
  let used = 0;
  const flush = (last: boolean) => {
    pages.push(page(batch, granule, pages.length, last ? 0x04 : 0));
    batch = [];
    used = 0;
  };
  packets.forEach((p, i) => {
    if (batch.length && (used + segments(p) > 255 || batch.length >= 50)) flush(false);
    batch.push(p);
    used += segments(p);
    granule += opusSamples(p);
    if (i === packets.length - 1) flush(true);
  });
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}
