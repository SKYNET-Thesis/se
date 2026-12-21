import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../ui/Alert';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, inputClasses } from '../ui/Field';
import { ApiError } from '../../lib/api';
import { codingStudioApi, type CodingClassroom } from '../../lib/codingStudioApi';
import { reviewBlocker } from '../../lib/codingStudioModel';
import { evaluationOf, newIdempotencyKey, type PythonJob } from '../../lib/pythonLabModel';

/**
 * "Submit for Review": the Student's own program (no assignment, course or lab needed) goes to an Instructor of one of their classes together with the MuJoCo run
 * that proved it. The server freezes the program as it ran; an Instructor decides separately whether it may ever touch a robot.
 */
export function SubmitForReviewDialog({ open, onClose, token, job, currentSource, language, blocklyWorkspace, previousRequestId, defaultTitle = '' }: {
  open: boolean; onClose: () => void; token: string; job: PythonJob | null; currentSource: string; language: 'python' | 'blockly';
  blocklyWorkspace?: Record<string, unknown> | null; previousRequestId?: string | null; defaultTitle?: string;
}) {
  const [classrooms, setClassrooms] = useState<CodingClassroom[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [instructorId, setInstructorId] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey());   // one key per dialog: a double click or a retry returns the same request
  const inflight = useRef(false);

  useEffect(() => {
    if (!open || !token) return;
    let alive = true;
    setLoadError(null);
    codingStudioApi.classrooms(token).then((list) => { if (!alive) return; setClassrooms(list); setClassroomId((c) => c || list.find((x) => x.instructors.length > 0)?.classroomId || list[0]?.classroomId || ''); })
      .catch((e) => { if (alive) setLoadError(e instanceof ApiError ? e.message : 'Could not load your classes.'); });
    return () => { alive = false; };
  }, [open, token]);
  useEffect(() => { if (open) { key.current = newIdempotencyKey(); setSent(null); setError(null); setTitle((t) => t || defaultTitle); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const classroom = classrooms?.find((c) => c.classroomId === classroomId) ?? null;
  const blocker = useMemo(() => reviewBlocker(job, currentSource), [job, currentSource]);
  const noInstructor = Boolean(classroom && classroom.instructors.length === 0);
  // The review always goes to ONE named Instructor of the class: the only one is chosen for the Student, several need a deliberate choice, and nobody outside the class can be picked.
  const onlyInstructor = classroom && classroom.instructors.length === 1 ? classroom.instructors[0]! : null;
  const chosenInstructor = onlyInstructor?.userId ?? (classroom?.instructors.some((i) => i.userId === instructorId) ? instructorId : '');
  const sim = job?.result?.simulation as { engine?: string; duration_s?: number; mjSteps?: number; maxTrackingErrorDeg?: number; collisions?: unknown[] } | undefined;
  const verdict = evaluationOf(job)?.verdict ?? null;
  const ready = !blocker && Boolean(classroom) && !noInstructor && title.trim().length > 0 && Boolean(chosenInstructor) && !sending && !sent;

  const send = async () => {
    if (!job || inflight.current || !ready) return;
    inflight.current = true; setSending(true); setError(null);
    try {
      const r = await codingStudioApi.submit(token, {
        jobId: job.id, sourceSha256: job.sourceSha256, classroomId, instructorUserId: chosenInstructor, title: title.trim(), description: description.trim() || undefined,
        idempotencyKey: key.current, blocklyWorkspace: language === 'blockly' ? blocklyWorkspace ?? undefined : undefined, previousRequestId: previousRequestId ?? undefined,
      });
      setSent(r.id);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not send the program for review.'); }
    finally { inflight.current = false; setSending(false); }
  };

  return (
    <Dialog open={open} onClose={() => { if (!sending) onClose(); }} size="lg" title="Submit for Review"
      description="Send this program to an Instructor of your class. It is not an assignment: nothing is graded into your course, and it never moves a robot by itself."
      footer={sent
        ? <><Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to="/coding-requests">Open My Requests</Link><Button onClick={onClose}>Close</Button></>
        : <><Button variant="secondary" disabled={sending} onClick={onClose}>Cancel</Button><Button loading={sending} disabled={!ready} onClick={send}>Send for review</Button></>}>
      <div className="space-y-4 text-sm" data-testid="submit-review-dialog">
        {sent ? <Alert tone="ok" title="Sent for review">Your Instructor can now read the program and its simulation. You can follow it in My Requests.</Alert> : (<>
          {blocker && <Alert tone="warn" title="Not ready to send">{blocker}</Alert>}
          {loadError && <Alert tone="danger">{loadError}</Alert>}
          {classrooms && classrooms.length === 0 && <Alert tone="warn" title="No class found">You are not an active member of a class, so there is nobody to review this program. Contact your School Admin.</Alert>}
          <Field label="Title" required>{(p) => <input {...p} className={inputClasses} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Pick and place demo" />}</Field>
          <Field label="What should the Instructor look at? (optional)">{(p) => <textarea {...p} className={inputClasses} rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Class" required>{(p) => (
              <select {...p} className={inputClasses} value={classroomId} onChange={(e) => { setClassroomId(e.target.value); setInstructorId(''); }}>
                {(classrooms ?? []).map((c) => <option key={c.classroomId} value={c.classroomId}>{c.name}</option>)}
              </select>)}</Field>
            <Field label="Instructor" required hint={classroom && classroom.instructors.length > 1 ? 'Choose who reviews this program. Only Instructors of this class are listed.' : undefined}>{(p) => onlyInstructor
              ? <input {...p} className={inputClasses} value={onlyInstructor.name} readOnly aria-readonly="true" />
              : (
                <select {...p} className={inputClasses} value={chosenInstructor} onChange={(e) => setInstructorId(e.target.value)} disabled={noInstructor}>
                  <option value="" disabled>{noInstructor ? 'No Instructor assigned' : 'Choose an Instructor'}</option>
                  {classroom?.instructors.map((i) => <option key={i.userId} value={i.userId}>{i.name}</option>)}
                </select>)}</Field>
          </div>
          {noInstructor && <Alert tone="warn" title="This class has no Instructor yet">{classroom?.contactSchoolAdmin}</Alert>}
          <section aria-label="Simulation evidence" className="rounded-md border border-line bg-sunken p-3">
            <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Simulation evidence <Badge tone="outline">{language === 'blockly' ? 'Blockly' : 'Python'}</Badge></p>
            {job && sim ? (
              <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                <div><dt className="inline text-ink-subtle">Engine: </dt><dd className="inline">{sim.engine ?? 'unknown'}</dd></div>
                <div><dt className="inline text-ink-subtle">Verdict: </dt><dd className="inline">{!verdict || verdict === 'NOT_EVALUATED' ? 'Free practice — no automatic grading' : verdict}</dd></div>
                <div><dt className="inline text-ink-subtle">Duration: </dt><dd className="inline">{sim.duration_s !== undefined ? `${sim.duration_s}s` : '—'}</dd></div>
                <div><dt className="inline text-ink-subtle">Max tracking error: </dt><dd className="inline">{sim.maxTrackingErrorDeg !== undefined ? `${sim.maxTrackingErrorDeg}°` : '—'}</dd></div>
                <div className="sm:col-span-2"><dt className="inline text-ink-subtle">Program SHA-256: </dt><dd className="inline font-mono" title={job.sourceSha256}>{(job.sourceSha256 ?? '').slice(0, 12)}…{(job.sourceSha256 ?? '').slice(-6)}</dd></div>
              </dl>) : <p className="mt-2 text-xs text-ink-muted">No finished simulation yet.</p>}
          </section>
          {previousRequestId && <p className="text-xs text-ink-muted">This is a corrected version of an earlier request. It is reviewed again from the start, and an earlier robot approval is never reused.</p>}
          {error && <Alert tone="danger">{error}</Alert>}
        </>)}
      </div>
    </Dialog>
  );
}
