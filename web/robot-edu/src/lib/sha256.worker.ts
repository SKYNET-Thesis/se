/// <reference lib="webworker" />
import { sha256Stream } from './sha256-core';

/** Runs off the page's thread, so hashing a large checkpoint never freezes the UI. The file is read locally; nothing leaves the browser. */
let cancelled = false;
self.onmessage = async (event: MessageEvent<{ type: 'hash'; file: Blob } | { type: 'cancel' }>) => {
  const msg = event.data;
  if (msg.type === 'cancel') { cancelled = true; return; }
  cancelled = false;
  try {
    const reader = msg.file.stream().getReader();
    let last = 0;
    const hash = await sha256Stream(reader, (bytes) => { const now = Date.now(); if (now - last > 120 || bytes === msg.file.size) { last = now; (self as unknown as Worker).postMessage({ type: 'progress', bytes }); } }, () => cancelled);
    (self as unknown as Worker).postMessage(hash === null ? { type: 'cancelled' } : { type: 'done', sha256: hash });
  } catch (error) { (self as unknown as Worker).postMessage({ type: 'error', message: error instanceof Error ? error.message : 'read failed' }); }
};
