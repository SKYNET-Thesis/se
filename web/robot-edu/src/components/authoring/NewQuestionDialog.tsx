import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { quizAuthoringApi } from '../../lib/api';
import { QUIZ_LOCKED_MESSAGE, QUIZ_MISSING_MESSAGE, type AddToQuiz } from './addToQuiz';

type QuestionType = 'single_choice' | 'multiple_choice' | 'true_false';
type Props = { open: boolean; onClose: () => void; lessonId: string; token: string; onCreated: () => void; /** Present only when the quiz draft exists and can be edited. */ addToQuiz?: AddToQuiz; /** The lesson is known to have no quiz draft yet. */ quizMissing?: boolean };

const field = 'mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink';
const letters = ['a', 'b', 'c', 'd', 'e', 'f'];

/** Authors a school-owned question for this lesson and publishes it (school authors publish their own school's questions). */
export function NewQuestionDialog({ open, onClose, lessonId, token, onCreated, addToQuiz, quizMissing }: Props) {
  const [addChecked, setAddChecked] = useState(true);
  const [adding, setAdding] = useState(false);
  // Set when the question exists but could not be added: only adding may be retried, never creating.
  const [unadded, setUnadded] = useState<{ versionId: string; locked: boolean; reason?: string } | null>(null);
  const willAdd = Boolean(addToQuiz) && addChecked;
  const [type, setType] = useState<QuestionType>('single_choice');
  const [stem, setStem] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [correct, setCorrect] = useState<string[]>([]);
  const [explanation, setExplanation] = useState('');
  const [difficulty, setDifficulty] = useState('easy');
  const [objectiveId, setObjectiveId] = useState('');
  const [newObjective, setNewObjective] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const objectives = useQuery({ queryKey: ['quiz-authoring-objectives', lessonId], queryFn: () => quizAuthoringApi.objectives(lessonId, token), enabled: open });
  const items = type === 'true_false' ? ['True', 'False'] : options;
  // The API requires the fixed option IDs `true` and `false` for True/False questions; other types use a, b, c...
  const ids = type === 'true_false' ? ['true', 'false'] : items.map((_, i) => letters[i]);
  const reset = () => { setStem(''); setOptions(['', '']); setCorrect([]); setExplanation(''); setObjectiveId(''); setNewObjective(''); setLocalError(null); setType('single_choice'); setAddChecked(true); setUnadded(null); };
  const finish = () => { reset(); onClose(); };
  const addSaved = async (versionId: string) => {
    if (!addToQuiz) return;
    setAdding(true);
    const [outcome] = await addToQuiz([{ versionId }]);
    setAdding(false);
    if (outcome.status === 'failed' || outcome.status === 'locked') setUnadded({ versionId, locked: outcome.status === 'locked', reason: outcome.message }); else finish();
  };
  const create = useMutation({
    mutationFn: () => quizAuthoringApi.authorQuestion(lessonId, token, {
      content: { type, difficulty, cognitiveLevel: 'understand', stem: stem.trim(), options: items.map((text, i) => ({ id: ids[i], text: text.trim() })), answerKey: correct, ...(explanation.trim() ? { explanation: explanation.trim() } : {}) },
      ...(objectiveId ? { objectiveId } : { newObjective: newObjective.trim() }),
    }),
    onSuccess: (created) => { onCreated(); if (willAdd) void addSaved(created.versionId); else finish(); },
  });
  const submit = () => {
    setLocalError(null);
    if (!stem.trim()) return setLocalError('Enter the question text.');
    if (items.some((text) => !text.trim())) return setLocalError('Every answer option needs text.');
    if (type === 'single_choice' || type === 'true_false') { if (correct.length !== 1) return setLocalError('Mark exactly one correct answer.'); }
    else if (correct.length < 2) return setLocalError('Mark at least two correct answers for a multiple-choice question.');
    if (!explanation.trim()) return setLocalError('Add an explanation; it is required before a question can be published.');
    if (!objectiveId && !newObjective.trim()) return setLocalError('Choose or enter a Learning Outcome.');
    create.mutate();
  };
  const toggle = (id: string) => setCorrect((current) => type === 'multiple_choice' ? (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]) : [id]);
  const message = localError ?? (create.error instanceof Error ? create.error.message : null);
  const busy = adding || (willAdd && create.isPending);
  const close = () => { if (!busy) finish(); };
  return <Dialog open={open} onClose={close} title="New question" size="lg" description="Saved to this course's Question Bank and published for this quiz."
    footer={unadded
      ? <><Button variant="secondary" onClick={close} disabled={busy}>Close</Button>{!unadded.locked && <Button loading={adding} onClick={() => void addSaved(unadded.versionId)}>Retry</Button>}</>
      : <><Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button><Button loading={create.isPending || adding} onClick={submit}>{willAdd ? 'Save, publish and add' : 'Save and publish question'}</Button></>}>
    {unadded ? <div role="alert" className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn">{unadded.locked ? <p>{QUIZ_LOCKED_MESSAGE}</p> : <><p className="font-medium">Question saved and published, but not added to the quiz.</p>{unadded.reason && <p className="mt-1">{unadded.reason}</p>}</>}</div> : <div className="space-y-3">
      <label className="block text-sm font-medium">Question type
        <select className={field} value={type} onChange={(e) => { setType(e.target.value as QuestionType); setCorrect([]); }}>
          <option value="single_choice">Single choice</option><option value="multiple_choice">Multiple choice</option><option value="true_false">True / false</option>
        </select></label>
      <label className="block text-sm font-medium">Question text<textarea className={field} rows={3} value={stem} onChange={(e) => setStem(e.target.value)} /></label>
      <fieldset className="space-y-2"><legend className="text-sm font-medium">Answer options (tick the correct {type === 'multiple_choice' ? 'answers' : 'answer'})</legend>
        {items.map((text, i) => <div key={ids[i]} className="flex items-center gap-2">
          <input type={type === 'multiple_choice' ? 'checkbox' : 'radio'} name="correct" aria-label={`Correct answer ${i + 1}`} checked={correct.includes(ids[i])} onChange={() => toggle(ids[i])} />
          {type === 'true_false' ? <span className="text-sm">{text}</span>
            : <input className={field} aria-label={`Option ${i + 1}`} value={text} onChange={(e) => setOptions((current) => current.map((value, index) => index === i ? e.target.value : value))} />}
          {type !== 'true_false' && options.length > 2 && <Button size="sm" variant="secondary" onClick={() => { setOptions((current) => current.filter((_, index) => index !== i)); setCorrect((current) => current.filter((id) => id !== ids[i])); }}>Remove</Button>}
        </div>)}
        {type !== 'true_false' && options.length < 6 && <Button size="sm" variant="secondary" onClick={() => setOptions((current) => [...current, ''])}>Add option</Button>}
      </fieldset>
      <label className="block text-sm font-medium">Explanation (required, shown after submission)<textarea className={field} rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} /></label>
      <label className="block text-sm font-medium">Difficulty
        <select className={field} value={difficulty} onChange={(e) => setDifficulty(e.target.value)}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
      <label className="block text-sm font-medium">Learning outcome
        <select className={field} value={objectiveId} onChange={(e) => setObjectiveId(e.target.value)}>
          <option value="">{objectives.data?.length ? 'New learning outcome…' : 'Enter a new learning outcome below'}</option>
          {objectives.data?.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.description}</option>)}
        </select></label>
      {!objectiveId && <label className="block text-sm font-medium">New learning outcome<input className={field} value={newObjective} onChange={(e) => setNewObjective(e.target.value)} placeholder="Learners can …" /></label>}
      {addToQuiz && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={addChecked} onChange={(e) => setAddChecked(e.target.checked)} />Add to this quiz</label>}
      {quizMissing && <p className="text-sm text-ink-muted">{QUIZ_MISSING_MESSAGE}</p>}
      {message && <p role="alert" className="text-sm text-danger">{message}</p>}
    </div>}
  </Dialog>;
}
