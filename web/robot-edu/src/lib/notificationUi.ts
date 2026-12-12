import { useSyncExternalStore } from 'react';

/**
 * One small piece of shared UI state: "open the Notification Center on this notification" (a toast was clicked). Read state itself lives on the
 * server; nothing about notifications is kept in the browser.
 */
interface Request { id: string; nonce: number }
let current: Request | null = null;
let nonce = 0;
const listeners = new Set<() => void>();
export function requestNotificationDetail(id: string) { current = { id, nonce: ++nonce }; listeners.forEach((listener) => listener()); }
export function useNotificationDetailRequest(): Request | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current, () => null);
}
export function resetNotificationUiForTests() { current = null; listeners.clear(); }
