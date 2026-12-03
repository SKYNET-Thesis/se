import { useState } from 'react';
import { Button } from '../ui/Button';
import { validText } from '../../lib/supportModel';

/** One text box + send button. Text is plain (React escapes it everywhere it is shown). */
export function MessageForm({ label, submitLabel, max = 4000, onSend }: { label: string; submitLabel: string; max?: number; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { await onSend(text.trim()); setText(''); } finally { setBusy(false); } };
  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium">{label}
        <textarea className="mt-1 block min-h-20 w-full rounded-md border border-line bg-surface p-2 text-sm font-normal" value={text} maxLength={max} onChange={(e) => setText(e.target.value)} />
      </label>
      <Button variant="primary" size="sm" loading={busy} disabled={busy || !validText(text, 1, max)} onClick={send}>{submitLabel}</Button>
    </div>);
}
