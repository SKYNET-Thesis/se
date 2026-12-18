import { sha256Stream } from './sha256-core';

export interface FileHashJob { promise: Promise<string>; cancel(): void }
export class HashCancelled extends Error { constructor() { super('HASH_CANCELLED'); } }

/**
 * SHA-256 of a local file, computed in the browser while the file is streamed in chunks (memory stays small, the page stays responsive). In a browser this runs in
 * a Web Worker; where Workers are unavailable it falls back to the same code on the page's thread, yielding between chunks. The file is never uploaded.
 */
export function hashFile(file: Blob, onProgress: (bytes: number, total: number) => void): FileHashJob {
  let cancelled = false;
  let worker: Worker | null = null;
  const total = file.size;
  const promise = new Promise<string>((resolve, reject) => {
    if (typeof Worker !== 'undefined') {
      try {
        worker = new Worker(new URL('./sha256.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<{ type: string; bytes?: number; sha256?: string; message?: string }>) => {
          const m = e.data;
          if (m.type === 'progress') onProgress(m.bytes ?? 0, total);
          else if (m.type === 'done') { worker?.terminate(); resolve(m.sha256!); }
          else if (m.type === 'cancelled') { worker?.terminate(); reject(new HashCancelled()); }
          else { worker?.terminate(); reject(new Error(m.message ?? 'HASH_FAILED')); }
        };
        worker.onerror = () => { worker?.terminate(); reject(new Error('HASH_FAILED')); };
        worker.postMessage({ type: 'hash', file });
        return;
      } catch { worker = null; }
    }
    const reader = file.stream().getReader();
    const yielding = { read: async () => { await new Promise((r) => setTimeout(r, 0)); return reader.read(); } };
    sha256Stream(yielding, (b) => onProgress(b, total), () => cancelled).then((h) => (h === null ? reject(new HashCancelled()) : resolve(h)), reject);
  });
  return { promise, cancel() { cancelled = true; worker?.postMessage({ type: 'cancel' }); } };
}
