export type Notice = { tone: 'ok' | 'error'; text: string };

export const saved = (text: string): Notice => ({ tone: 'ok', text });
export const failed = (error: unknown, fallback: string): Notice => ({ tone: 'error', text: error instanceof Error ? error.message : fallback });

/** Result of a save action. A failure is announced as an alert and never styled like a success. */
export function SaveNotice({ notice, className = '' }: { notice: Notice | null; className?: string }) {
  if (!notice) return null;
  return notice.tone === 'error'
    ? <p role="alert" className={`text-sm text-danger ${className}`.trim()}>{notice.text}</p>
    : <p role="status" className={`text-sm text-ok ${className}`.trim()}>{notice.text}</p>;
}
