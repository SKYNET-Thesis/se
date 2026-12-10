import { useState } from 'react';
import { assignmentApi } from '../../lib/api';
import { Button } from '../ui/Button';
import { inputClasses } from '../ui/Field';

/** Instructor setting of a Python practical: whether students may open hints, and the text of the three progressive hints. */
export function HintsSettings({ classroomId, assignmentId, token, initialHints, initialEnabled, onSaved }: { classroomId: string; assignmentId: string; token: string; initialHints: string[]; initialEnabled: boolean; onSaved?: () => void }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [hints, setHints] = useState(() => [0, 1, 2].map((i) => initialHints[i] ?? ''));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (body: { hintsEnabled?: boolean; hints?: string[] }, apply?: () => void) => {
    setSaving(true); setMessage(null);
    try { await assignmentApi.update(classroomId, assignmentId, token, body); apply?.(); setMessage({ ok: true, text: 'Saved.' }); onSaved?.(); }
    catch (cause) { setMessage({ ok: false, text: cause instanceof Error ? cause.message : 'The setting could not be saved.' }); }
    finally { setSaving(false); }
  };
  return (
    <div className="mt-4 space-y-3 rounded-lg border border-line p-4" data-testid="hints-settings">
      <label className="flex items-start gap-3 text-sm text-ink">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={enabled} disabled={saving} onChange={(event) => { const next = event.target.checked; void save({ hintsEnabled: next }, () => setEnabled(next)); }} aria-label="Show hints to students" />
        <span><strong className="font-medium">Show hints to students</strong><span className="block text-ink-muted">Students open them one at a time. When this is off, hints are not sent to students at all.</span></span>
      </label>
      {hints.map((hint, i) => (
        <label key={i} className="block text-xs text-ink-muted">Hint {i + 1}
          <textarea className={`${inputClasses} mt-1`} rows={2} maxLength={1000} value={hint} aria-label={`Hint ${i + 1}`} onChange={(event) => setHints(hints.map((h, n) => (n === i ? event.target.value : h)))} />
        </label>
      ))}
      <div className="flex items-center gap-3">
        <Button size="sm" variant="secondary" loading={saving} disabled={saving} onClick={() => void save({ hints: hints.map((h) => h.trim()).filter(Boolean) })}>Save hints</Button>
        {message && <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-ok' : 'text-danger'}`}>{message.text}</p>}
      </div>
      <p className="text-xs text-ink-subtle">Do not write the full solution in a hint.</p>
    </div>
  );
}
