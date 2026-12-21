import { AttachmentsToggle } from '../../components/assignments/AttachmentsToggle';
import { HintsSettings } from '../../components/assignments/HintsSettings';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2Icon, ChevronLeftIcon, CircleAlertIcon, InfoIcon, LockIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PracticalTemplatePicker } from '../../components/assignments/PracticalTemplatePicker';
import { CriteriaEditor, PracticalTypePicker, ProgrammingContent } from '../../components/assignments/PracticalAuthoring';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Field, inputClasses } from '../../components/ui/Field';
import { LoadingState } from '../../components/ui/LoadingState';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { UNSAVED_MESSAGE, useUnsavedChangesWarning } from '../../hooks/useUnsavedChangesWarning';
import { AssignmentConfigPanel } from '../../components/assignments/AssignmentConfigPanel';
import { assignmentApi, instructorApi, type ApiClassroomAssignment } from '../../lib/api';
import { statusPresentation } from '../../queries/teacherAssignmentsModel';
import { evaluationIssue } from '../../queries/assignmentEvaluation';
import { draftFromConstraints, draftFromTemplate, emptyPracticalDraft, kindFromConstraints, practicalBody, templatesOf, validatePractical, type PracticalDraft, type PracticalKind } from '../../queries/practicalAuthoring';
import { createDraftBody, createUpdateBody, draftForDeliveryOption, teacherLearningInvalidations, teacherLearningKeys } from '../../queries/teacherLearningQueries';

export interface AssignmentFormValues { classroomId: string; lessonId: string; challengeId: string; title: string; instructions: string }
export type AssignmentFormErrors = Partial<Record<keyof AssignmentFormValues, string>>;

/** Required-field validation shared by Save Draft and Publish. */
export function validateAssignmentForm(values: AssignmentFormValues): AssignmentFormErrors {
  const errors: AssignmentFormErrors = {};
  if (!values.classroomId) errors.classroomId = 'Choose the classroom that will receive this assignment.';
  if (!values.lessonId) errors.lessonId = 'Choose the module this assignment belongs to.';
  if (!values.title.trim()) errors.title = 'Enter an assignment title.';
  else if (values.title.trim().length > 200) errors.title = 'The title can be at most 200 characters.';
  return errors;
}

function Section({ step, title, description, children }: { step: number; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`section-${step}`} className="rounded-lg border border-line bg-surface p-5">
      <h2 id={`section-${step}`} className="flex items-center gap-2 text-[15px] font-semibold text-ink"><span className="grid h-6 w-6 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-ink" aria-hidden>{step}</span>{title}</h2>
      {description && <p className="mt-1 text-[13px] text-ink-muted">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const Note = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) => (
  <p className={`flex gap-2 rounded-md border px-3 py-2 text-[13px] ${tone === 'warn' ? 'border-warn/30 bg-warn-soft text-warn' : 'border-line bg-sunken/60 text-ink-muted'}`}><InfoIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>{children}</span></p>
);

export function TeacherAssignmentEditor() {
  const { classroomId: routeClassroomId, assignmentId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const existingMode = Boolean(assignmentId);
  const viewRoute = existingMode && !location.pathname.endsWith('/edit');

  const [searchParams] = useSearchParams();
  const [classroomId, setClassroomId] = useState(routeClassroomId ?? searchParams.get('classroomId') ?? '');
  const [lessonId, setLessonId] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [kind, setKind] = useState<PracticalKind | null>(null);
  const [content, setContent] = useState<PracticalDraft>(emptyPracticalDraft);
  const [workspaceKey, setWorkspaceKey] = useState(0);
  const pythonLab = kind === 'python';
  const initialContent = useRef('');
  // The course practical template chosen for a NEW assignment ('' = none). `pendingTemplate` waits for confirmation when applying it would replace content the instructor typed.
  const [templateChoice, setTemplateChoice] = useState('');
  const [pendingTemplate, setPendingTemplate] = useState<string | null>(null);
  // What the form was last filled with automatically, so only untouched fields are ever replaced by a template.
  const prefill = useRef({ title: '', instructions: '', content: JSON.stringify(emptyPracticalDraft()) });
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [touched, setTouched] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // The Publish button sits in the sticky footer and the reason for a refusal at the top of the form: bring it into view.
  const errorRef = useRef<HTMLDivElement>(null);
  const [publishRequests, setPublishRequests] = useState(0);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [leaveTo, setLeaveTo] = useState<{ notice?: string } | null>(null);
  const busy = useRef(false);
  const initial = useRef<AssignmentFormValues | null>(null);

  const classrooms = useQuery({ queryKey: teacherLearningKeys.teachingClassrooms, queryFn: () => instructorApi.teachingClassrooms(token), enabled: Boolean(token) });
  const assignments = useQuery({ queryKey: teacherLearningKeys.assignments(classroomId), queryFn: () => assignmentApi.list(classroomId, token), enabled: Boolean(token && classroomId && existingMode) });
  const deliveryOptions = useQuery({ queryKey: teacherLearningKeys.deliveryOptions(classroomId), queryFn: () => assignmentApi.deliveryOptions(classroomId, token), enabled: Boolean(token && classroomId) });
  const existing = useMemo<ApiClassroomAssignment | undefined>(() => assignments.data?.find((item) => item.assignment_id === assignmentId), [assignmentId, assignments.data]);

  useEffect(() => { if (!existingMode && !classroomId && classrooms.data?.length === 1) setClassroomId(classrooms.data[0].id); }, [classroomId, classrooms.data, existingMode]);
  useEffect(() => {
    if (!existing) return;
    setLessonId(existing.lesson_id); setChallengeId(existing.challenge_id ?? ''); setTitle(existing.title); setInstructions(existing.instructions ?? '');
    initial.current = { classroomId, lessonId: existing.lesson_id, challengeId: existing.challenge_id ?? '', title: existing.title, instructions: existing.instructions ?? '' };

    // Only the form's own fields re-hydrate it: a refetch after saving hints must not discard what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing?.assignment_id, existing?.lesson_id, existing?.challenge_id, existing?.title, existing?.instructions, classroomId]);

  // Language and authored content hydrate once per assignment: a later refetch (hints, attachments) must not replace what is being typed.
  useEffect(() => {
    if (!existing) return;
    const saved = draftFromConstraints(existing.constraints);
    setKind(kindFromConstraints(existing.constraints)); setContent(saved); setWorkspaceKey((key) => key + 1); initialContent.current = JSON.stringify(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing?.assignment_id]);

  const readOnly = existingMode && (viewRoute || (existing ? existing.status !== 'draft' : true));
  // The API only updates title and instructions of a draft, including one saved during a failed publish.
  const lockedStructure = existingMode || Boolean(savedDraftId);
  const values: AssignmentFormValues = { classroomId, lessonId, challengeId, title, instructions };
  const errors = validateAssignmentForm(values);
  const dirty = !readOnly && (existingMode
    ? Boolean(initial.current) && (title !== initial.current!.title || instructions !== initial.current!.instructions || JSON.stringify(content) !== initialContent.current)
    : Boolean(lessonId || title || instructions || challengeId || JSON.stringify(content) !== JSON.stringify(emptyPracticalDraft())));
  useUnsavedChangesWarning(dirty && !leaveTo);
  useEffect(() => { if (leaveTo) navigate('/teacher/assignments', { replace: true, state: leaveTo.notice ? { notice: leaveTo.notice } : undefined }); }, [leaveTo, navigate]);

  const option = deliveryOptions.data?.find((item) => item.lesson_id === lessonId);
  const challenge = option?.challenges.find((item) => item.id === challengeId);
  // The module's course practical templates (Python and Blockly). One is chosen by ID: the instructor may rename the assignment and still get its content, hints and rubric.
  const templates = !existingMode && !challengeId ? templatesOf(option) : [];
  const selectedTemplate = templates.find((t) => t.id === templateChoice);
  const labKind = kind === 'blockly' || kind === 'python' ? kind : undefined;
  const templateId = labKind && selectedTemplate?.language === labKind ? selectedTemplate.id : undefined;
  const programming = existing ? (existing.constraints as { kind?: string } | null | undefined)?.kind !== 'knowledge_check' : false;
  // A saved assignment carries its language in the constraints; before the first save it is the checkbox.
  const isPython = pythonLab || (existing?.constraints as { language?: string } | null | undefined)?.language === 'python';
  const isLab = Boolean(labKind);
  const practicalErrors = labKind ? validatePractical(labKind, content) : {};
  const shownPractical = touched ? practicalErrors : {};
  // Same query keys as AssignmentConfigPanel, so the evaluation summary follows what is saved there.
  const savedRubric = useQuery({ queryKey: ['assignment-rubric', assignmentId], queryFn: () => assignmentApi.getRubric(classroomId, assignmentId ?? '', token), enabled: Boolean(token && programming) });
  const academic = useQuery({ queryKey: ['assignment-academic', assignmentId], queryFn: () => assignmentApi.getAcademic(classroomId, assignmentId ?? '', token), enabled: Boolean(token && programming) });
  const rubric = existing ? savedRubric.data?.criteria ?? existing.rubric ?? [] : templateId ? selectedTemplate!.rubric : option?.rubric ?? [];
  const gradingMethod = academic.data ? academic.data.gradingMethod : existing?.grading_method;
  const notReady = existing && programming ? evaluationIssue(challengeId, gradingMethod, isPython || isLab) : null;
  const challengeName = challenge?.title ?? (challengeId && challengeId === existing?.challenge_id ? existing.challenge_title ?? 'Selected challenge' : null);
  const classroom = classrooms.data?.find((item) => item.id === classroomId);
  const courseTitle = deliveryOptions.data?.[0]?.course_title ?? '';
  // F04: the delivery options list one row per module of the classroom's course; none means the course has no modules to assign.
  const noModules = Boolean(classroomId) && deliveryOptions.isSuccess && deliveryOptions.data.length === 0;
  const visibleError = (field: keyof AssignmentFormValues) => (touched ? errors[field] : undefined);

  useEffect(() => {
    if (!actionError) return;
    errorRef.current?.focus({ preventScroll: true });
    errorRef.current?.scrollIntoView?.({ block: 'center' });
  }, [actionError, publishRequests]);

  /** Fills the form from a template. Title and instructions are replaced only while they are still what was filled in automatically (or empty); the starter and criteria
   *  only when the instructor has not changed them (otherwise the caller asks first). */
  const applyTemplate = (id: string, replaceContent: boolean) => {
    const t = templates.find((item) => item.id === id);
    if (!t || t.language !== kind) return;
    setTemplateChoice(id);
    if (!title.trim() || title === prefill.current.title) { setTitle(t.title); prefill.current.title = t.title; }
    if (t.instructions.trim() && (!instructions.trim() || instructions === prefill.current.instructions)) { setInstructions(t.instructions); prefill.current.instructions = t.instructions; }
    if (replaceContent) { const next = draftFromTemplate(t); setContent(next); setWorkspaceKey((key) => key + 1); prefill.current.content = JSON.stringify(next); }
  };
  const chooseTemplate = (id: string) => {
    if (!id) { setTemplateChoice(''); return; } // unlinking never wipes what is already in the form
    const t = templates.find((item) => item.id === id);
    if (!t || t.language !== kind) return;
    const changed = JSON.stringify(content) !== prefill.current.content;
    if (changed && JSON.stringify(content) !== JSON.stringify(draftFromTemplate(t))) setPendingTemplate(id); else applyTemplate(id, true);
  };

  const refresh = async (room: string) => {
    await Promise.all(teacherLearningInvalidations(room).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    await queryClient.invalidateQueries({ queryKey: teacherLearningKeys.teachingClassrooms });
  };
  /** Persists the draft once. A retry after a failed publish updates the same draft instead of creating a duplicate. */
  const persistDraft = async (): Promise<string> => {
    const draftId = existingMode ? assignmentId! : savedDraftId;
    if (draftId) { await assignmentApi.update(classroomId, draftId, token, createUpdateBody(title, instructions, undefined, labKind ? practicalBody(labKind, content, 'update') : undefined)); return draftId; }
    const created = await assignmentApi.create(classroomId, token, createDraftBody({ lessonId, challengeId, title, instructions, ...(labKind ? { language: labKind, content: practicalBody(labKind, content, 'create', { fromTemplate: Boolean(templateId) }) } : {}), ...(templateId ? { templateAssignmentId: templateId } : {}) })) as { assignment_id: string };
    setSavedDraftId(created.assignment_id);
    return created.assignment_id;
  };
  const unpublish = useMutation({
    mutationFn: () => assignmentApi.unpublish(classroomId, assignmentId!, token),
    onSuccess: async () => { await refresh(classroomId); setLeaveTo({ notice: 'Assignment returned to draft. Students can no longer see it.' }); },
    onError: (reason) => setActionError(reason instanceof Error ? reason.message : 'The assignment could not be unpublished.'),
  });
  const run = useMutation({
    mutationFn: async (publish: boolean) => {
      const draftId = await persistDraft();
      if (publish) await assignmentApi.publish(classroomId, draftId, token);
      return { draftId, publish };
    },
    onSuccess: async ({ publish }) => { await refresh(classroomId); setLeaveTo({ notice: publish ? 'Assignment published to the classroom.' : 'Draft saved. Students cannot see it until you publish.' }); },
    onError: (reason, publish) => setActionError(`${reason instanceof Error ? reason.message : 'Assignment could not be saved.'}${publish && (savedDraftId || existingMode) ? ' The draft was saved; you can retry publishing.' : ''}`),
    onSettled: () => { busy.current = false; },
  });
  const submit = (publish: boolean) => {
    setTouched(true); setActionError(null);
    if (Object.keys(errors).length || Object.keys(practicalErrors).length || !kind || busy.current || run.isPending) { if (!kind) setActionError('Choose Blockly Programming or Python Programming.'); return; }
    busy.current = true;
    run.mutate(publish);
  };
  const onFormSubmit = (event: FormEvent) => { event.preventDefault(); submit(false); };
  const requestCancel = () => (dirty ? setConfirmCancel(true) : setLeaveTo({}));

  const queryError = classrooms.error ?? assignments.error ?? deliveryOptions.error;
  const missing = existingMode && assignments.isSuccess && !existing;
  const heading = readOnly && existingMode ? 'Assignment details' : existingMode ? 'Edit draft' : 'Create assignment';
  const status = existing ? statusPresentation(existing.status) : null;
  const disabledAll = readOnly || run.isPending;

  return (
    <main className="mx-auto w-full max-w-[980px] px-4 py-6 md:px-8 md:py-8">
      <Link to="/teacher/assignments" onClick={(event) => { if (dirty) { event.preventDefault(); setConfirmCancel(true); } }} className="inline-flex items-center gap-1 text-[13px] text-ink-muted hover:text-ink"><ChevronLeftIcon className="h-4 w-4" aria-hidden />Back to assignments</Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.015em] text-ink">{heading}</h1>
        {status && <Badge tone={status.tone} dot>{status.label}</Badge>}
      </div>
      <p className="mt-1.5 text-[15px] text-ink-muted">{readOnly && existingMode ? 'Published assignments are read-only so that students always see the content they were given.' : 'Drafts are saved in the classroom and stay hidden from students until you publish them.'}</p>

      {(queryError || actionError) && <Alert ref={errorRef} tabIndex={-1} tone="danger" className="mt-5">{actionError ?? (queryError instanceof Error ? queryError.message : 'Assignment data could not be loaded.')}</Alert>}
      {missing && <Alert tone="danger" className="mt-5">Assignment was not found in this classroom.</Alert>}
      {existingMode && assignments.isLoading && <LoadingState compact className="mt-4 justify-start px-0" label="Loading assignment…" />}
      {existingMode && existing?.status === 'published' && (existing.constraints as { kind?: string } | null | undefined)?.kind !== 'knowledge_check' && (
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-md border border-line p-3 text-sm">
          <Button variant="secondary" size="sm" loading={unpublish.isPending} disabled={unpublish.isPending} onClick={() => unpublish.mutate()}>Unpublish assignment</Button>
          <span className="text-ink-muted">Returns it to draft so you can edit it. Only possible before any student has started; otherwise close it. Nothing is deleted.</span>
        </div>
      )}
      {readOnly && existing && existing.status !== 'draft' && <p className="mt-5"><Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to={`/teacher/submissions?classroomId=${classroomId}&assignmentId=${assignmentId}`}>View submissions for this assignment</Link></p>}

      <form onSubmit={onFormSubmit} noValidate className="mt-6 space-y-5" aria-label="Assignment form">
        <Section step={1} title="Basic information">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Classroom" error={visibleError('classroomId')} hint="Only classrooms you teach.">{(props) => (
              <select {...props} required disabled={disabledAll || lockedStructure} className={inputClasses} value={classroomId}
                onChange={(event) => { setClassroomId(event.target.value); setLessonId(''); setChallengeId(''); setTitle(''); setInstructions(''); }}>
                <option value="">Select a teaching classroom</option>{(classrooms.data ?? []).map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
              </select>)}</Field>
            <Field label="Course" hint="Set by the classroom’s course offering.">{(props) => <input {...props} readOnly className={`${inputClasses} bg-sunken`} value={courseTitle || (classroomId && deliveryOptions.isLoading ? 'Loading…' : '')} placeholder="Select a classroom" />}</Field>
            <Field label="Module" error={visibleError('lessonId')} hint={noModules ? "This classroom's course has no modules yet, so there is nothing to assign. Add modules to the course in the Course Builder, then create the assignment." : undefined}>{(props) => (
              <select {...props} required disabled={disabledAll || lockedStructure || !classroomId || noModules} className={inputClasses} value={lessonId}
                onChange={(event) => { const next = draftForDeliveryOption(deliveryOptions.data?.find((item) => item.lesson_id === event.target.value)); setLessonId(next.lessonId); setChallengeId(next.challengeId); setTitle(next.title); setInstructions(next.instructions); if (next.language === 'python') setKind('python');
                  prefill.current.title = next.title; prefill.current.instructions = next.instructions; setPendingTemplate(null);
                  // A module whose default prefill came from its Python practical keeps that template selected, as before; its starter is loaded only into an untouched form.
                  const chosen = deliveryOptions.data?.find((item) => item.lesson_id === event.target.value);
                  const preselected = chosen?.practical_template && chosen.source_template_id === chosen.practical_template.id ? chosen.practical_template.id : '';
                  setTemplateChoice(preselected);
                  const t = preselected ? templatesOf(chosen).find((item) => item.id === preselected) : undefined;
                  if (t && JSON.stringify(content) === prefill.current.content) { const draft = draftFromTemplate(t); setContent(draft); setWorkspaceKey((key) => key + 1); prefill.current.content = JSON.stringify(draft); } }}>
                <option value="">Select a module</option>{(deliveryOptions.data ?? []).map((item) => <option key={item.lesson_id} value={item.lesson_id}>{item.lesson_title}</option>)}
              </select>)}</Field>
            <div className="hidden sm:block" />
            <Field label="Assignment title" error={visibleError('title')} className="sm:col-span-2">{(props) => <input {...props} required maxLength={200} disabled={disabledAll} className={inputClasses} value={title} onChange={(event) => setTitle(event.target.value)} />}</Field>
            <Field label="Description / instructions" hint="Shown to students on the assignment page." className="sm:col-span-2">{(props) => <textarea {...props} rows={6} disabled={disabledAll} className={inputClasses} value={instructions} onChange={(event) => setInstructions(event.target.value)} />}</Field>
          </div>
        </Section>

        <Section step={2} title="Assignment type" description="Choose how students will do this practical. It cannot be changed after the draft is saved.">
          <PracticalTypePicker value={kind} onChange={setKind} disabled={disabledAll || lockedStructure} />
          <p className="mt-3 text-[13px] text-ink-muted">Want to assign a Question Bank quiz instead? Quizzes are scheduled under <Link className="font-semibold text-accent-ink underline underline-offset-4" to={classroomId ? `/teacher/quizzes?classroomId=${classroomId}` : '/teacher/quizzes'}>Quizzes</Link>.</p>
        </Section>

        {labKind ? (<>
          <Section step={3} title="Programming" description={labKind === 'blockly' ? 'What students start from, and what they are told they can use.' : 'The code students start from, and the commands they are told they can use.'}>
            {!existingMode && !savedDraftId && (
              <div className="mb-4"><PracticalTemplatePicker moduleTitle={option?.lesson_title ?? ''} templates={templates} kind={labKind} selectedId={templateId ?? ''} onSelect={chooseTemplate}
                loading={Boolean(classroomId) && deliveryOptions.isLoading} error={deliveryOptions.isError} onRetry={() => void deliveryOptions.refetch()} disabled={disabledAll} /></div>
            )}
            <ProgrammingContent kind={labKind} draft={content} onChange={(patch) => setContent((current) => ({ ...current, ...patch }))} errors={shownPractical} disabled={disabledAll} blocklyKey={`${workspaceKey}`} />
            <p className="mt-4 text-xs text-ink-subtle">{labKind === 'blockly' ? 'Blockly' : 'Python'} Lab assignments do not use a classic Blockly challenge. Students run in the MuJoCo simulation and you assess with the rubric.</p>
          </Section>
          <Section step={4} title="Simulation evaluation" description="What the simulation must show for a run to pass. All optional.">
            <CriteriaEditor form={content.criteria} onChange={(criteria) => setContent((current) => ({ ...current, criteria }))} errors={shownPractical} disabled={disabledAll} />
          </Section>
        </>) : kind === 'classic' ? (
            <Section step={3} title="Blockly challenge" description="Optional. Challenges are published, organization-approved, and have persisted success conditions.">
              <Field label="Challenge" hint={isPython ? 'Python Lab assignments do not use a Blockly challenge.' : lockedStructure ? 'The challenge cannot be changed after the draft is saved.' : 'Choose it now: the challenge cannot be changed after the draft is saved.'}>{(props) => (
                <select {...props} disabled={disabledAll || lockedStructure || !lessonId || isPython} className={inputClasses} value={challengeId} onChange={(event) => setChallengeId(event.target.value)}>
                  <option value="">No challenge</option>{challengeId && !challenge && <option value={challengeId}>{challengeName}</option>}{(option?.challenges ?? []).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select>)}</Field>
              {challenge ? (
                <dl className="mt-4 space-y-3 rounded-md border border-line bg-sunken/40 p-4 text-sm" aria-label="Challenge details">
                  <div><dt className="text-xs text-ink-subtle">Module</dt><dd className="font-medium text-ink">{option?.lesson_title}</dd></div>
                  <div><dt className="text-xs text-ink-subtle">Description and requirements</dt><dd className="whitespace-pre-wrap text-ink-muted">{challenge.description?.trim() || 'This challenge has no written description.'}</dd></div>
                  <div><dt className="text-xs text-ink-subtle">Evaluation criteria</dt><dd>{challenge.conditions?.length ? <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-muted">{challenge.conditions.map((condition, index) => <li key={`${condition.ruleKey}-${index}`}><span className="capitalize">{condition.type}</span>: {condition.description?.trim() || condition.ruleKey}</li>)}</ul> : <span className="text-ink-muted">No criteria are stored for this challenge.</span>}</dd></div>
                </dl>
              ) : <div className="mt-4"><Note>{isPython ? 'Students write Python for this assignment. Your instructor review with the rubric is the only assessment.' : challengeId ? `“${challengeName}” is attached. Its details are not in the current challenge list.` : lessonId ?'Without a challenge, students program freely and there are no stored success conditions to validate against. Your instructor review is the only assessment.' : 'Choose a module to see its challenges.'}</Note></div>}
            </Section>
        ) : null}

        <>
            <Section step={isLab ? 5 : 4} title="Submission settings">
              <ul className="space-y-2 text-sm text-ink-muted">
                <li><strong className="font-medium text-ink">Attempts:</strong> students work in an attempt, run simulations as often as they like (a simulation never submits), and submit explicitly. A submission is final; a retry is a new attempt where the classroom delivery allows it.</li>
                <li><strong className="font-medium text-ink">Attachments:</strong> optional evidence files, enabled per assignment below; you can download them while reviewing.</li>
              </ul>
              {existingMode && existing && assignmentId && (existing.constraints as { kind?: string } | null | undefined)?.kind !== 'knowledge_check' && (
                <AttachmentsToggle classroomId={classroomId} assignmentId={assignmentId} token={token} initial={Boolean((existing.constraints as { attachments?: { enabled?: boolean } } | null | undefined)?.attachments?.enabled)} />
              )}
              {existingMode && existing && assignmentId && isPython && (
                <HintsSettings key={assignmentId} classroomId={classroomId} assignmentId={assignmentId} token={token}
                  initialHints={(existing.constraints as { hints?: string[] } | null | undefined)?.hints ?? []}
                  initialEnabled={(existing.constraints as { hintsEnabled?: boolean } | null | undefined)?.hintsEnabled !== false}
                  onSaved={() => void queryClient.invalidateQueries({ queryKey: teacherLearningKeys.assignments(classroomId) })} />
              )}
              {existingMode && existing && (existing.constraints as { kind?: string } | null | undefined)?.kind !== 'knowledge_check'
                ? <div className="mt-4"><AssignmentConfigPanel classroomId={classroomId} assignmentId={assignmentId!} token={token} schedule={{ availableFrom: existing.available_from, dueAt: existing.due_at, closeAt: existing.close_at, maxAttempts: existing.max_attempts }} assignment={{ constraints: existing.constraints, challengeId: existing.challenge_id }} /></div>
                : <div className="mt-3"><Note>Save the draft first; then the opening/due/closing dates, attempt limit and rubric can be configured here.</Note></div>}
            </Section>

            <Section step={isLab ? 6 : 5} title="Grading settings">
              {notReady && <div className="mb-3" data-testid="evaluation-readiness"><Note tone="warn">{notReady}</Note></div>}
              <h3 className="text-[13px] font-semibold text-ink">Rubric</h3>
              {rubric.length ? (
                <table className="mt-2 w-full text-left text-sm"><thead className="text-sm text-ink-muted"><tr><th scope="col" className="py-1.5 pr-3 font-medium">Criterion</th><th scope="col" className="py-1.5 text-right font-medium">Max points</th></tr></thead>
                  <tbody className="divide-y divide-line">{rubric.map((criterion, index) => <tr key={`${criterion.title}-${index}`}><td className="py-2 pr-3"><span className="font-medium text-ink">{criterion.title}</span>{criterion.description && <span className="block text-xs text-ink-muted">{criterion.description}</span>}</td><td className="py-2 text-right tabular-nums text-ink-muted">{Number(criterion.maxPoints)}</td></tr>)}</tbody></table>
              ) : <div className="mt-2"><Note tone="warn">{existing ? 'This assignment has no rubric criteria, so there is nothing to score yet. Students can still submit and receive written feedback.' : lessonId ? 'No rubric is stored for this module, so there is nothing to score yet. Students can still submit.' : 'Choose a module to see its rubric.'}</Note></div>}
              {!existingMode && rubric.length > 0 && <p className="mt-2 text-xs text-ink-subtle">{templateId ? 'The new assignment copies these criteria from the course practical template.' : 'The new assignment copies these criteria from the most recent assignment of this module in your school.'}</p>}
              <ul className="mt-4 space-y-2 text-sm text-ink-muted">
                <li><strong className="font-medium text-ink">Teacher grading:</strong> you score every criterion, add comments, and save the assessment.</li>
                <li><strong className="font-medium text-ink">Machine validation:</strong> {challenge?.conditions?.length ? `deterministic symbolic checks from the challenge (${challenge.conditions.length} stored condition${challenge.conditions.length === 1 ? '' : 's'}) run on student simulations and appear as evidence for you.` : challengeId ? 'checks come from the attached challenge.' : 'available only for challenges with stored conditions; none is selected.'}</li>
                <li className="flex items-start gap-1.5"><LockIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /><span><strong className="font-medium text-ink">Release:</strong> grades and feedback stay private until you release them. There is no automatic release and no AI scoring.</span></li>
              </ul>
            </Section>

            <Section step={isLab ? 7 : 6} title="Publishing" description="Students see nothing until you publish. A published assignment is read-only.">
              <ul className="space-y-2 text-sm" data-testid="publish-checklist">
                {([
                  [Boolean(title.trim()) && !errors.title, 'Title entered', 'Enter a title.'],
                  [Boolean(lessonId) && !errors.lessonId, 'Module chosen', 'Choose the module this assignment belongs to.'],
                  ...(isLab ? [[Object.keys(practicalErrors).length === 0, 'Starter content and criteria are valid', 'Fix the highlighted starter content or criteria.']] as Array<[boolean, string, string]> : []),
                  [rubric.length > 0, 'Rubric has criteria', 'No rubric yet: students can still submit and receive written feedback.'],
                ] as Array<[boolean, string, string]>).map(([ok, good, bad]) => (
                  <li key={good} className={`flex items-start gap-2 ${ok ? 'text-ink' : 'text-warn'}`}>
                    {ok ? <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden /> : <CircleAlertIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}<span>{ok ? good : bad}</span>
                  </li>))}
              </ul>
            </Section>

            <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
              <p className="text-xs text-ink-muted">{classroom ? <>For <strong className="text-ink">{classroom.name}</strong>{(classroom.enrolled_student_count ?? classroom.student_count) ? ` · ${classroom.enrolled_student_count ?? classroom.student_count} enrolled students` : ''}</> : 'Choose a classroom to begin.'}{dirty && <span className="ml-2 font-medium text-warn">Unsaved changes</span>}</p>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={requestCancel}>{readOnly ? 'Close' : 'Cancel'}</Button>
                {!readOnly && <Button type="submit" variant="secondary" loading={run.isPending && run.variables === false} disabled={run.isPending || missing}>Save Draft</Button>}
                {!readOnly && <Button variant="primary" loading={run.isPending && run.variables === true} disabled={run.isPending || missing} onClick={() => { setTouched(true); setActionError(notReady); setPublishRequests((count) => count + 1); if (!notReady && !Object.keys(errors).length && !Object.keys(practicalErrors).length) setConfirmPublish(true); }}>Publish</Button>}
              </div>
            </div>
        </>
      </form>

      <ConfirmDialog open={confirmPublish} tone="primary" title="Publish to the classroom?"
        description={`“${title.trim()}” will be visible to the students of ${classroom?.name ?? 'the classroom'} right away. It stays hidden from every other classroom.`}
        confirmLabel="Publish" onCancel={() => setConfirmPublish(false)} onConfirm={() => { setConfirmPublish(false); submit(true); }} />
      <ConfirmDialog open={Boolean(pendingTemplate)} tone="primary" title="Replace your starter and criteria?"
        description="You have already changed the starter content or the simulation criteria. Using this template replaces them with the template's. Your title and instructions are kept if you edited them."
        confirmLabel="Use template" onCancel={() => setPendingTemplate(null)} onConfirm={() => { if (pendingTemplate) applyTemplate(pendingTemplate, true); setPendingTemplate(null); }} />
      <ConfirmDialog open={confirmCancel} title="Discard unsaved changes?" description={UNSAVED_MESSAGE} confirmLabel="Discard" onCancel={() => setConfirmCancel(false)} onConfirm={() => { setConfirmCancel(false); setLeaveTo({}); }} />
    </main>
  );

}
