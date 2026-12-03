import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { MessageForm } from '../components/support/MessageForm';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError } from '../lib/api';
import { questionsApi, type ClassroomRef } from '../lib/supportApi';
import { BODY_MAX, QUESTION_LABEL, QUESTION_TONE, TITLE_MAX, awaitingReplyCount, validText, type Question, type QuestionDetail } from '../lib/supportModel';

/** Student: ask the instructor of a classroom you are enrolled in, read the answer, follow up or mark it resolved. Only your own questions are ever shown. */
export function AskInstructor() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [rooms, setRooms] = useState<ClassroomRef[]>([]);
  const [items, setItems] = useState<Question[] | null>(null);
  const [open, setOpen] = useState<QuestionDetail | null>(null);
  const [classroomId, setClassroomId] = useState('');
  const [title, setTitle] = useState(''); const [lesson, setLesson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError ? e.message : fallback);

  const refresh = useCallback(async () => {
    if (!token) return;
    try { setItems((await questionsApi.mine(token)).items); setError(null); } catch (e) { fail(e, 'Could not load your questions.'); }
  }, [token]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (token) questionsApi.myClassrooms(token).then((r) => { setRooms(r); setClassroomId((c) => c || r[0]?.id || ''); }).catch((e) => fail(e, 'Could not load your classrooms.')); }, [token]);

  const show = async (id: string) => { try { setOpen(await questionsApi.get(token, id)); } catch (e) { fail(e, 'Could not open the question.'); } };
  const ask = async (body: string) => {
    try { const created = await questionsApi.ask(token, classroomId, { title: title.trim(), body, lessonRef: lesson.trim() || undefined }); setTitle(''); setLesson(''); setOpen(created); await refresh(); setError(null); }
    catch (e) { fail(e, 'Could not send the question.'); throw e; }
  };
  const waiting = awaitingReplyCount(items ?? []);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <PageHeader title="Ask instructor" eyebrow={waiting ? <Badge tone="accent">{waiting} new answer{waiting > 1 ? 's' : ''}</Badge> : undefined}
        description="Stuck on a lesson or an assignment? Ask your instructor here. Only you and the instructors of that classroom can read the question." />
      {error && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      <section aria-label="New question" className="space-y-3 rounded-lg border border-line p-4">
        <h2 className="text-sm font-semibold">New question</h2>
        {rooms.length === 0 ? <p className="text-sm text-ink-muted">You are not enrolled in a classroom yet.</p> : (<>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">Classroom<select className="mt-1 block h-9 rounded-md border border-line bg-surface px-2 text-sm" value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            <label className="text-sm">Lesson or assignment (optional)<input className="mt-1 block h-9 w-56 rounded-md border border-line bg-surface px-2 text-sm" value={lesson} maxLength={120} onChange={(e) => setLesson(e.target.value)} /></label>
            <label className="min-w-64 flex-1 text-sm">Subject<input className="mt-1 block h-9 w-full rounded-md border border-line bg-surface px-2 text-sm" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} /></label>
          </div>
          <MessageForm label="Your question" submitLabel="Send to instructor" max={BODY_MAX} onSend={async (text) => { if (!validText(title, 3, TITLE_MAX) || !classroomId) { setError('Add a subject of at least 3 characters.'); return; } await ask(text); }} />
        </>)}
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label="My questions">
          <h2 className="mb-2 text-sm font-semibold">My questions</h2>
          {items === null ? <div className="h-20 animate-pulse rounded-md bg-sunken" aria-busy="true" /> : items.length === 0 ? <EmptyState title="No questions yet" description="Your questions and the answers appear here." /> : (
            <ul className="divide-y divide-line rounded-md border border-line">{items.map((i) => (
              <li key={i.id}><button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sunken" onClick={() => void show(i.id)} data-testid={`question-${i.title}`}>
                <span className="truncate">{i.title}</span><Badge tone={QUESTION_TONE[i.status]} dot>{QUESTION_LABEL[i.status]}</Badge></button></li>))}</ul>)}
        </section>
        <section aria-label="Conversation">
          {open ? (
            <div className="space-y-3 rounded-md border border-line p-3" data-testid="question-thread">
              <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{open.title}</h3><Badge tone={QUESTION_TONE[open.status]} dot>{QUESTION_LABEL[open.status]}</Badge></div>
              <ul className="space-y-2">{open.messages.map((m, idx) => (
                <li key={idx} className={`rounded-md p-2 text-sm ${m.authorRole === 'instructor' ? 'bg-accent-soft' : 'bg-sunken'}`}>
                  <span className="block text-xs text-ink-muted">{m.authorRole === 'instructor' ? 'Instructor' : 'You'} · {new Date(m.createdAt).toLocaleString()}</span>
                  <span className="whitespace-pre-wrap">{m.body}</span></li>))}</ul>
              <MessageForm label={open.status === 'RESOLVED' ? 'Reopen with a follow-up' : 'Follow-up'} submitLabel="Send follow-up" max={BODY_MAX} onSend={async (text) => { try { setOpen(await questionsApi.followUp(token, open.id, text)); await refresh(); } catch (e) { fail(e, 'Could not send.'); throw e; } }} />
              {open.status !== 'RESOLVED' && <Button variant="secondary" size="sm" onClick={async () => { try { setOpen(await questionsApi.resolve(token, open.id)); await refresh(); } catch (e) { fail(e, 'Could not update.'); } }}>Mark as resolved</Button>}
            </div>) : <EmptyState title="Select a question" description="Open one on the left to read the conversation." />}
        </section>
      </div>
    </div>);
}
