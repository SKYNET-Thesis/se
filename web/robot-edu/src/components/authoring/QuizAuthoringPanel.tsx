import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { quizAuthoringApi } from '../../lib/api';
import { NewQuestionDialog } from './NewQuestionDialog';
import { ImportQuestionsDialog } from './ImportQuestionsDialog';
import { loadPointsDraft, savePointsDraft } from './quizPointsDraft';
import { isQuizLockedError, type AddToQuiz, type AddToQuizOutcome } from './addToQuiz';
import { UnpublishedQuestions, unpublishedQuestionsKey } from './UnpublishedQuestions';

type Props = { lessonId: string; token: string; title: string; instructions: string; assignmentId?: string; readOnly?: boolean; onChange: (patch: { title?: string; instructions?: string; contentRef?: { kind: 'assignment'; id: string } }) => void; };
const input = 'mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink';

/** `readOnly` is used for archived courses: the persisted quiz stays visible, but nothing can be created, added, removed, reordered or edited. */
export function QuizAuthoringPanel({ lessonId, token, title, instructions, assignmentId, readOnly = false, onChange }: Props) {
  const qc = useQueryClient();
  // The author preview mirrors the persisted quiz, so refresh it together with the assignment.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['quiz-authoring-assignment', lessonId] }), qc.invalidateQueries({ queryKey: ['quiz-authoring-preview', lessonId] })]);
  const [tab, setTab] = useState<'info' | 'questions' | 'preview'>('info');
  const [search, setSearch] = useState('');
  const [questionType, setQuestionType] = useState('');
  const [page, setPage] = useState(1);
  const [newQuestionOpen, setNewQuestionOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // QB-01: imported/typed points persist per lesson across reloads (see quizPointsDraft.ts).
  const [pointsDraft, setPointsDraftState] = useState<Record<string, string>>(() => loadPointsDraft(lessonId));
  const setPointsDraft = (update: (current: Record<string, string>) => Record<string, string>) => setPointsDraftState((current) => { const next = update(current); savePointsDraft(lessonId, next); return next; });
  useEffect(() => { setPointsDraftState(loadPointsDraft(lessonId)); }, [lessonId]);
  const pointsFor = (versionId: string) => { const value = Number(pointsDraft[versionId] ?? '1'); return Number.isFinite(value) && value >= 0.01 && value <= 1000 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-9 ? value : null; };
  const [passPercent, setPassPercent] = useState(80);
  const assignmentQuery = useQuery({ queryKey: ['quiz-authoring-assignment', lessonId], queryFn: () => quizAuthoringApi.assignment(lessonId, token) });
  const questionsQuery = useQuery({ queryKey: ['quiz-authoring-questions', lessonId, search, questionType, page], queryFn: () => quizAuthoringApi.questions(lessonId, token, search, questionType, page), enabled: tab === 'questions' });
  const assignment = assignmentQuery.data;
  const selected = assignment?.questions ?? [];
  const assignmentIdForMutation = assignment?.id;
  const create = useMutation({ mutationFn: () => { if (!Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) throw new Error('Passing score must be a whole number from 1 to 100.'); return quizAuthoringApi.createAssignment(lessonId, token, { title: title.trim(), instructions: instructions.trim(), passPercent }); }, onSuccess: async (result) => { onChange({ contentRef: { kind: 'assignment', id: result.id } }); await refresh(); } });
  const update = useMutation({ mutationFn: () => { if (!assignmentIdForMutation) throw new Error('Create the quiz draft first.'); if (!Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) throw new Error('Passing score must be a whole number from 1 to 100.'); return quizAuthoringApi.updateAssignment(lessonId, assignmentIdForMutation, token, { title: title.trim(), instructions: instructions.trim(), passPercent }); }, onSuccess: refresh });
  const add = useMutation({ mutationFn: ({ versionId, points: given, ordinal }: { versionId: string; points?: number; ordinal?: number }) => { if (!assignmentIdForMutation) throw new Error('Create the quiz draft first.'); const points = given ?? pointsFor(versionId); if (points === null) throw new Error('Points must be between 0.01 and 1000 with at most two decimals.'); return quizAuthoringApi.addQuestion(assignmentIdForMutation, token, { questionVersionId: versionId, ordinal: ordinal ?? Math.max(0, ...selected.map((item) => item.ordinal)) + 1, points }); }, onSuccess: refresh });
  const remove = useMutation({ mutationFn: (versionId: string) => { if (!assignmentIdForMutation) throw new Error('Create the quiz draft first.'); return quizAuthoringApi.removeQuestion(assignmentIdForMutation, versionId, token); }, onSuccess: refresh });
  const reorder = useMutation({ mutationFn: (ids: string[]) => { if (!assignmentIdForMutation) throw new Error('Create the quiz draft first.'); return quizAuthoringApi.reorderQuestions(assignmentIdForMutation, token, ids); }, onSuccess: refresh });
  const preview = useQuery({ queryKey: ['quiz-authoring-preview', lessonId], queryFn: () => quizAuthoringApi.preview(lessonId, token), enabled: tab === 'preview' && !!assignment });
  const selectedIds = new Set(selected.map((q) => q.versionId));
  const busy = create.isPending || add.isPending || remove.isPending || reorder.isPending;

  // Used by the New question and Import dialogs. Ordinals come from a fresh read: `selected` is not re-rendered between two adds.
  const addInOrder: AddToQuiz = async (items) => {
    const reason = (e: unknown) => (e instanceof Error ? e.message : 'The question could not be added.');
    let present: Set<string>; let ordinal: number;
    try {
      const current = await quizAuthoringApi.assignment(lessonId, token);
      if (!current) throw new Error('Create the quiz draft first.');
      present = new Set(current.questions.map((q) => q.versionId));
      ordinal = Math.max(0, ...current.questions.map((q) => q.ordinal)) + 1;
    } catch (e) { return items.map(({ versionId }) => ({ versionId, status: 'failed', message: reason(e) })); }
    const outcomes: AddToQuizOutcome[] = [];
    let locked = false;
    for (const item of items) {
      if (present.has(item.versionId)) { outcomes.push({ versionId: item.versionId, status: 'skipped' }); continue; }
      if (locked) { outcomes.push({ versionId: item.versionId, status: 'locked' }); continue; }
      try { await add.mutateAsync({ ...item, ordinal }); ordinal += 1; outcomes.push({ versionId: item.versionId, status: 'added' }); }
      catch (e) { locked = isQuizLockedError(e); outcomes.push({ versionId: item.versionId, status: locked ? 'locked' : 'failed', message: reason(e) }); }
    }
    add.reset(); // the dialog reports its own failures
    return outcomes;
  };
  const addToQuiz = !readOnly && assignment ? addInOrder : undefined;

  const quizMissing = assignmentQuery.isSuccess && !assignment; // not while still loading or after a failed load

  useEffect(() => { if (assignment) setPassPercent(assignment.constraints.passPercent); }, [assignment]);

  // Report the link to the quiz assignment once; re-reporting after every refetch would mark a saved activity as unsaved again.
  const reportedAssignmentId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (assignmentIdForMutation && assignmentId !== assignmentIdForMutation && reportedAssignmentId.current !== assignmentIdForMutation) {
      reportedAssignmentId.current = assignmentIdForMutation;
      onChange({ contentRef: { kind: 'assignment', id: assignmentIdForMutation } });
    }
  }, [assignmentIdForMutation, assignmentId, onChange]);

  return <div className="space-y-4">
    {readOnly && <p role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink-muted">This course is archived. The quiz is read-only: questions, order and settings cannot be changed, and results are preserved.</p>}
    <div className="flex gap-2 border-b border-line">{([['info', 'Quiz information'], ['questions', 'Questions'], ['preview', 'Preview']] as const).map(([id, label]) => <button key={id} type="button" onClick={() => setTab(id)} className={`px-3 py-2 text-sm ${tab === id ? 'border-b-2 border-accent font-semibold text-accent-ink' : 'text-ink-muted'}`}>{label}</button>)}</div>
    {tab === 'info' && <div className="space-y-3"><label className="block text-sm font-medium">Quiz title<input className={input} disabled={readOnly} value={title} onChange={(e) => onChange({ title: e.target.value })} onBlur={() => assignment && title.trim() !== assignment.title && update.mutate()} maxLength={200} /></label><label className="block text-sm font-medium">Instructions<textarea className={input} disabled={readOnly} rows={3} value={instructions} onChange={(e) => onChange({ instructions: e.target.value })} onBlur={() => assignment && instructions !== assignment.instructions && update.mutate()} maxLength={10000} /></label><label className="block text-sm font-medium">Passing score (%)<input className={input} disabled={readOnly} type="number" min={1} max={100} value={passPercent} onChange={(e) => setPassPercent(Number(e.target.value))} onBlur={() => assignment && passPercent !== assignment.constraints.passPercent && update.mutate()} aria-label="Passing score" /></label>{!assignment && <Button variant="primary" disabled={readOnly || busy || !title.trim()} loading={create.isPending} onClick={() => create.mutate()}>Create quiz draft</Button>}{assignment && <p className="text-sm text-ink-muted">Draft assignment linked · {selected.length} questions · {assignment.constraints.passPercent}% passing score</p>}</div>}
    {tab === 'questions' && <div className="space-y-3">{!readOnly && <UnpublishedQuestions lessonId={lessonId} token={token} onPublished={() => { setPage(1); void qc.invalidateQueries({ queryKey: ['quiz-authoring-questions', lessonId] }); }} />}{!readOnly && <><div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>Import questions</Button> <Button size="sm" variant="secondary" onClick={() => setNewQuestionOpen(true)}>New question</Button></div><ImportQuestionsDialog open={importOpen} onClose={() => setImportOpen(false)} lessonId={lessonId} token={token} addToQuiz={addToQuiz} quizMissing={quizMissing} onImported={(r) => { setPage(1); void qc.invalidateQueries({ queryKey: unpublishedQuestionsKey(lessonId) }); setPointsDraft((cur) => ({ ...cur, ...Object.fromEntries(r.results.filter((x) => x.versionId && x.points).map((x) => [x.versionId!, String(x.points)])) })); void qc.invalidateQueries({ queryKey: ['quiz-authoring-questions', lessonId] }); void qc.invalidateQueries({ queryKey: ['quiz-authoring-objectives', lessonId] }); }} /><NewQuestionDialog open={newQuestionOpen} onClose={() => setNewQuestionOpen(false)} lessonId={lessonId} token={token} addToQuiz={addToQuiz} quizMissing={quizMissing} onCreated={() => { setPage(1); void qc.invalidateQueries({ queryKey: unpublishedQuestionsKey(lessonId) }); void qc.invalidateQueries({ queryKey: ['quiz-authoring-questions', lessonId] }); void qc.invalidateQueries({ queryKey: ['quiz-authoring-objectives', lessonId] }); }} /></>}<div className="grid gap-2 sm:grid-cols-[1fr_13rem]"><label className="block text-sm">Search Question Bank<input className={input} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search question text or code" /></label><label className="block text-sm">Question type<select className={input} value={questionType} onChange={(e) => { setQuestionType(e.target.value); setPage(1); }}><option value="">All supported types</option><option value="single_choice">Single choice</option><option value="multiple_choice">Multiple choice</option><option value="true_false">True / false</option></select></label></div>{questionsQuery.isLoading ? <p>Loading questions…</p> : questionsQuery.error ? <p role="alert">Could not load Question Bank.</p> : <div className="space-y-2">{questionsQuery.data?.items.map((q) => <article key={q.id} className="rounded-md border border-line p-3"><div className="flex items-start justify-between gap-3"><div><p className="text-xs text-ink-muted">{q.code} · {q.type.split('_').join(' ')} · v{q.versionNumber}</p><p className="font-medium">{q.stem}</p><p className="mt-1 text-xs text-ink-muted">{q.objectives.map((o) => o.code).join(', ')}</p></div><label className="text-xs text-ink-muted">Points<input type="number" min={0.01} max={1000} step={0.01} aria-label={`Points for ${q.code}`} className="ml-1 w-16 rounded-md border border-line-strong bg-surface px-1 py-1 text-sm text-ink" value={pointsDraft[q.id] ?? '1'} disabled={readOnly || selectedIds.has(q.id)} onChange={(e) => setPointsDraft((current) => ({ ...current, [q.id]: e.target.value }))} /></label><Button size="sm" disabled={readOnly || !assignment || selectedIds.has(q.id) || busy || pointsFor(q.id) === null} onClick={() => add.mutate({ versionId: q.id })}>{selectedIds.has(q.id) ? 'Added' : 'Add'}</Button></div></article>)}</div>}<div className="flex items-center justify-between text-sm"><span>{questionsQuery.data ? `${questionsQuery.data.total} questions · page ${page}` : ''}</span><div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1 || questionsQuery.isFetching} onClick={() => setPage((n) => n - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={!questionsQuery.data || page * questionsQuery.data.pageSize >= questionsQuery.data.total || questionsQuery.isFetching} onClick={() => setPage((n) => n + 1)}>Next</Button></div></div>{!assignment && <p className="text-sm text-ink-muted">Create the quiz draft in Quiz information before selecting questions.</p>}</div>}
    {tab === 'preview' && <div className="space-y-3 rounded-md border border-line p-4"><h3 className="text-lg font-semibold">{title || assignment?.title || 'Untitled quiz'}</h3><p>{instructions || assignment?.instructions}</p><p className="text-sm text-ink-muted">Passing score: {assignment?.constraints.passPercent ?? 80}% · {selected.length} questions</p>{preview.data?.questions?.map((question, index) => <article key={question.versionId} className="border-t border-line py-3"><p className="font-medium">{index + 1}. {question.stem}</p><ol className="list-[upper-alpha] pl-6">{question.options.map((option) => <li key={option.id}>{option.text}</li>)}</ol>{question.answerKey && <p className="mt-2 text-xs text-success-ink">Answer: {question.answerKey.join(', ')}</p>}</article>)}{!assignment && <p className="text-sm text-ink-muted">Create a quiz draft to preview.</p>}</div>}
    {assignment && selected.length > 0 && tab !== 'info' && <div className="space-y-2 border-t border-line pt-3"><h4 className="text-sm font-semibold">Quiz order</h4>{selected.map((q, index) => <div key={q.versionId} className="flex items-center gap-2 rounded border border-line p-2"><span className="flex-1 text-sm">{index + 1}. {q.code}: {q.stem} <span className="text-ink-muted">· {Number(q.points)} {Number(q.points) === 1 ? 'point' : 'points'}</span></span><Button size="sm" variant="ghost" disabled={readOnly || index === 0 || busy} onClick={() => reorder.mutate(moveItem(selected.map((x) => x.versionId), index, index - 1))}>↑</Button><Button size="sm" variant="ghost" disabled={readOnly || index === selected.length - 1 || busy} onClick={() => reorder.mutate(moveItem(selected.map((x) => x.versionId), index, index + 1))}>↓</Button><Button size="sm" variant="ghost" disabled={readOnly || busy} onClick={() => remove.mutate(q.versionId)}>Remove</Button></div>)}</div>}
    {(create.error || update.error || add.error || remove.error || reorder.error || assignmentQuery.error) && <p role="alert" className="text-sm text-danger">{(create.error || update.error || add.error || remove.error || reorder.error || assignmentQuery.error)?.message ?? 'Quiz authoring failed.'}</p>}
  </div>;
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const result = [...items];
  const [item] = result.splice(from, 1);
  result.splice(to, 0, item);
  return result;
}
