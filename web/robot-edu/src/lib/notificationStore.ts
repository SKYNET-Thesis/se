import { useSyncExternalStore } from 'react';

/**
 * Which notifications a person has read and which they have already been told about, kept in this browser per user.
 * It is a small external store so every bell, the popover and the toast host agree at once, and a refresh changes nothing.
 */
interface StoredState { read: string[]; seen: string[]; baselined: boolean }
const PREFIX = 'vista.notifications.v1.';
const listeners = new Set<() => void>();
const cache = new Map<string, StoredState>();
const empty: StoredState = { read: [], seen: [], baselined: false };

function load(userId: string): StoredState {
  const hit = cache.get(userId); if (hit) return hit;
  let value = empty;
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(PREFIX + userId) ?? 'null') as Partial<StoredState> | null;
    if (raw && Array.isArray(raw.read) && Array.isArray(raw.seen)) value = { read: raw.read.map(String), seen: raw.seen.map(String), baselined: raw.baselined === true };
  } catch { /* unreadable storage: start empty */ }
  cache.set(userId, value); return value;
}
function save(userId: string, value: StoredState) {
  cache.set(userId, value);
  try { globalThis.localStorage?.setItem(PREFIX + userId, JSON.stringify(value)); } catch { /* storage full or blocked: still correct for this tab */ }
  listeners.forEach((listener) => listener());
}
const CAP = 500; // oldest ids fall away; an id that left the feed is never needed again
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])].slice(-CAP);

export function useNotificationRecord(userId: string | undefined): StoredState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => (userId ? load(userId) : empty), () => empty);
}
export function markRead(userId: string, ids: string[]) { const rec = load(userId); if (ids.some((id) => !rec.read.includes(id))) save(userId, { ...rec, read: union(rec.read, ids) }); }
export function markSeen(userId: string, ids: string[]) { const rec = load(userId); if (ids.some((id) => !rec.seen.includes(id))) save(userId, { ...rec, seen: union(rec.seen, ids) }); }
/**
 * First time this person's inbox is built: finished history (a graded work, a received submission) starts read, and everything present is
 * already "seen", so the badge and the toasts are about what is new, not about everything that ever happened.
 */
export function baseline(userId: string, historicIds: string[], allIds: string[]) {
  if (load(userId).baselined) return;
  save(userId, { read: historicIds.slice(-CAP), seen: allIds.slice(-CAP), baselined: true });
}
export function resetNotificationStoreForTests() { cache.clear(); listeners.clear(); }
