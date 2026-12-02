/**
 * QB-01: points typed or imported for a question (CSV/XLSX `points`) are only known on the client, so they must survive a reload.
 * They are kept per quiz lesson in localStorage, validated on read (0.01–1000, at most two decimals), and never trusted beyond that: the
 * server still validates the value that is actually sent when a question is added.
 */
const PREFIX = 'vista:quiz-points:';
const MAX_ENTRIES = 500;

export const isValidPoints = (value: unknown): boolean => {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0.01 && n <= 1000 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-9;
};

const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function loadPointsDraft(lessonId: string): Record<string, string> {
  try {
    const raw = storage()?.getItem(PREFIX + lessonId);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => isValidPoints(v)).slice(-MAX_ENTRIES)) as Record<string, string>;
  } catch { return {}; }
}

export function savePointsDraft(lessonId: string, draft: Record<string, string>): void {
  try {
    const keep = Object.entries(draft).filter(([, v]) => isValidPoints(v)).slice(-MAX_ENTRIES);
    storage()?.setItem(PREFIX + lessonId, JSON.stringify(Object.fromEntries(keep)));
  } catch { /* storage full or blocked: points still work for this session */ }
}
