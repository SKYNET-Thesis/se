import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { StatusBadge } from '../ui/StatusBadge';
import { assignmentStatusKey } from '../ui/statusTones';
import { Dialog } from '../ui/Dialog';
import { EditScheduleDialog } from './EditScheduleDialog';
import { saved, SaveNotice, type Notice } from '../ui/SaveNotice';
import { assignmentApi, type ApiClassroomAssignment } from '../../lib/api';
import { deliveryStatusLabel, describeSchedule, scheduleBody, validateSchedule, type ScheduleErrors } from '../../queries/quizDeliveryModel';

const input = 'mt-1 block h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink';
const queryKeys = (classroomId: string) => ({ quizzes: ['classroom-quizzes', classroomId], assignments: ['classroom-assignments', classroomId] });

export function ClassroomQuizDeliveryPanel({ classroomId, token }: { classroomId: string; token: string }) {
  const client = useQueryClient();
  const [quizId, setQuizId] = useState('');
  const [availableFrom, setAvailableFrom] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [closeAt, setCloseAt] = useState('');
  const [maxAttempts, setMaxAttempts] = useState('');
  const [scheduleErrors, setScheduleErrors] = useState<ScheduleErrors>({});
  const [confirming, setConfirming] = useState<ApiClassroomAssignment | null>(null);
  const [editing, setEditing] = useState<ApiClassroomAssignment | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState<Notice | null>(null);
  // One confirmation sends one request. The dialog stays on screen (frozen) during its exit animation, so the flag is only
  // cleared when a new confirmation is opened, never when the request settles.
  const publishing = useRef(false);
  const quizzes = useQuery({ queryKey: queryKeys(classroomId).quizzes, queryFn: () => assignmentApi.publishedQuizzes(classroomId, token), enabled: Boolean(classroomId && token) });
  const deliveries = useQuery({ queryKey: queryKeys(classroomId).assignments, queryFn: () => assignmentApi.list(classroomId, token), enabled: Boolean(classroomId && token) });
  const refresh = async () => Promise.all(Object.values(queryKeys(classroomId)).map((queryKey) => client.invalidateQueries({ queryKey })));
  const create = useMutation({ mutationFn: () => assignmentApi.createQuizDelivery(classroomId, token, scheduleBody(quizId, { availableFrom, dueAt, closeAt, maxAttempts })), onSuccess: async () => { setQuizId(''); setAvailableFrom(''); setDueAt(''); setCloseAt(''); setMaxAttempts(''); setScheduleErrors({}); await refresh(); } });
  const publish = useMutation({ mutationFn: (assignmentId: string) => assignmentApi.publish(classroomId, assignmentId, token), onSuccess: async () => { setConfirming(null); await refresh(); }, onError: () => setConfirming(null) });
  const quizDeliveries = (deliveries.data ?? []).filter((row) => (row.constraints as { kind?: string } | undefined)?.kind === 'knowledge_check');
  const selected = quizzes.data?.find((quiz) => quiz.canonical_assignment_id === quizId);
  const error = quizzes.error ?? deliveries.error ?? create.error ?? publish.error;

  return <section className="mt-5 rounded-lg border border-line bg-surface p-5 sm:p-6" aria-label="Classroom quiz assignments">
    <div><h2 className="text-lg font-semibold text-ink">Assign a published quiz</h2><p className="mt-1 text-sm text-ink-muted">The course quiz stays canonical. This creates a separate classroom delivery; publishing it makes it available to learners.</p></div>
    {error && <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-danger-soft p-3 text-sm text-danger"><span>{error instanceof Error ? error.message : 'Quiz delivery could not be saved.'}</span>{(quizzes.error || deliveries.error) && <Button size="sm" variant="secondary" onClick={() => { void quizzes.refetch(); void deliveries.refetch(); }}>Try again</Button>}</div>}
    {!classroomId && <p className="mt-4 text-sm text-ink-muted">Select a classroom to manage quiz delivery.</p>}
    {classroomId && <form className="mt-5 space-y-4" onSubmit={(event) => { event.preventDefault(); const errors = validateSchedule({ availableFrom, dueAt, closeAt, maxAttempts }); setScheduleErrors(errors); if (quizId && !create.isPending && Object.keys(errors).length === 0) create.mutate(); }}>
      <label className="block text-sm font-medium text-ink">Published canonical quiz<select className={input} value={quizId} onChange={(event) => setQuizId(event.target.value)} disabled={quizzes.isLoading || create.isPending}><option value="">{quizzes.isLoading ? 'Loading eligible quizzes…' : 'Select a quiz'}</option>{quizzes.data?.map((quiz) => <option key={quiz.canonical_assignment_id} value={quiz.canonical_assignment_id}>{quiz.quiz_title} · {quiz.course_title} / {quiz.lesson_title} · {quiz.question_count} questions · Published</option>)}</select></label>
      {selected && <p className="rounded-md bg-sunken p-3 text-sm text-ink-muted">{selected.instructions || 'No instructions'} · Passing score {selected.pass_percent}% · {selected.question_count} questions</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([['availableFrom', 'Available from', availableFrom, setAvailableFrom], ['dueAt', 'Due date', dueAt, setDueAt], ['closeAt', 'Close date', closeAt, setCloseAt]] as const).map(([name, label, value, setValue]) => <label key={name} className="text-sm">{label}<input name={name} aria-label={label} aria-invalid={Boolean(scheduleErrors[name])} aria-describedby={scheduleErrors[name] ? `${name}-error` : undefined} className={`${input} ${scheduleErrors[name] ? 'border-danger' : ''}`} type="datetime-local" value={value} onChange={(event) => { setValue(event.target.value); setScheduleErrors(validateSchedule({ availableFrom: name === 'availableFrom' ? event.target.value : availableFrom, dueAt: name === 'dueAt' ? event.target.value : dueAt, closeAt: name === 'closeAt' ? event.target.value : closeAt, maxAttempts })); }} />{scheduleErrors[name] && <span id={`${name}-error`} className="mt-1 block text-xs text-danger">{scheduleErrors[name]}</span>}</label>)}<label className="text-sm">Maximum attempts<input name="maxAttempts" aria-label="Maximum attempts" aria-invalid={Boolean(scheduleErrors.maxAttempts)} aria-describedby={scheduleErrors.maxAttempts ? 'maxAttempts-error' : undefined} className={`${input} ${scheduleErrors.maxAttempts ? 'border-danger' : ''}`} type="number" min={1} max={100} value={maxAttempts} onChange={(event) => { setMaxAttempts(event.target.value); setScheduleErrors(validateSchedule({ availableFrom, dueAt, closeAt, maxAttempts: event.target.value })); }} placeholder="Course limit" />{scheduleErrors.maxAttempts && <span id="maxAttempts-error" className="mt-1 block text-xs text-danger">{scheduleErrors.maxAttempts}</span>}</label></div>
      <Button type="submit" variant="primary" disabled={!quizId || create.isPending || quizzes.isLoading || Object.keys(scheduleErrors).length > 0} loading={create.isPending}>Save quiz as draft</Button>
    </form>}
    <div className="mt-6 border-t border-line pt-4"><h3 className="text-sm font-semibold text-ink">Quiz deliveries in this classroom</h3>{deliveries.isLoading ? <p className="mt-3 text-sm text-ink-muted">Loading classroom assignments…</p> : quizDeliveries.length === 0 ? <p className="mt-3 text-sm text-ink-muted">No quiz deliveries yet.</p> : <ul className="mt-3 divide-y divide-line">{quizDeliveries.map((assignment: ApiClassroomAssignment) => <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium text-ink">{assignment.title}</p><p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted"><span>{assignment.lesson_title}</span><StatusBadge status={assignmentStatusKey(assignment.status)}>{deliveryStatusLabel(assignment.status)}</StatusBadge></p><p className="text-xs text-ink-muted">{describeSchedule(assignment).join(' · ')}</p></div><div className="flex flex-wrap gap-2">{(assignment.status === 'draft' || assignment.status === 'published') && <Button size="sm" variant="secondary" aria-label={`Edit schedule for ${assignment.title}`} onClick={() => { setScheduleNotice(null); setEditing(assignment); setEditorOpen(true); }}>Edit schedule</Button>}{assignment.status === 'draft' && <Button size="sm" variant="primary" disabled={publish.isPending} loading={publish.isPending && publish.variables === assignment.assignment_id} onClick={() => { publishing.current = false; setConfirming(assignment); }}>Publish to learners</Button>}</div></li>)}</ul>}<SaveNotice notice={scheduleNotice} className="mt-3" /></div>
    {editing && <EditScheduleDialog key={editing.id} open={editorOpen} delivery={editing} classroomId={classroomId} token={token} onClose={() => setEditorOpen(false)} onSaved={async () => { setEditorOpen(false); setScheduleNotice(saved(`Schedule saved for “${editing.title}”.`)); await refresh(); }} />}
    <Dialog open={Boolean(confirming)} onClose={() => { if (!publish.isPending) setConfirming(null); }} title="Publish this quiz to students?" description={confirming ? `Students in this classroom will see “${confirming.title}” immediately. ${describeSchedule(confirming).join(' · ')}.` : undefined}
      footer={<><Button variant="secondary" autoFocus onClick={() => setConfirming(null)} disabled={publish.isPending}>Cancel</Button><Button variant="primary" loading={publish.isPending} onClick={() => { if (!confirming || publishing.current) return; publishing.current = true; publish.mutate(confirming.assignment_id); }}>Publish to students</Button></>}>
      <p className="text-sm text-ink-muted">Publishing cannot be undone from this page. Check the schedule and attempt limit above first.</p>
    </Dialog>
  </section>;
}
