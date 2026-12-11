import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { inputClasses } from '../ui/Field';
import { pythonLabApi } from '../../lib/pythonLabApi';
import { pythonLabAssignmentPath, type PythonAssignment } from '../../lib/pythonLabModel';
import { pythonDraftKey } from '../../lib/pythonDraft';

interface Props {
  python: string;
  token: string;
  assignments: PythonAssignment[];
  /** The Blockly practical the blocks belong to, if any: it is still handed in from the Blockly Lab. */
  fromBlocklyAssignment?: boolean;
}

/** The Python the student already has at a destination: their saved draft, or (for an assignment) the latest run they have not handed in. */
async function savedProgram(token: string, assignmentId: string): Promise<string | null> {
  try { const draft = localStorage.getItem(pythonDraftKey(assignmentId)); if (draft) return draft; } catch { return null; }
  if (!assignmentId) return null;
  const jobs = await pythonLabApi.list(token);
  return jobs.find((j) => j.assignmentContext?.classroomAssignmentId === assignmentId && !j.submission?.submissionId)?.source ?? null;
}

/**
 * "Copy Python" and "Continue in Python" for the program generated from the blocks. Continuing only puts the text into the Python Lab's editor: nothing is run or
 * submitted, the blocks stay as they are, and Python the student already saved there is never replaced without being asked.
 */
export function ContinueInPython({ python, token, assignments, fromBlocklyAssignment }: Props) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [conflict, setConflict] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const targets = assignments.filter((a) => a.language !== 'blockly');
  const path = target ? pythonLabAssignmentPath(target) : '/python-lab';

  const copy = async () => {
    try { await navigator.clipboard.writeText(python); setCopied('ok'); } catch { setCopied('failed'); }
    window.setTimeout(() => setCopied(null), 4000);
  };
  const close = () => { setOpen(false); setConflict(false); setError(null); };
  const write = () => {
    try { localStorage.setItem(pythonDraftKey(target), python); } catch { setError('This browser could not save the program. Use Copy Python and paste it into the Python Lab.'); return; }
    navigate(path, { state: { fromBlocks: true } });
  };
  const proceed = async () => {
    setError(null); setChecking(true);
    try {
      const saved = await savedProgram(token, target);
      if (saved && saved !== python) setConflict(true); else write();
    } catch { setError('Could not check the Python you already have there. Try again.'); }
    finally { setChecking(false); }
  };

  return (
    <>
      <span className="text-xs text-ink-muted" role="status" data-testid="copy-note">{copied === 'ok' ? 'Copied.' : copied === 'failed' ? 'Could not copy. Select the code and press Ctrl+C.' : ''}</span>
      <Button size="sm" variant="ghost" onClick={copy}>Copy Python</Button>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Continue in Python</Button>
      <Dialog open={open} onClose={close} title="Continue in Python" size="sm"
        description="This program opens in the Python Lab, where you can edit and run it. Your blocks stay as they are, and nothing is run or submitted."
        footer={conflict ? (<>
          <Button size="sm" variant="ghost" onClick={close}>Cancel</Button>
          <Button size="sm" variant="secondary" onClick={() => navigate(path)}>Keep my saved code</Button>
          <Button size="sm" variant="danger" onClick={write}>Replace with block Python</Button>
        </>) : (<>
          <Button size="sm" variant="ghost" onClick={close}>Cancel</Button>
          <Button size="sm" variant="primary" onClick={proceed} loading={checking} disabled={checking}>Open in Python Lab</Button>
        </>)}>
        <div className="space-y-3 text-sm text-ink">
          <label className="block"><span className="text-label">Open it in</span>
            <select data-testid="continue-target" className={`${inputClasses} mt-1`} value={target} onChange={(e) => { setTarget(e.target.value); setConflict(false); setError(null); }}>
              <option value="">Practice workspace (not handed in)</option>
              {targets.map((a) => <option key={a.classroomAssignmentId} value={a.classroomAssignmentId}>{a.title} — {a.classroomName}</option>)}
            </select>
          </label>
          {fromBlocklyAssignment && <p className="text-ink-muted">This Blockly assignment is still handed in here, with your blocks.</p>}
          {conflict && <p role="alert" className="text-warn" data-testid="continue-conflict">You already have different Python saved there. Replacing it overwrites the text in that editor.</p>}
          {error && <p role="alert" className="text-danger">{error}</p>}
        </div>
      </Dialog>
    </>
  );
}
