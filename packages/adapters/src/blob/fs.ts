// Filesystem blob store (Node only, kept apart so Workers bundles never import node:fs).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { BlobStore } from '@isim/core';

export class FsBlobStore implements BlobStore {
  private readonly root: string;
  constructor(root: string) { this.root = resolve(root); }
  private path(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + '/')) throw new Error('bad blob key');
    return p;
  }
  async put(key: string, bytes: Uint8Array, mime: string) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
    await writeFile(`${p}.mime`, mime);
  }
  async get(key: string) {
    try {
      const p = this.path(key);
      const [bytes, mime] = await Promise.all([readFile(p), readFile(`${p}.mime`, 'utf8').catch(() => 'application/octet-stream')]);
      return { bytes: new Uint8Array(bytes), mime };
    } catch { return null; }
  }
  async remove(key: string) {
    const p = this.path(key);
    await Promise.all([rm(p, { force: true }), rm(`${p}.mime`, { force: true })]);
  }
  async removePrefix(prefix: string) {
    await rm(this.path(prefix.replace(/\/$/, '')), { recursive: true, force: true });
  }
}
