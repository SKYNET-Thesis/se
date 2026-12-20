import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, InboxIcon, LockIcon, SearchIcon, UsersIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { assignmentKind } from '../../components/submission/submissionState';
import { SubmissionReviewDetail } from '../../components/teacher/SubmissionReviewDetail';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { inputClasses } from '../../components/ui/Field';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { ATTENTION_TEXT } from '../../components/ui/statusTones';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ApiError, assignmentApi, instructorApi } from '../../lib/api';
import { teacherLearningKeys } from '../../queries/teacherLearningQueries';
import { filterSubmissions, formatDateTime, stageLabel, stageStatus, submissionStage, summarizeSubmissions, type StageFilter } from '../../queries/teacherSubmissionsModel';

const selectClass = `${inputClasses} h-9 py-0`;
const stageFilters: Array<{ value: StageFilter; label: string }> = [{ value: 'all', label: 'All' }, { value: 'awaiting', label: 'Awaiting assessment' }, { value: 'assessed', label: 'Assessed' }, { value: 'released', label: 'Released' }];

/** All scope decisions stay in NestJS; the browser only identifies a classroom or submission. */
export function TeacherSubmissions() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [params, setParams] = useSearchParams();
  const classroomId = params.get('classroomId') ?? '';
  const assignmentId = params.get('assignmentId') ?? '';
  const submissionId = params.get('submissionId') ?? '';
  const stage: StageFilter = stageFilters.find((entry) => entry.value === params.get('stage'))?.value ?? 'all';
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText, 250);

  const update = (patch: Record<string, string>) => setParams((current) => { const next = new URLSearchParams(current); Object.entries(patch).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; }, { replace: true });
  const setStage = (value: StageFilter) => update({ stage: value === 'all' ? '' : value });

  const classrooms = useQuery({ queryKey: teacherLearningKeys.teachingClassrooms, queryFn: () => instructorApi.teachingClassrooms(token), enabled: Boolean(token) });
  const assignments = useQuery({ queryKey: teacherLearningKeys.assignments(classroomId), queryFn: () => assignmentApi.list(classroomId, token), enabled: Boolean(token && classroomId) });
  const submissions = useQuery({ queryKey: teacherLearningKeys.submissions(classroomId), queryFn: () => instructorApi.submissions(classroomId, token), enabled: Boolean(token && classroomId), staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: true, refetchInterval: 60_000 });

  useEffect(() => { if (!classroomId && classrooms.data?.length === 1) update({ classroomId: classrooms.data[0].id }); }, [classroomId, classrooms.data]);

  const publishedAssignments = (assignments.data ?? []).filter((item) => item.status !== 'draft' && assignmentKind(item.constraints) !== 'quiz');
  const all = submissions.data ?? [];
  const scoped = useMemo(() => filterSubmissions(all, { assignmentId, search, stage: 'all' }), [all, assignmentId, search]);
  const summary = summarizeSubmissions(scoped);
  const stageCount: Record<StageFilter, number> = { all: summary.total, awaiting: summary.awaiting, assessed: summary.assessed, released: summary.released };
  const visible = useMemo(() => filterSubmissions(all, { assignmentId, search, stage }), [all, assignmentId, search, stage]);
  const selected = all.find((item) => item.id === submissionId);
  const forbidden = submissions.error instanceof ApiError && submissions.error.status === 403;
  const classroom = classrooms.data?.find((room) => room.id === classroomId);

  /* ---- detail (master/detail): no grading field exists until a submission is selected ---- */
  if (submissionId && classroomId) {
    return (
      <main className="mx-auto w-full max-w-[1240px] px-4 py-6 md:px-8 md:py-8">
        <button type="button" onClick={() => update({ submissionId: '' })} className="inline-flex items-center gap-1 text-[13px] text-ink-muted hover:text-ink"><ChevronLeftIcon className="h-4 w-4" aria-hidden />Back to submissions</button>
        <PageHeader className="mb-5 mt-3" title="Review submission" description={selected ? `${selected.full_name ?? 'Student'} · ${selected.assignment_title ?? ''}${selected.attempt_number ? ` · Attempt ${selected.attempt_number}` : ''}` : classroom?.name} />
        <SubmissionReviewDetail key={submissionId} submissionId={submissionId} token={token} classroomId={classroomId} allSubmissions={all} onSelect={(id) => update({ submissionId: id })} />
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1240px] px-4 py-6 md:px-8 md:py-8">
      <PageHeader title="Submissions" description="Review submitted Blockly programs, score them with the rubric, and release grades when you are ready." />

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <label className="text-[13px] font-medium text-ink">Classroom
          <select name="classroom" className={`${selectClass} mt-1 min-w-[220px]`} value={classroomId} onChange={(event) => update({ classroomId: event.target.value, assignmentId: '', submissionId: '', ...(classroomId ? { stage: '' } : {}) })}>
            <option value="">Select a classroom</option>{(classrooms.data ?? []).map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}</select></label>
        <label className="text-[13px] font-medium text-ink">Assignment
          <select name="assignment" className={`${selectClass} mt-1 min-w-[240px]`} disabled={!classroomId} value={assignmentId} onChange={(event) => update({ assignmentId: event.target.value })}>
            <option value="">All assignments</option>{publishedAssignments.map((item) => <option key={item.assignment_id} value={item.assignment_id}>{item.title}</option>)}</select></label>
        <div className="relative min-w-[220px] flex-1 sm:max-w-[320px]"><SearchIcon className="pointer-events-none absolute left-3 top-[34px] h-4 w-4 text-ink-subtle" aria-hidden />
          <label className="text-[13px] font-medium text-ink">Student<input type="search" name="student" autoComplete="off" spellCheck={false} disabled={!classroomId} placeholder="Search by name or email" value={searchText} onChange={(event) => setSearchText(event.target.value)} className={`${inputClasses} mt-1 h-9 pl-9`} /></label></div>
      </div>

      {classrooms.isLoading && <LoadingState compact className="mt-4 justify-start" label="Loading classrooms…" />}
      {classrooms.error && <Alert tone="danger" className="mt-6" action={<Button size="sm" onClick={() => void classrooms.refetch()}>Retry</Button>}>{classrooms.error instanceof Error ? classrooms.error.message : 'Classrooms could not be loaded.'}</Alert>}
      {classrooms.isSuccess && !classrooms.data.length && <EmptyState className="mt-6 rounded-lg border border-line bg-surface" icon={<UsersIcon />} title="No classrooms to review" description="You are not assigned to teach any classroom yet, so there are no submissions you can see." />}
      {classrooms.isSuccess && classrooms.data.length > 0 && !classroomId && <EmptyState className="mt-6 rounded-lg border border-line bg-surface" icon={<InboxIcon />} title="Select a classroom" description="Choose a classroom to see the submissions awaiting your review." />}

      {classroomId && (
        <>
          {forbidden && <EmptyState className="mt-6 rounded-lg border border-line bg-surface" icon={<LockIcon />} title="You can’t review this classroom" description="Your role does not include reviewing submissions here. Ask a school administrator if you need access." />}
          {submissions.error && !forbidden && <Alert tone="danger" className="mt-6" action={<Button size="sm" onClick={() => void submissions.refetch()}>Retry</Button>}>{submissions.error instanceof Error ? submissions.error.message : 'Submissions could not be loaded.'}</Alert>}

          {!submissions.error && (
            <>
              <section aria-label="Submissions" className="mt-5 rounded-lg border border-line bg-surface">
                <div className="border-b border-line px-4 pt-3">
                  <h2 className="text-base font-semibold text-ink">{classroom?.name ?? 'Submissions'}</h2>
                  <div role="group" aria-label="Filter by status" className="mt-1 flex flex-wrap gap-x-5">{stageFilters.map((entry) => (
                    <button key={entry.value} type="button" aria-pressed={stage === entry.value} onClick={() => setStage(entry.value)} className={`border-b-2 pb-2 pt-2.5 text-[13px] ${stage === entry.value ? 'border-accent font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}>
                      {entry.label}{submissions.data && <>{' '}<span className={`ml-0.5 font-normal tabular-nums ${entry.value === 'awaiting' && stageCount.awaiting > 0 ? ATTENTION_TEXT : 'text-ink-muted'}`}>{stageCount[entry.value]}</span></>}
                    </button>))}</div>
                </div>
                {submissions.isLoading && <div role="status" aria-busy="true" className="space-y-2 p-4"><div className="h-10 animate-pulse rounded bg-sunken" /><div className="h-10 animate-pulse rounded bg-sunken" /><div className="h-10 animate-pulse rounded bg-sunken" /><span className="sr-only">Loading submissions…</span></div>}
                {!submissions.isLoading && !publishedAssignments.length && !assignments.isLoading && <EmptyState compact icon={<InboxIcon />} title="No published assignments" description="Publish an assignment to this classroom before students can submit work." />}
                {!submissions.isLoading && publishedAssignments.length > 0 && !all.length && <EmptyState compact icon={<InboxIcon />} title="No submissions yet" description="Students’ final submissions appear here. Drafts and simulation runs are never listed." />}
                {!submissions.isLoading && all.length > 0 && !visible.length && <EmptyState compact icon={<SearchIcon />} title="No submissions match" description="Try another assignment, status or student." action={<Button variant="secondary" onClick={() => { setSearchText(''); update({ assignmentId: '', stage: '' }); }}>Clear filters</Button>} />}
                {visible.length > 0 && (
                  <div className="relative overflow-x-auto">
                    <table className="w-full text-left text-sm md:min-w-[640px]">
                      <thead className="bg-sunken text-sm text-ink-muted"><tr><th scope="col" className="px-4 py-3 font-medium">Student</th><th scope="col" className="hidden px-3 py-3 font-medium md:table-cell">Assignment</th><th scope="col" className="hidden px-3 py-3 font-medium md:table-cell">Submitted</th><th scope="col" className="px-3 py-3 font-medium">Status</th><th scope="col" className="sticky right-0 bg-sunken px-3 py-3 text-right font-medium"><span className="sr-only">Review</span></th></tr></thead>
                      <tbody className="divide-y divide-line">{visible.map((item) => { const itemStage = submissionStage(item); return (
                        <tr key={item.id} className="hover:bg-sunken/40">
                          <td className="break-words px-4 py-3 max-md:w-1/2"><p className="font-medium text-ink">{item.full_name ?? 'Student'}</p>{(item.attempt_number || item.email) ? <p className="text-xs tabular-nums text-ink-subtle">{[item.attempt_number ? `Attempt ${item.attempt_number}` : '', item.email].filter(Boolean).join(' · ')}</p> : null}<div className="mt-1 break-words text-xs text-ink-muted md:hidden"><p>{item.assignment_title ?? '—'}</p>{item.challenge_title && <p>Challenge: {item.challenge_title}</p>}<p className="tabular-nums text-ink-subtle">{formatDateTime(item.submitted_at)}</p></div></td>
                          <td className="hidden max-w-[280px] break-words px-3 py-3 text-ink-muted md:table-cell">{item.assignment_title ?? '—'}{item.challenge_title && <span className="block text-xs text-ink-subtle">Challenge: {item.challenge_title}</span>}</td>
                          <td className="hidden px-3 py-3 text-[13px] tabular-nums text-ink-muted md:table-cell xl:whitespace-nowrap">{formatDateTime(item.submitted_at)}</td>
                          <td className="px-3 py-3"><StatusBadge className="max-md:whitespace-normal" status={stageStatus[itemStage]}>{stageLabel[itemStage]}</StatusBadge></td>
                          <td className="sticky right-0 bg-surface px-3 py-3 text-right"><Button size="sm" variant="secondary" aria-label={`Review ${item.full_name ?? 'student'} attempt ${item.attempt_number ?? ''}`} onClick={() => update({ submissionId: item.id })}>Review</Button></td>
                        </tr>); })}</tbody>
                    </table>
                  </div>
                )}
                {visible.length > 0 && <p className="border-t border-line px-4 py-3 text-xs text-ink-subtle">No submission selected. Press Review to open the submitted program and the grading panel.</p>}
              </section>
            </>
          )}
        </>
      )}
    </main>
  );
}
