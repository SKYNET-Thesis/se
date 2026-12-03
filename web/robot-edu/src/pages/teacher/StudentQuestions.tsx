import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { MessageForm } from '../../components/support/MessageForm';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError } from '../../lib/api';
import { questionsApi, type ClassroomRef } from '../../lib/supportApi';
import { BODY_MAX, QUESTION_LABEL, QUESTION_TONE, type Question, type QuestionDetail } from '../../lib/supportModel';

/** Instructor: the questions asked in the classrooms you teach. Students are shown by question only; you never see another classroom's questions. */
export function StudentQuestions() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [rooms, setRooms] = useState<ClassroomRef[] | null>(null);
  const [classroomId, setClassroomId] = useState('');
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<Question[] | null>(null);
  const [open, setOpen] = useState<QuestionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError ? e.message : fallback);
  useEffect(() => { if (token) questionsApi.teaching(token).then((r) => { setRooms(r); setClassroomId((c) => c || r[0]?.id || ''); }).catch((e) => fail(e, 'Could not load your classrooms.')); }, [token]);
  const refresh = useCallback(async () => {
    if (!token || !classroomId) return;
    try { setItems((await questionsApi.queue(token, classroomId, status || undefined)).items); setError(null); } catch (e) { fail(e, 'Could not load the questions.'); }
  }, [token, classroomId, status]);
  useEffect(() => { setOpen(null); void refresh(); }, [refresh]);
  const show = async (id: string) => { try { setOpen(await questionsApi.instructorGet(token, id)); } catch (e) { fail(e, 'Could not open the question.'); } };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <PageHeader title="Student questions" description="Questions your students asked in the classrooms you teach. Reply here; students see your answer under Ask instructor." />
      {error && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      {rooms && rooms.length === 0 ? <EmptyState title="No classrooms" description="You do not teach a classroom yet." /> : (
        <div className="flex flex-wrap gap-3">
          <label className="text-sm">Classroom<select className="mt-1 block h-9 rounded-md border border-line bg-surface px-2 text-sm" value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>{(rooms ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="text-sm">Status<select className="mt-1 block h-9 rounded-md border border-line bg-surface px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="OPEN">Waiting for reply</option><option value="ANSWERED">Answered</option><option value="RESOLVED">Resolved</option></select></label>
        </div>)}
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label="Questions">
          {items === null ? <div className="h-20 animate-pulse rounded-md bg-sunken" aria-busy="true" /> : items.length === 0 ? <EmptyState title="No questions" description="Nothing matches this filter." /> : (
            <ul className="divide-y divide-line rounded-md border border-line">{items.map((i) => (
              <li key={i.id}><button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sunken" onClick={() => void show(i.id)} data-testid={`queue-${i.title}`}>
                <span className="truncate">{i.title}{i.lessonRef ? <span className="ml-2 text-xs text-ink-muted">{i.lessonRef}</span> : null}</span><Badge tone={QUESTION_TONE[i.status]} dot>{QUESTION_LABEL[i.status]}</Badge></button></li>))}</ul>)}
        </section>
        <section aria-label="Conversation">
          {open ? (
            <div className="space-y-3 rounded-md border border-line p-3" data-testid="instructor-thread">
              <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{open.title}</h3><Badge tone={QUESTION_TONE[open.status]} dot>{QUESTION_LABEL[open.status]}</Badge></div>
              <ul className="space-y-2">{open.messages.map((m, idx) => (
                <li key={idx} className={`rounded-md p-2 text-sm ${m.authorRole === 'instructor' ? 'bg-accent-soft' : 'bg-sunken'}`}>
                  <span className="block text-xs text-ink-muted">{m.authorRole === 'instructor' ? 'Instructor' : 'Student'} · {new Date(m.createdAt).toLocaleString()}</span>
                  <span className="whitespace-pre-wrap">{m.body}</span></li>))}</ul>
              {open.status !== 'RESOLVED' && <MessageForm label="Your reply" submitLabel="Send reply" max={BODY_MAX} onSend={async (text) => { try { setOpen(await questionsApi.reply(token, open.id, text)); await refresh(); } catch (e) { fail(e, 'Could not send the reply.'); throw e; } }} />}
              {open.status !== 'RESOLVED' && <Button variant="secondary" size="sm" onClick={async () => { try { setOpen(await questionsApi.instructorResolve(token, open.id)); await refresh(); } catch (e) { fail(e, 'Could not update.'); } }}>Mark as resolved</Button>}
            </div>) : <EmptyState title="Select a question" description="Open one on the left to read and reply." />}
        </section>
      </div>
    </div>);
}
