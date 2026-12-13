// Blob stores for recordings: R2 in production, filesystem locally, memory in tests.
import type { BlobStore } from '@isim/core';

export class MemoryBlobStore implements BlobStore {
  private readonly m = new Map<string, { bytes: Uint8Array; mime: string }>();
  async put(key: string, bytes: Uint8Array, mime: string) { this.m.set(key, { bytes, mime }); }
  async get(key: string) { return this.m.get(key) ?? null; }
  async remove(key: string) { this.m.delete(key); }
  async removePrefix(prefix: string) { for (const k of [...this.m.keys()]) if (k.startsWith(prefix)) this.m.delete(k); }
}

export interface R2Like {
  put(key: string, value: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  delete(key: string | string[]): Promise<unknown>;
  list(opts?: { prefix?: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated?: boolean; cursor?: string }>;
}

export class R2BlobStore implements BlobStore {
  constructor(private readonly bucket: R2Like) {}
  async put(key: string, bytes: Uint8Array, mime: string) {
    await this.bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
  }
  async get(key: string) {
    const o = await this.bucket.get(key);
    if (!o) return null;
    return { bytes: new Uint8Array(await o.arrayBuffer()), mime: o.httpMetadata?.contentType ?? 'application/octet-stream' };
  }
  async remove(key: string) { await this.bucket.delete(key); }
  async removePrefix(prefix: string) {
    let cursor: string | undefined;
    for (;;) {
      const page = await this.bucket.list({ prefix, cursor });
      const keys = page.objects.map((o) => o.key);
      if (keys.length) await this.bucket.delete(keys);
      if (!page.truncated || !page.cursor) return;
      cursor = page.cursor;
    }
  }
}
