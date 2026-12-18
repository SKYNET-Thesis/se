import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sha256, sha256Stream } from './sha256-core';

const node = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const feed = (b: Uint8Array, sizes: number[]) => { const h = new Sha256(); let o = 0; for (const s of sizes) { h.update(b.subarray(o, o + s)); o += s; } h.update(b.subarray(o)); return h.digest(); };
const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

describe('incremental SHA-256', () => {
  it('matches the standard test vectors', () => {
    expect(new Sha256().digest()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(new Sha256().update(new TextEncoder().encode('abc')).digest()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('equals Node crypto for lengths around the block and padding boundaries, whatever the chunking', () => {
    for (const n of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 70000]) {
      const b = bytes(n);
      expect(feed(b, [])).toBe(node(b));
      expect(feed(b, [1, 7, 64, 3, 129])).toBe(node(b));
    }
  });
  it('hashes a stream chunk by chunk, reports progress and can be cancelled', async () => {
    const b = bytes(5000);
    const chunks = [b.subarray(0, 1700), b.subarray(1700, 3333), b.subarray(3333)];
    const make = () => { let i = 0; return { read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }) }; };
    const seen: number[] = [];
    expect(await sha256Stream(make(), (n) => seen.push(n))).toBe(node(b));
    expect(seen).toEqual([1700, 3333, 5000]);
    expect(await sha256Stream(make(), (_n) => undefined, () => true)).toBeNull();
  });
});
