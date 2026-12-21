import { isModifiedSince, workspaceFingerprint } from '../utils/workspaceFingerprint';
import { perfMark } from '../utils/perf';
import { prefetchSo101Assets } from '../components/studio/so101Assets';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams, useNavigate } from 'react-router-dom';
import { isBlocklyAssignment, isPythonAssignment, practicalLabPath } from '../lib/pythonLabModel';
import * as Blockly from 'blockly';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenIcon, CheckCircle2Icon, ChevronLeftIcon, ChevronRightIcon, CircleHelpIcon, CircleIcon, FileQuestionIcon, PauseIcon, PlayIcon, RotateCcwIcon, SparklesIcon, TriangleAlertIcon, XCircleIcon } from 'lucide-react';
import { ApiError, assignmentApi, catalogApi, learnerApi, progressionApi, type ApiAttempt, type ApiClassroomAssignment, type ApiProgram, type ApiSymbolicEvaluation, type LessonDetailResponse } from '../lib/api';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { BlocklyCanvas } from '../components/studio/BlocklyCanvas';
import { openCloseGripperToolbox, reachTargetToolbox } from '../components/studio/blocklyConfig';
import { buildCurriculumToolbox, validateWorkspaceBlockTypes } from '../components/studio/curriculumToolbox';
import { generateProgram } from '../utils/robotProgram/generator';
import type { GenerationResult } from '../types/robotProgram';
import { toCanonicalNestRobotProgram, type CanonicalNestStep } from '../utils/robotProgram/toCanonicalNest';
import { createInitialState } from '../utils/robotProgram/simulator';
import type { SimState } from '../types/robotProgram';
import { So101Viewer3D } from '../components/studio/So101Viewer3D';
import { StudioViewerBoundary } from '../components/studio/StudioViewerBoundary';
import { STUDENT_PHYSICAL_RUN_UI } from '../lib/studentPhysical';
import { StudentPhysicalNotice } from '../components/robot/StudentPhysicalNotice';
import { createRobotExecutionClient, type PhysicalExecution, type PhysicalRobotStatus } from '../lib/robotExecution';
import { Dialog } from '../components/ui/Dialog';
import { VrPractice } from './VrPractice';
import { DemonstrationPractice } from './DemonstrationPractice';
import { recoverEvidence, runC1Evidence, type EvidenceStage } from '../lib/c1EvidenceOrchestrator';
import { KnowledgeCheckAttempt, type PublicQuizSnapshot } from '../components/learning/KnowledgeCheckAttempt';
import { QuizResultDashboard } from '../components/learning/QuizResultDashboard';
import { QuizCourseNextSteps } from '../components/learning/QuizCourseNextSteps';
import { useQuizNoRetry } from '../components/learning/useQuizNoRetry';
import { AttachmentUploader } from '../components/submission/AttachmentUploader';
import { acceptsAttachments } from '../components/submission/submissionState';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { displayedWorkspace, lockNotice, workspaceLock } from '../components/submission/workspaceAccess';
import { moduleProgressAfterRun, resultCopy } from './practiceResultModel';
import { formatPercent } from '../utils/format';

/** Outcome stored by the original knowledge check, which kept no question snapshot. Shown as recorded; never rebuilt or regraded. */
function recordedKnowledgeCheck(value: unknown): { score: number; passPercent: number | null; passed: boolean } | null {
  const result = value as { kind?: unknown; score?: unknown; passPercent?: unknown; passed?: unknown } | null | undefined;
  if (result?.kind !== 'knowledge_check_result' || typeof result.score !== 'number' || typeof result.passed !== 'boolean') return null;
  return { score: result.score, passPercent: typeof result.passPercent === 'number' ? result.passPercent : null, passed: result.passed };
}

function RecordedQuizResult({ title, result, submittedAt, attemptsTo }: { title: string; result: { score: number; passPercent: number | null; passed: boolean }; submittedAt?: string | null; attemptsTo: string }) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-9">
      <section aria-labelledby="recorded-result" className="rounded-xl border border-line bg-surface p-6">
        <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">{title}</p>
        <h1 id="recorded-result" className="mt-1 text-xl font-semibold text-ink">Recorded result</h1>
        <p className="mt-3 text-sm text-ink">Score: {formatPercent(result.score)}{result.passPercent === null ? '' : ` · Pass mark: ${result.passPercent}%`}</p>
        <p className="mt-1 text-sm font-semibold text-ink">{result.passed ? 'Passed' : 'Not passed'}</p>
        {submittedAt && <p className="mt-1 text-sm text-ink-muted">Submitted {new Date(submittedAt).toLocaleString()}</p>}
        <p className="mt-4 text-sm text-ink-muted">Question-by-question detail was not recorded for this attempt, so only the stored outcome is shown.</p>
        <Link to={attemptsTo} className="mt-4 inline-block text-sm font-medium text-accent hover:text-accent-hover">Back to your attempts</Link>
      </section>
    </div>
  );
}

interface PracticeState { attempt: ApiAttempt; assignment: ApiClassroomAssignment; program: ApiProgram; lesson: LessonDetailResponse | null; }
type LearningTarget = { label: string; frame: 'learning_preview_v1'; arm: 'left' | 'right'; position: { x: number; y: number; z: number } };
const emptyWorkspace = { blocks: { languageVersion: 0, blocks: [] } };
const emptyRobotProgram = { kind: 'robot_program', schemaVersion: 1, steps: [] };

/** A new attempt id is a new workspace: remount so no program, version, result or preview from the previous attempt carries over. */
export function Practice(props: { mode?: 'learning'|'physical-enabled' }) {
  const { attemptId = '' } = useParams();
  return <PracticeWorkspace key={attemptId} {...props} />;
}

function PracticeWorkspace({ mode = 'physical-enabled' }: { mode?: 'learning'|'physical-enabled' }) {
  const { attemptId = '' } = useParams();
  const { session } = useSupabaseSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [data, setData] = useState<PracticeState | null>(null);
  const quizNoRetry = useQuizNoRetry(data?.attempt.classroom_assignment_id ?? '', session?.access_token ?? '');
  // D03: a submitted/evaluated attempt is final (the server rejects further edits); retrying means starting a new attempt.
  const [attemptLocked, setAttemptLocked] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [finalSubmitting, setFinalSubmitting] = useState(false);
  const [finalSubmitError, setFinalSubmitError] = useState<string | null>(null);
  const attemptLockedMessage = 'This attempt has already been submitted. Start a new attempt from the assignment page to try again.';
  const [loading, setLoading] = useState(true);
  const [early, setEarly] = useState<{ title: string; instructions: string | null } | null>(null);
  const [loadStage, setLoadStage] = useState<'attempt' | 'program'>('attempt');
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState<GenerationResult | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const saveTimer = useRef<number | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  // F13: refs, because a canvas being disposed still holds the callbacks of its last (editable) render.
  const writableRef = useRef(false);
  const submittingRef = useRef(false);
  const [saveState, setSaveState] = useState<'unsaved' | 'saved' | 'saving' | 'error'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [evaluation, setEvaluation] = useState<ApiSymbolicEvaluation | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simulationSystemError, setSimulationSystemError] = useState<string | null>(null);
  const evaluationLock = useRef(false);
  const [evidenceStage, setEvidenceStage] = useState<EvidenceStage>('none');
  const [evaluationError, setEvaluationError] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<SimState>(createInitialState);
  const [previewSelectedArm, setPreviewSelectedArm] = useState<'left' | 'right'>('left');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewSpeed, setPreviewSpeed] = useState(1);
  const executionClient = useMemo(createRobotExecutionClient, []);
  const [robotStatus, setRobotStatus] = useState<PhysicalRobotStatus | null>(null);
  const [robotExecution, setRobotExecution] = useState<PhysicalExecution | null>(null);
  const [robotError, setRobotError] = useState<string | null>(null);
  const [confirmRobotRun, setConfirmRobotRun] = useState(false);
  const [robotStarting, setRobotStarting] = useState(false);
  const [lastProgramVersionId, setLastProgramVersionId] = useState<string | null>(null);
  const [activeVersion, setActiveVersion] = useState<{ id: string; version_number: number } | null>(null);
  const lastVersionSnapshot = useRef<string | null>(null);
  const baselinePending = useRef(false);
  const [isDirtyAfterVersion, setIsDirtyAfterVersion] = useState(false);
  const [disallowedBlocks, setDisallowedBlocks] = useState<string[] | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [learningTarget, setLearningTarget] = useState<LearningTarget | null>(null);
  const [targetZone, setTargetZone] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const location = useLocation();
  const quizHint = (location.state as { kind?: string } | null)?.kind === 'quiz';
  const load = useCallback(() => {
    if (!session || !attemptId) return;
    let active = true; setLoading(true); setError(null); setEarly(null); setLoadStage('attempt'); setLoadingQuiz(quizHint);
    const token = session.access_token;
    perfMark('practice:load-start');
    void prefetchSo101Assets(); // the 3D meshes download while the API requests below are in flight
    void (async () => {
      // Everything that only needs the route's attempt id starts now, concurrently with the attempt lookup.
      // Outcomes (not rejections) are kept so a speculative request that is not needed can never become an unhandled rejection.
      const settle = <T,>(promise: Promise<T>) => promise.then((value) => ({ value }) as { value: T; error?: undefined }, (error: unknown) => ({ error }) as { value?: undefined; error: unknown });
      // A quiz attempt (hinted by the page that opened it) has no Blockly program: do not request one.
      const programRequest = quizHint ? settle(Promise.resolve(null as { program: ApiProgram; created: boolean } | null)) : settle(learnerApi.program(attemptId, token).then(async (found) => ({ program: found, created: false }), async (requestError: unknown) => {
        if (!(requestError instanceof ApiError) || requestError.status !== 404) throw requestError;
        return null;
      }));
      const attempt = await learnerApi.attempt(attemptId, token);
      perfMark('practice:attempt');
      const quizAttempt = (attempt.workspace_snapshot as { kind?: string } | undefined)?.kind === 'question_bank_quiz' || Boolean(attempt.quiz);
      const evidenceRequest = quizAttempt ? null : settle(Promise.all([learnerApi.submissions(token), learnerApi.experiments(token), learnerApi.symbolicEvaluations(token)]));
      const assignment = await assignmentApi.detail(attempt.classroom_assignment_id, token);
      perfMark('practice:assignment');
      // A Python practical never opens the block editor (deep link, history or refresh): hand over to the Python Lab before any program is created.
      if (isPythonAssignment(assignment.constraints) || isBlocklyAssignment(assignment.constraints)) { if (active) navigate(practicalLabPath(isBlocklyAssignment(assignment.constraints) ? 'blockly' : 'python', attempt.classroom_assignment_id, attempt.id), { replace: true }); return; }
      if (active && (quizAttempt || (assignment.constraints as { kind?: string } | null | undefined)?.kind === 'knowledge_check')) setLoadingQuiz(true);
      if (active) { setEarly({ title: assignment.title, instructions: assignment.instructions ?? null }); setLoadStage('program'); }
      // Lesson and challenge objects only decorate the page; they must never delay the editor.
      let lessonValue: LessonDetailResponse | null = null;
      if (assignment.lesson_id) void catalogApi.lessonDetail(assignment.lesson_id, token).then((found) => { lessonValue = found; if (active) setData((current) => (current ? { ...current, lesson: found } : current)); }, () => undefined);
      if ((assignment.constraints as { kind?: string } | null | undefined)?.kind === 'knowledge_check') {
        if (active) setData({ attempt, assignment, lesson: lessonValue, program: { id: '', title: assignment.title, workspace_json: emptyWorkspace, robot_program: emptyRobotProgram } });
        return;
      }
      if (assignment.challenge_id) {
        void catalogApi.challengeObjects(assignment.challenge_id, token).then((objects) => {
          if (!active) return;
          const object = objects.find((item) => item.object_key === 'target-a' || item.object_key === 'cube-red');
          const pose = (object?.target_pose ?? object?.initial_pose) as { frame?: string; arm?: 'left' | 'right'; position?: { x?: number; y?: number; z?: number } } | undefined;
          if (pose?.frame === 'learning_preview_v1' && pose.position && Number.isInteger(pose.position.x) && Number.isInteger(pose.position.y) && Number.isInteger(pose.position.z)) setLearningTarget({ label: typeof object?.label === 'string' ? object.label : 'Target A', frame: pose.frame, arm: pose.arm, position: pose.position as { x: number; y: number; z: number } } as never);
          const zoneObj = objects.find((item) => item.object_type === 'target_zone' || item.object_key === 'target-zone-a');
          if (zoneObj) {
            const props = (zoneObj.properties ?? {}) as Record<string, unknown>;
            if (typeof props.x === 'number' && typeof props.y === 'number' && typeof props.w === 'number' && typeof props.h === 'number') setTargetZone({ x: props.x, y: props.y, w: props.w, h: props.h });
          }
        }, () => undefined);
      }
      const programOutcome = await programRequest;
      if (programOutcome.error) throw programOutcome.error;
      let program: ApiProgram;
      let versions: Awaited<ReturnType<typeof learnerApi.versions>> = [];
      if (programOutcome.value) program = programOutcome.value.program;
      // A final or closed attempt that never saved a program is shown empty: the server rejects creating one.
      else if (workspaceLock(attempt, assignment)) program = { id: '', title: assignment.title, workspace_json: emptyWorkspace, robot_program: emptyRobotProgram };
      else { program = await learnerApi.createProgram(attempt.id, token, { title: assignment.title, workspaceJson: emptyWorkspace, robotProgram: emptyRobotProgram }); }
      perfMark('practice:program');
      const evidence = evidenceRequest ?? settle(Promise.all([learnerApi.submissions(token), learnerApi.experiments(token), learnerApi.symbolicEvaluations(token)]));
      if (programOutcome.value) versions = await learnerApi.versions(program.id, token);
      const evidenceOutcome = await evidence;
      if (evidenceOutcome.error) throw evidenceOutcome.error;
      const [submissions, experiments, evaluations] = evidenceOutcome.value!;
      perfMark('practice:versions');
      const recovered = recoverEvidence(versions, submissions, experiments.filter((item) => item.input_snapshot?.attemptId === attempt.id), evaluations);
      if (active && recovered) {
        setLastProgramVersionId(recovered.version.id);
        setActiveVersion({ id: recovered.version.id, version_number: recovered.version.version_number });
        baselinePending.current = true; // the baseline is taken from Blockly's own serialization once the canvas has loaded the saved workspace
        lastVersionSnapshot.current = workspaceFingerprint(program.workspace_json);
        setIsDirtyAfterVersion(false);
        setEvaluation(recovered.evaluation);
        setEvidenceStage('evaluation_persisted');
      } else if (active && versions[0]) {
        setLastProgramVersionId(versions[0].id);
        setActiveVersion({ id: versions[0].id, version_number: versions[0].version_number });
        baselinePending.current = true;
        lastVersionSnapshot.current = workspaceFingerprint(program.workspace_json);
        setIsDirtyAfterVersion(false);
      }
      if (active) { setData({ attempt, assignment, program, lesson: lessonValue }); setAttemptLocked(attempt.status !== 'in_progress'); perfMark('practice:data-ready'); }
    })().catch((requestError: unknown) => { if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load this practice workspace.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attemptId, quizHint, session, navigate]);
  const allowedBlocks = useMemo(() => Array.isArray(data?.assignment.allowed_blocks) && data.assignment.allowed_blocks.every((item) => typeof item === 'string') ? data.assignment.allowed_blocks as string[] : [], [data?.assignment.allowed_blocks]);
  const assignmentConstraints = data?.assignment.constraints && typeof data.assignment.constraints === 'object' && !Array.isArray(data.assignment.constraints) ? data.assignment.constraints as Record<string, unknown> : {};
  const isCurriculumProgramming = assignmentConstraints.kind === 'symbolic_program';
  const allowsLearningPreviewMove = isCurriculumProgramming ? allowedBlocks.includes('preview.move_xyz') : data?.assignment.title === 'Reach a Target';
  const isReachTarget = isCurriculumProgramming ? Boolean(assignmentConstraints.target) : data?.assignment.title === 'Reach a Target';
  const instructorOnly = !isCurriculumProgramming && !isReachTarget && data?.assignment.challenge_id === null;
  const targetLabel = isReachTarget ? (assignmentConstraints.target as { label?: string } | undefined)?.label ?? 'Target A' : null;
  const curriculumToolbox = useMemo(() => isCurriculumProgramming ? buildCurriculumToolbox(allowedBlocks) : null, [allowedBlocks, isCurriculumProgramming]);
  const allowedBlockTypes = useMemo(() => new Set(curriculumToolbox?.ok ? curriculumToolbox.blockTypes : []), [curriculumToolbox]);
  useEffect(() => load(), [load]);
  const lock = data ? workspaceLock(attemptLocked && data.attempt.status === 'in_progress' ? { ...data.attempt, status: 'submitted' } : data.attempt, data.assignment) : null;
  const writable = Boolean(data) && !lock;
  writableRef.current = writable;
  useEffect(() => {
    if (!session || !attemptId || assignmentConstraints.kind === 'knowledge_check' || isCurriculumProgramming || isReachTarget || !(mode === 'physical-enabled' && STUDENT_PHYSICAL_RUN_UI)) return;
    let active = true;
    void Promise.all([executionClient.getRobotStatus(session.access_token,attemptId),executionClient.restoreExecution({accessToken:session.access_token,attemptId})]).then(([status,execution]) => { if (active) { setRobotStatus(status); setRobotExecution(execution); } }).catch((requestError:unknown) => { if (active) setRobotStatus({ state: 'offline', robotName: 'Robot', message: requestError instanceof Error?requestError.message:'Physical eligibility could not be checked.', isMock: false, eligible:false }); });
    return () => { active = false; };
  }, [assignmentConstraints.kind, attemptId, executionClient, isCurriculumProgramming, isReachTarget, mode, session]);
  useEffect(() => {
    if (!(mode === 'physical-enabled' && STUDENT_PHYSICAL_RUN_UI) || !session || !robotExecution || !['pending','queued', 'running'].includes(robotExecution.state)) return undefined;
    const timer = window.setInterval(() => void executionClient.getExecution({ accessToken: session.access_token, executionId: robotExecution.id }).then(setRobotExecution).catch((requestError: unknown) => setRobotError(requestError instanceof Error ? requestError.message : 'Could not read robot execution.')), 700);
    return () => window.clearInterval(timer);
  }, [executionClient, mode, robotExecution, session]);

  const mission = useMemo(() => {
    const commands = generation?.program.commands ?? [];
    const selectedLeft = commands.some((command) => command.op === 'arm_select' && command.arm === 'left');
    const openIndex = commands.findIndex((command) => command.op === 'gripper' && command.action === 'open' && command.arm === 'left');
    const waitIndex = commands.findIndex((command, index) => index > openIndex && command.op === 'wait' && command.seconds >= 1);
    const closeIndex = commands.findIndex((command, index) => index > waitIndex && command.op === 'gripper' && command.action === 'close' && command.arm === 'left');
    const lastLeftGripper = [...commands].reverse().find((command) => command.op === 'gripper' && command.arm === 'left');
    return { selectedLeft, opened: openIndex >= 0, ordered: openIndex >= 0 && waitIndex >= 0 && closeIndex >= 0, waited: waitIndex >= 0, closed: lastLeftGripper?.op === 'gripper' && lastLeftGripper.action === 'close' };
  }, [generation]);

  const previewSteps = useMemo<CanonicalNestStep[]>(() => {
    if (!generation) return [];
    const canonical = toCanonicalNestRobotProgram(generation.program, { allowLearningPreviewMove: allowsLearningPreviewMove });
    return canonical.ok ? canonical.program.steps : [];
  }, [allowsLearningPreviewMove, generation]);

  useEffect(() => {
    if (!previewPlaying || previewIndex >= previewSteps.length) return undefined;
    const step = previewSteps[previewIndex];
    const delay = (step.type === 'wait' ? step.durationMs : 650) / previewSpeed;
    const timer = window.setTimeout(() => {
      if (step.type === 'arm.select') setPreviewSelectedArm(step.arm);
      if (step.type === 'gripper.open' || step.type === 'gripper.close') setPreviewState((previous) => ({ ...previous, arms: { ...previous.arms, [previewSelectedArm]: { ...previous.arms[previewSelectedArm], gripper: step.type === 'gripper.open' ? 'open' : 'closed' } } }));
      if (step.type === 'home') setPreviewState((previous) => {
        const home = createInitialState().arms[step.arm];
        return { ...previous, arms: { ...previous.arms, [step.arm]: { ...home, gripper: previous.arms[step.arm].gripper } } };
      });
      if (step.type === 'preview.move_xyz') setPreviewState((previous) => ({ ...previous, arms: { ...previous.arms, [step.arm]: { ...previous.arms[step.arm], tool: { x: step.position.x, y: step.position.y, z: step.position.z } } } }));
      setPreviewIndex((index) => index + 1);
    }, Math.max(180, delay));
    return () => window.clearTimeout(timer);
  }, [previewIndex, previewPlaying, previewSelectedArm, previewSpeed, previewSteps]);

  useEffect(() => { if (previewIndex >= previewSteps.length && previewSteps.length > 0) setPreviewPlaying(false); }, [previewIndex, previewSteps.length]);

  const refreshGeneration = (workspace: Blockly.WorkspaceSvg) => setGeneration(generateProgram(workspace, { id: data?.program.id ?? 'practice', name: data?.program.title ?? 'Practice program' }));

  const persistWorkspace = (workspace: Blockly.WorkspaceSvg, immediate = false) => {
    if (!session || !data || !writableRef.current || submittingRef.current) return;
    const snapshot = Blockly.serialization.workspaces.save(workspace);
    const disallowed = isCurriculumProgramming ? validateWorkspaceBlockTypes(snapshot, allowedBlockTypes) : [];
    setDisallowedBlocks(disallowed);
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    setSaveState(immediate ? 'saving' : 'unsaved'); setSaveError(null);
    const save = () => {
      if (!writableRef.current) return;
      setSaveState('saving');
      const generated = generateProgram(workspace, { id: data.program.id, name: data.program.title });
      const canonical = toCanonicalNestRobotProgram(generated.program, { allowLearningPreviewMove: allowsLearningPreviewMove });
      const robotProgram = !disallowed.length && !generated.problems.some((problem) => problem.severity === 'error') && canonical.ok ? canonical.program : undefined;
      saveChain.current = saveChain.current.catch(() => undefined).then(() => learnerApi.updateProgram(data.program.id, session.access_token, { workspaceJson: snapshot, ...(robotProgram ? { robotProgram } : {}) }))
        .then(() => { setSaveState('saved'); setData((current) => (current ? { ...current, program: { ...current.program, workspace_json: snapshot } } : current)); }) // a canvas that locks later (closing time) reloads the latest saved work
        .catch((requestError: unknown) => {
          // The attempt was submitted or closed elsewhere: reload so the page shows the server's read-only state.
          if (requestError instanceof ApiError && (requestError.code === 'ATTEMPT_NOT_IN_PROGRESS' || requestError.code === 'ASSIGNMENT_CLOSED')) { writableRef.current = false; load(); return; }
          setSaveState('error'); setSaveError(requestError instanceof Error ? requestError.message : 'Could not save your workspace.');
        });
    };
    if (immediate) save(); else saveTimer.current = window.setTimeout(save, 700);
  };

  const validateProgram = () => {
    const workspace = workspaceRef.current;
    if (!workspace || !data) return;
    const result = generateProgram(workspace, { id: data.program.id, name: data.program.title });
    setGeneration(result);
    const disallowed = isCurriculumProgramming ? validateWorkspaceBlockTypes(Blockly.serialization.workspaces.save(workspace), allowedBlockTypes) : [];
    if (disallowed.length) return setValidationMessage(`This saved program uses ${disallowed.length} block${disallowed.length === 1 ? '' : 's'} that are not available for this lesson. Remove them before creating a version.`);
    const errors = result.problems.filter((problem) => problem.severity === 'error');
    const canonical = toCanonicalNestRobotProgram(result.program, { allowLearningPreviewMove: allowsLearningPreviewMove });
    if (errors.length) return setValidationMessage(`Fix ${errors.length} Blockly error${errors.length === 1 ? '' : 's'} before evaluation.`);
    if (!canonical.ok) return setValidationMessage(canonical.issues[0]?.message ?? 'This program cannot be evaluated yet.');
    setValidationMessage('Program is valid and ready for server evaluation.');
  };

  const submitAndEvaluate = async () => {
    const workspace = workspaceRef.current;
    if (!workspace || !session || !data || evaluationLock.current) return;
    if (!writable) { setEvaluationError(attemptLockedMessage); return; }
    evaluationLock.current=true; setEvaluation(null); setLastProgramVersionId(null); setEvaluationError(null); setValidationMessage(null); setEvaluating(true); setEvidenceStage('none');
    try {
      const generated = generateProgram(workspace, { id: data.program.id, name: data.program.title });
      setGeneration(generated);
      const disallowed = isCurriculumProgramming ? validateWorkspaceBlockTypes(Blockly.serialization.workspaces.save(workspace), allowedBlockTypes) : [];
      if (disallowed.length) throw new Error('This saved program contains blocks that are not available for this lesson. Your saved work was preserved; remove those blocks before submitting.');
      const errors = generated.problems.filter((problem) => problem.severity === 'error');
      if (errors.length) throw new Error(`Fix ${errors.length} Blockly error${errors.length === 1 ? '' : 's'} before submitting.`);
      const canonical = toCanonicalNestRobotProgram(generated.program, { allowLearningPreviewMove: allowsLearningPreviewMove });
      if (!canonical.ok) throw new Error(canonical.issues[0]?.message ?? 'This program cannot be evaluated yet.');
      const workspaceJson = Blockly.serialization.workspaces.save(workspace);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      await saveChain.current.catch(() => undefined);
      setSaveState('saving');
      // No challenge means there is nothing to evaluate against: keep the version and the run as evidence for the instructor.
      if (instructorOnly) {
        await learnerApi.updateProgram(data.program.id,session.access_token,{workspaceJson,robotProgram:canonical.program});setSaveState('saved');
        const version=await learnerApi.createVersion(data.program.id,session.access_token,'Student lesson evaluation');setLastProgramVersionId(version.id);setActiveVersion({ id: version.id, version_number: version.version_number });lastVersionSnapshot.current=workspaceFingerprint(workspaceJson);setIsDirtyAfterVersion(false);
        const experiment=await learnerApi.createSchematic(data.attempt.id,session.access_token,version.id);if(experiment.status==='pending')await learnerApi.runSchematic(experiment.id,session.access_token);
        const previewStarted = startPreviewOfSaved();
        setValidationMessage(`Version ${version.version_number} saved and simulated. This assignment has no automatic checks; your instructor reviews what you submit.${previewStarted ? '' : ' Press Preview to watch it in the 3D view.'}`);
        return;
      }
      const result=await runC1Evidence({saveProgram:async()=>{await learnerApi.updateProgram(data.program.id,session.access_token,{workspaceJson,robotProgram:canonical.program});setSaveState('saved');setEvidenceStage('program_saved');},createVersion:async()=>{const version=await learnerApi.createVersion(data.program.id,session.access_token,'Student lesson evaluation');setLastProgramVersionId(version.id);setActiveVersion({ id: version.id, version_number: version.version_number });lastVersionSnapshot.current = JSON.stringify(workspaceJson);setIsDirtyAfterVersion(false);setEvidenceStage('version_created');return version;},createExperiment:async versionId=>{const experiment=await learnerApi.createSchematic(data.attempt.id,session.access_token,versionId);setEvidenceStage('experiment_created');return experiment;},runExperiment:async experimentId=>{const output=await learnerApi.runSchematic(experimentId,session.access_token);setEvidenceStage('experiment_run');return output;},evaluate:async experimentId=>{const evidence=await learnerApi.evaluateSymbolic(experimentId,session.access_token);setEvidenceStage('evaluation_persisted');return evidence;}});
      setEvaluation(result.evaluation);
      if (!startPreviewOfSaved()) setValidationMessage('Saved and evaluated. Press Preview to watch it in the 3D view.');
    } catch (requestError) { setEvaluationError(requestError instanceof Error ? requestError.message : 'Could not evaluate this program.'); }
    finally { evaluationLock.current=false; setEvaluating(false); }
  };

  const saveCurriculumVersion = async () => {
    const workspace = workspaceRef.current;
    if (!workspace || !session || !data || !writable || evaluationLock.current) return;
    evaluationLock.current = true; setEvaluating(true); setEvaluationError(null); setValidationMessage(null); setSimulationSystemError(null);
    try {
      const snapshot = Blockly.serialization.workspaces.save(workspace);
      const disallowed = validateWorkspaceBlockTypes(snapshot, allowedBlockTypes);
      setDisallowedBlocks(disallowed);
      if (disallowed.length) throw new Error('Remove blocks that are not available for this lesson before creating a version. Your draft remains saved.');
      const generated = generateProgram(workspace, { id: data.program.id, name: data.program.title });
      const errors = generated.problems.filter((problem) => problem.severity === 'error');
      if (errors.length) throw new Error(`Fix ${errors.length} Blockly error${errors.length === 1 ? '' : 's'} before creating a version.`);
      const canonical = toCanonicalNestRobotProgram(generated.program, { allowLearningPreviewMove: allowsLearningPreviewMove });
      if (!canonical.ok) throw new Error(canonical.issues[0]?.message ?? 'This program cannot become a version yet.');
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      setSaveState('saving');
      const versionWork = saveChain.current.catch(() => undefined).then(async () => {
        await learnerApi.updateProgram(data.program.id, session.access_token, { workspaceJson: snapshot, robotProgram: canonical.program });
        return learnerApi.createVersion(data.program.id, session.access_token, `Practice save · ${data.lesson?.title ?? data.assignment.title}`.slice(0, 500));
      });
      saveChain.current = versionWork.then(() => undefined);
      const version = await versionWork;
      setSaveState('saved');
      setLastProgramVersionId(version.id);
      setActiveVersion({ id: version.id, version_number: version.version_number });
      lastVersionSnapshot.current = workspaceFingerprint(snapshot);
      setIsDirtyAfterVersion(false);
      setValidationMessage(`Immutable ProgramVersion ${version.version_number} saved. Ready for simulation.`);
    } catch (requestError) { setEvaluationError(requestError instanceof Error ? requestError.message : 'Could not create a ProgramVersion.'); }
    finally { evaluationLock.current = false; setEvaluating(false); }
  };

  const runSimulation = async () => {
    const workspace = workspaceRef.current;
    if (!session || !data || !activeVersion || isDirtyAfterVersion || evaluationLock.current) return;
    evaluationLock.current = true;
    setSimulating(true);
    setSimulationSystemError(null);
    setEvaluationError(null);
    setValidationMessage(null);
    try {
      if (workspace) {
        const snapshot = Blockly.serialization.workspaces.save(workspace);
        const disallowed = isCurriculumProgramming ? validateWorkspaceBlockTypes(snapshot, allowedBlockTypes) : [];
        if (disallowed.length) throw new Error('Your workspace contains disallowed blocks. Remove them before running simulation.');
      }
      const experiment = await learnerApi.createSchematic(data.attempt.id, session.access_token, activeVersion.id);
      if (experiment.status === 'pending') {
        await learnerApi.runSchematic(experiment.id, session.access_token);
      }
      const evalResult = await learnerApi.evaluateSymbolic(experiment.id, session.access_token);
      setEvaluation(evalResult);
      if (evalResult.verdict === 'passed') {
        await queryClient.invalidateQueries({ queryKey: studentLearningKeys.all }).catch(() => undefined);
      }
    } catch (requestError) {
      setSimulationSystemError(requestError instanceof Error ? requestError.message : 'Simulation evaluation encountered an error.');
    } finally {
      evaluationLock.current = false;
      setSimulating(false);
    }
  };

  /** THE explicit, confirmed final action: creates the attempt's one final submission and locks the attempt. A run never does this. */
  const submitAssignment = async () => {
    const versionId = activeVersion?.id ?? lastProgramVersionId;
    if (!session || !data || !versionId || !writable || submittingRef.current) return;
    setConfirmSubmit(false); setFinalSubmitting(true); setFinalSubmitError(null);
    submittingRef.current = true;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    const atSubmit = workspaceRef.current ? Blockly.serialization.workspaces.save(workspaceRef.current) : data.program.workspace_json;
    try {
      await saveChain.current.catch(() => undefined);
      await learnerApi.submit(data.attempt.id, session.access_token, versionId);
      // Show the server's frozen copy; if it cannot be re-read, the content captured when Submit was confirmed.
      const stored = await Promise.resolve(learnerApi.attempt(data.attempt.id, session.access_token)).catch(() => null);
      const attempt = stored && stored.status !== 'in_progress' ? stored : { ...data.attempt, status: 'submitted', workspace_snapshot: atSubmit };
      writableRef.current = false;
      setData((current) => (current ? { ...current, attempt } : current));
      setAttemptLocked(true); setSaveError(null); setValidationMessage(null);
      await queryClient.invalidateQueries({ queryKey: studentLearningKeys.all }).catch(() => undefined);
    } catch (requestError) {
      setFinalSubmitError(requestError instanceof ApiError && requestError.status === 500 ? 'Your work was not submitted because of an unexpected error. Please try again.'
        : requestError instanceof Error ? requestError.message : 'The assignment could not be submitted.');
      submittingRef.current = false;
      if (workspaceRef.current) persistWorkspace(workspaceRef.current); // keeps changes made while the request was in flight
    } finally { submittingRef.current = false; setFinalSubmitting(false); }
  };

  const resetPreview = () => { setPreviewPlaying(false); setPreviewIndex(0); setPreviewSelectedArm('left'); setPreviewState(createInitialState()); };
  /** After a successful save-and-run, replay the program just saved in the 3D stage; reduced motion gets a hint instead. */
  const startPreviewOfSaved = (): boolean => {
    resetPreview();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    setPreviewPlaying(true);
    return true;
  };
  const togglePreview = () => { if (previewIndex >= previewSteps.length) resetPreview(); setPreviewPlaying((playing) => !playing || previewIndex >= previewSteps.length); };
  const runRobot = async () => {
    if (!session || !attemptId || robotStarting) return;
    setConfirmRobotRun(false); setRobotError(null); setRobotStarting(true);
    try { setRobotExecution(await executionClient.executeProgram({ accessToken: session.access_token, attemptId })); }
    catch (requestError) { setRobotError(requestError instanceof Error ? requestError.message : 'Could not start robot execution.'); }
    finally { setRobotStarting(false); }
  };
  const stopRobot = async () => {
    if (!session || !robotExecution) return;
    try { setRobotExecution(await executionClient.stopExecution({ accessToken: session.access_token, executionId: robotExecution.id })); }
    catch (requestError) { setRobotError(requestError instanceof Error ? requestError.message : 'Could not stop robot execution.'); }
  };

  if (loading) return loadingQuiz ? <QuizSkeleton title={early?.title} /> : <PracticeSkeleton early={early} stage={loadStage} />;
  if (error || !data) return <EmptyState icon={<FileQuestionIcon />} title="Practice workspace unavailable" description={error ?? 'This practice attempt could not be opened.'} action={<div className="flex gap-2"><Button variant="secondary" onClick={load} icon={<RotateCcwIcon className="h-4 w-4" />}>Try again</Button><Link to="/courses" className="inline-flex h-9 items-center rounded-md border border-line-strong px-3.5 text-sm font-medium text-ink hover:bg-sunken">Courses</Link></div>} />;
  if (mode === 'physical-enabled' && data.assignment.title === 'VR Robot Control') return <VrPractice attempt={data.attempt} token={session?.access_token ?? ''} />;
  if (mode === 'physical-enabled' && data.assignment.title === 'Teach by Demonstration') return <DemonstrationPractice attempt={data.attempt} token={session?.access_token ?? ''} />;
  const publicQuiz = (data.attempt.workspace_snapshot ?? data.attempt.quiz) as PublicQuizSnapshot | undefined;
  if (assignmentConstraints.kind === 'knowledge_check') {
    if (publicQuiz?.kind === 'question_bank_quiz' && publicQuiz.schemaVersion === 1 && Array.isArray(publicQuiz.questions) && session) {
    // `result_snapshot` is `{}` (NOT NULL default) until the server grades the attempt; only a graded snapshot is a prior result.
    const prior = data.attempt.result_snapshot && typeof data.attempt.result_snapshot === 'object' && typeof (data.attempt.result_snapshot as { score?: unknown }).score === 'number'
      ? data.attempt.result_snapshot as import('../lib/api').KnowledgeCheckSubmissionResult : null;
    return <KnowledgeCheckAttempt title={data.assignment.title} snapshot={publicQuiz} result={prior} analytics={<QuizResultDashboard attemptId={data.attempt.id} token={session.access_token} classroomAssignmentId={data.attempt.classroom_assignment_id} retakeTo={data.lesson ? undefined : `/my-learning/${data.attempt.classroom_assignment_id}`} />} initialDraft={data.attempt.draft_response?.answers} draftSavedAt={data.attempt.draft_saved_at} readOnly={data.attempt.status !== 'in_progress'} confirmSubmit nextSteps={data.lesson ? (result) => <QuizCourseNextSteps lesson={data.lesson!} classroomAssignmentId={data.attempt.classroom_assignment_id} assignmentId={data.assignment.assignment_id} passed={result ? result.passed : null} token={session.access_token} /> : undefined} backTo={{ to: `/my-learning/${data.attempt.classroom_assignment_id}`, label: quizNoRetry ? 'Back to this quiz: attempts and results' : 'Back to this quiz: attempts, remaining attempts and retake' }} onSaveDraft={(answers) => learnerApi.saveQuizDraft(data.attempt.id, answers, session.access_token).then(() => undefined)} onSubmit={(answers) => learnerApi.submitKnowledgeCheck(data.attempt.id, { answers }, session.access_token).then((graded) => { void queryClient.invalidateQueries({ queryKey: studentLearningKeys.all }); void queryClient.invalidateQueries({ queryKey: ['course-learning-shell'] }); return graded; })} />;
    }
    const recorded = recordedKnowledgeCheck(data.attempt.result_snapshot);
    if (recorded) return <RecordedQuizResult title={data.assignment.title} result={recorded} submittedAt={data.attempt.submitted_at} attemptsTo={`/my-learning/${data.attempt.classroom_assignment_id}`} />;
    return <EmptyState icon={<FileQuestionIcon />} title="Knowledge Check stays in Lesson Detail" description="This attempt does not contain a published server-graded quiz snapshot. Return to the lesson to open its quiz." action={<Link to={data.lesson ? `/courses/${data.lesson.course_id}/lessons/${data.lesson.id}` : '/courses'} className="inline-flex h-9 items-center rounded-md border border-line-strong px-3.5 text-sm font-medium text-ink hover:bg-sunken">Return to lesson</Link>} />;
  }

  const finalAttempt = lock === 'submitted' || lock === 'evaluated' || lock === 'graded';
  const toolbox = isCurriculumProgramming ? (curriculumToolbox?.ok ? curriculumToolbox.toolbox : { kind: 'categoryToolbox', contents: [] }) : isReachTarget ? reachTargetToolbox : openCloseGripperToolbox;
  const toolboxError = curriculumToolbox && !curriculumToolbox.ok ? `This lesson includes an unavailable block capability: ${curriculumToolbox.unknownIds.join(', ')}. The toolbox is locked until the assignment is corrected.` : null;
  const savedDisallowed = disallowedBlocks ?? (isCurriculumProgramming ? validateWorkspaceBlockTypes(data.program.workspace_json, allowedBlockTypes) : []);
  return <div className="mx-auto w-full max-w-[1680px] px-4 py-6 md:px-8 md:py-9">
    <Link to={data.lesson ? `/courses/${data.lesson.course_id}/lessons/${data.lesson.id}` : '/courses'} className="text-[13px] text-ink-muted hover:text-ink">← {data.lesson ? 'Lesson detail' : 'Courses'}</Link>
    {data.lesson && <header className="mt-4"><p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">{data.lesson.course_title}</p><h1 className="mt-1 text-xl font-semibold text-ink">{data.lesson.title}</h1><p className="mt-2 max-w-3xl text-sm text-ink-muted"><strong className="text-ink">Completion goal:</strong> {data.lesson.content.completionCriteria}</p></header>}
    {isReachTarget && <section className="mt-5 rounded-xl border border-line-strong bg-accent-soft p-4 text-sm text-ink"><strong>Learn · Predict</strong><p className="mt-1 text-ink-muted">X, Y and Z describe a lesson-only coordinate frame. Predict where Target A is, then build and compare your answer.</p><p className="mt-2 font-medium text-accent-ink">Visual learning preview — not physical robot reachability.</p></section>}
    {lock && <section role="status" aria-label="Read-only attempt" className="mt-5 rounded-xl border border-line bg-sunken/50 p-4 text-sm text-ink"><strong>{lockNotice[lock].title}</strong> · {lockNotice[lock].detail} You can still read the program and play the preview. <Link to={`/my-learning/${data.assignment.id}`} className="font-medium text-accent hover:text-accent-hover">View attempts, files and results</Link></section>}
    <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(640px,1.35fr)_minmax(420px,0.85fr)]">
      <main className="min-w-0 rounded-xl border border-line bg-surface p-4 md:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm text-ink-muted">Practice workspace · Task</p><h2 className="mt-2 break-words text-2xl font-semibold text-ink">{data.assignment.title}</h2>{(data.attempt.attempt_number || data.assignment.challenge_title) && <p data-testid="attempt-context" className="mt-1 break-words text-xs text-ink-subtle">{[data.attempt.attempt_number ? `Attempt ${data.attempt.attempt_number}` : null, data.assignment.challenge_title ? `Challenge: ${data.assignment.challenge_title}` : null, data.attempt.submitted_at ? `Submitted ${new Date(data.attempt.submitted_at).toLocaleString()}` : null].filter(Boolean).join(' · ')}</p>}<p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-ink-muted">{data.assignment.instructions ?? 'Follow the mission instructions, then validate your Blockly program.'}</p></div><div data-tour="actions" className="flex items-center gap-2"><span role="status" className={saveState === 'error' ? 'text-xs text-danger' : 'text-xs text-ink-subtle'}>{lock ? 'Read-only' : saveState === 'unsaved' ? 'Unsaved changes' : saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved to VISTA' : 'Save failed'}</span>{writable && <><Button size="sm" variant="secondary" disabled={Boolean(toolboxError)} onClick={validateProgram}>Validate</Button><Button size="sm" variant="secondary" loading={evaluating} disabled={Boolean(toolboxError || savedDisallowed.length)} onClick={() => void (isCurriculumProgramming ? saveCurriculumVersion() : submitAndEvaluate())}>{isCurriculumProgramming ? 'Save version' : instructorOnly ? 'Save & run' : 'Run & evaluate'}</Button></>}{isCurriculumProgramming && (writable || finalAttempt) && <Button size="sm" variant="primary" loading={simulating} disabled={Boolean(simulating || evaluating || toolboxError || savedDisallowed.length || !activeVersion || isDirtyAfterVersion)} onClick={() => void runSimulation()}>Run simulation</Button>}</div></div>{lastProgramVersionId && <p role="status" className="mt-3 text-xs text-ink-muted">Immutable ProgramVersion: <code>{lastProgramVersionId}</code></p>}{isCurriculumProgramming && isDirtyAfterVersion && activeVersion && <p role="status" className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-xs font-medium text-ink">Save a new version before running simulation.</p>}{toolboxError && <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{toolboxError}</p>}{savedDisallowed.length > 0 && <p role="alert" className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">Your saved workspace contains blocks outside this lesson’s toolbox ({savedDisallowed.join(', ')}). Nothing was deleted; remove them before creating valid evidence.</p>}{instructorOnly && writable && <p className="mt-3 text-xs text-ink-muted">No automatic checks are configured for this assignment. Your instructor reviews the version you submit.</p>}{saveError && <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{saveError}</p>}{validationMessage && <p role="status" className="mt-3 rounded-md bg-accent-soft px-3 py-2 text-xs text-accent-ink">{validationMessage}</p>}{simulationSystemError && <div role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger flex items-start gap-2"><TriangleAlertIcon className="h-4 w-4 shrink-0 mt-0.5" /><div><strong>System error:</strong> {simulationSystemError}</div></div>}{evaluationError && <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{evidenceStage==='submission_persisted'||evidenceStage==='experiment_created'||evidenceStage==='experiment_run'?'Submission persisted · ':''}{evaluationError}</p>}<div data-tour="workspace" className="relative mt-5 h-[min(62vh,680px)] min-h-[460px] overflow-hidden rounded-lg border border-line bg-canvas"><BlocklyCanvas key={`${data.program.id}:${writable ? 'edit' : 'locked'}`} initialState={displayedWorkspace(lock, data.attempt, data.program.workspace_json)} readOnly={!writable} toolbox={toolbox} onReady={(workspace) => { perfMark('practice:blockly-ready'); workspaceRef.current = workspace; if (baselinePending.current) { baselinePending.current = false; lastVersionSnapshot.current = workspaceFingerprint(Blockly.serialization.workspaces.save(workspace)); setIsDirtyAfterVersion(false); } refreshGeneration(workspace); setDisallowedBlocks(isCurriculumProgramming ? validateWorkspaceBlockTypes(data.program.workspace_json, allowedBlockTypes) : []); }} onChange={(event) => { if (event?.isUiEvent) return; if (workspaceRef.current) { refreshGeneration(workspaceRef.current); persistWorkspace(workspaceRef.current); if (writableRef.current && lastVersionSnapshot.current !== null) setIsDirtyAfterVersion(isModifiedSince(lastVersionSnapshot.current, Blockly.serialization.workspaces.save(workspaceRef.current))); } }} onBeforeDispose={(workspace) => persistWorkspace(workspace, true)} /></div><p className="mt-3 text-xs text-ink-subtle">Preview lets you see how your program moves the robot locally. Run Simulation checks whether your saved program completes the lesson task.</p></main>
      <aside className="space-y-4 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto xl:pr-1">{writable && <section aria-label="Submit assignment" className="rounded-xl border border-line bg-surface p-5"><h3 className="text-sm font-semibold text-ink">Final submission</h3><p className="mt-1 text-xs text-ink-muted">Running and saving can be repeated. Submitting sends your latest saved version to your teacher, makes this attempt final and locks editing.</p><Button className="mt-3" variant="primary" loading={finalSubmitting} disabled={!(activeVersion ?? lastProgramVersionId) || evaluating || simulating || isDirtyAfterVersion} onClick={() => setConfirmSubmit(true)}>Submit assignment</Button>{!(activeVersion ?? lastProgramVersionId) && <p className="mt-2 text-xs text-ink-subtle">Save a version first.</p>}{isDirtyAfterVersion && <p className="mt-2 text-xs text-ink-subtle">Save a new version of your latest changes first.</p>}{finalSubmitError && <p role="alert" className="mt-2 text-xs text-danger">{finalSubmitError}</p>}</section>}{acceptsAttachments(data.assignment.constraints) && <section className="rounded-xl border border-line bg-surface p-5"><p className="text-xs font-medium uppercase tracking-wide text-accent-ink">Attachments · optional</p><p className="mt-1 text-xs text-ink-muted">Attach files before you submit; submitting makes this attempt final.</p><AttachmentUploader attemptId={data.attempt.id} token={session?.access_token ?? ''} readOnly={!writable} /></section>}<ProgramPreview state={previewState} steps={previewSteps} index={previewIndex} playing={previewPlaying} speed={previewSpeed} onToggle={togglePreview} onReset={resetPreview} onSpeed={setPreviewSpeed} target={learningTarget} targetZone={targetZone} />{isReachTarget ? <ReachTargetPanel target={learningTarget} steps={previewSteps} evaluation={evaluation} /> : <><LessonGuide onStartTour={() => setTourOpen(true)} onOpenGuide={() => setGuideOpen(true)} /><section className="rounded-xl border border-line bg-surface p-5"><p className="text-xs font-medium uppercase tracking-wide text-accent-ink">Mission</p><h2 className="mt-2 text-base font-semibold text-ink">{data.assignment.title}</h2><p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{data.assignment.instructions}</p>{!isCurriculumProgramming && <ul className="mt-5 space-y-3"><MissionItem done={mission.selectedLeft}>Select the left arm</MissionItem><MissionItem done={mission.opened}>Open gripper action found</MissionItem><MissionItem done={mission.ordered}>Open → wait → close</MissionItem><MissionItem done={mission.waited}>Wait at least 1 second</MissionItem><MissionItem done={mission.closed}>Finish with the left gripper closed</MissionItem></ul>}</section></>}{mode==='physical-enabled'&&(STUDENT_PHYSICAL_RUN_UI?<PhysicalExecutionPanel status={robotStatus} execution={robotExecution} canRun={Boolean(!isCurriculumProgramming&&!isReachTarget&&robotStatus?.eligible)} previewOnly={isCurriculumProgramming||isReachTarget} onRequestRun={() => setConfirmRobotRun(true)} onStop={() => void stopRobot()} error={robotError} />:<StudentPhysicalNotice/>)}{evaluation && <EvaluationResult evaluation={evaluation} lesson={data.lesson} taskName={data.assignment.challenge_title ?? data.assignment.title} targetLabel={targetLabel} canSubmit={writable} attemptId={data.attempt.id} onEditProgram={writable ? () => { document.querySelector<HTMLElement>('[data-tour="workspace"]')?.scrollIntoView({ behavior: 'smooth' }); } : undefined} onPreviewAgain={() => { resetPreview(); setPreviewPlaying(true); }} />}<p className="px-1 text-xs leading-relaxed text-ink-subtle">{isCurriculumProgramming || isReachTarget ? 'Visual learning preview — not an authoritative PASS and not physical robot reachability.' : mode==='physical-enabled'?'Physical authorization is always verified by VISTA before a run starts.':'This learning workspace creates schematic evidence only; no robot command is sent.'}</p></aside>
    </div>
    <ConfirmDialog open={confirmSubmit} tone="primary" title="Submit this assignment?" description={`${data.attempt.attempt_number ? `Attempt ${data.attempt.attempt_number} of ` : ''}“${data.assignment.title}”. This makes the attempt final. You will not be able to edit this attempt afterwards; you can start a new attempt if the assignment allows it.`} confirmLabel="Submit assignment" onCancel={() => setConfirmSubmit(false)} onConfirm={() => void submitAssignment()} />
    <PracticeWalkthrough open={tourOpen} onClose={() => setTourOpen(false)} />
    <QuickGuide open={guideOpen} onClose={() => setGuideOpen(false)} onStartTour={() => { setGuideOpen(false); setTourOpen(true); }} />
    <Dialog open={mode==='physical-enabled'&&STUDENT_PHYSICAL_RUN_UI&&confirmRobotRun} onClose={() => setConfirmRobotRun(false)} size="sm" title="Run on Robot?" footer={<><Button variant="secondary" onClick={() => setConfirmRobotRun(false)}>Cancel</Button><Button variant="danger" loading={robotStarting} disabled={!robotStatus?.eligible} onClick={() => void runRobot()}>Confirm run</Button></>}><div className="space-y-3 text-sm text-ink-muted"><p><strong className="text-ink">{robotStatus?.robotName ?? 'Robot'}</strong> will execute the server-approved program.</p><p>ProgramVersion: <span className="font-mono text-xs">{robotStatus?.programVersionId ?? 'Checking…'}</span></p><p>Persisted symbolic evaluation: <strong className="text-ok">PASS</strong></p><p>Confirm only when the workspace is clear and a supervisor has approved execution.</p></div></Dialog>
  </div>;
}

function MissionItem({ done, children }: { done: boolean; children: React.ReactNode }) {
  return <li className="flex items-start gap-2 text-[13px] text-ink"><span className="mt-px shrink-0">{done ? <CheckCircle2Icon className="h-4 w-4 text-ok" /> : <CircleIcon className="h-4 w-4 text-line-strong" />}</span><span>{children}</span></li>;
}

function EvaluationResult({ evaluation, lesson, taskName, targetLabel, canSubmit, attemptId, onEditProgram, onPreviewAgain }: { evaluation: ApiSymbolicEvaluation; lesson: LessonDetailResponse | null; taskName: string; targetLabel: string | null; canSubmit: boolean; attemptId?: string; onEditProgram?: () => void; onPreviewAgain?: () => void }) {
  const passed = evaluation.verdict === 'passed';
  const targetRule = evaluation.ruleResults.find((r) => r.type === 'preview_target_match');
  const failedRule = evaluation.ruleResults.find((r) => !r.passed);
  const feedbackMessage = evaluation.feedback?.message ?? failedRule?.message;
  const copy = resultCopy(evaluation, taskName, targetLabel);

  if (passed) {
    return (
      <section className="rounded-xl border border-ok/30 bg-ok-soft p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0 text-ok"><CheckCircle2Icon className="h-5 w-5" /></span>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-ink">Simulation Passed</h2>
            <p className="break-words text-sm font-medium text-ok">{copy.success}</p>
            <ModuleProgressNote lesson={lesson} canSubmit={canSubmit} />
            <div className="mt-4 flex flex-wrap gap-2 pt-1">
              <Link to={lesson ? `/courses/${lesson.course_id}` : '/courses'} className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-xs font-semibold text-white shadow-hairline hover:bg-accent/90">Continue to Course Path</Link>
              {attemptId && (
                <Link to={`/practice/${attemptId}/result/${evaluation.id}`} className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-hairline hover:bg-sunken">
                  View Simulation Result
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-danger/25 bg-danger-soft p-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 text-danger"><XCircleIcon className="h-5 w-5" /></span>
        <div className="w-full space-y-2">
          <h2 className="text-base font-semibold text-ink">Simulation Needs Changes</h2>
          <p className="break-words text-sm font-medium text-danger">{feedbackMessage ?? targetRule?.message ?? copy.failure}</p>
          <p className="break-words text-xs text-ink-muted">{copy.checks}</p>
          <p className="text-xs text-ink-muted">{copy.hint}</p>
          {evaluation.ruleResults.length > 0 && (
            <ul className="mt-3 space-y-2 rounded-lg border border-line bg-surface/80 p-3">
              {evaluation.ruleResults.map((rule) => (
                <li key={rule.ordinal} className="flex items-start gap-2 text-xs text-ink">
                  <span className="mt-0.5 shrink-0">
                    {rule.passed ? <CheckCircle2Icon className="h-3.5 w-3.5 text-ok" /> : <TriangleAlertIcon className="h-3.5 w-3.5 text-danger" />}
                  </span>
                  <div>
                    <span className="font-medium">{rule.message ?? ruleLabel(rule.type)}</span>
                    <span className="block text-xs text-ink-muted">{rule.reason}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-2 pt-1">
            {onEditProgram && <Button size="sm" variant="secondary" onClick={onEditProgram}>Edit Program</Button>}
            {onPreviewAgain && <Button size="sm" variant="secondary" onClick={onPreviewAgain}>Preview Again</Button>}
            {attemptId && (
              <Link to={`/practice/${attemptId}/result/${evaluation.id}`} className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-hairline hover:bg-sunken">
                View Simulation Result
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Completion and "next module" are claimed only from the course path the server returns, never from the run verdict alone. */
function ModuleProgressNote({ lesson, canSubmit }: { lesson: LessonDetailResponse | null; canSubmit: boolean }) {
  const { session, sessionRevision } = useSupabaseSession();
  const path = useQuery({
    queryKey: studentLearningKeys.coursePath(lesson?.course_id, session?.user?.id, sessionRevision),
    queryFn: () => progressionApi.coursePath(lesson?.course_id ?? '', session?.access_token ?? ''),
    enabled: Boolean(lesson && session),
    refetchOnMount: 'always',
  });
  const progress = lesson && path.isSuccess && path.isFetchedAfterMount ? moduleProgressAfterRun(path.data, lesson.id) : null;
  return (
    <div aria-live="polite">
      {progress && !progress.completed && canSubmit && <p className="text-xs text-ink-muted">A run does not submit your work. Use Submit assignment when you are ready.</p>}
      {progress?.completed && (
        <>
          <p className="break-words text-xs text-ink-muted">{progress.title} completed.</p>
          <div className="mt-3 rounded-lg border border-ok/20 bg-surface/80 p-3 text-xs text-ink">
            {progress.nextTitle
              ? <><p className="font-semibold text-ink">Next module unlocked:</p><p className="mt-0.5 break-words font-medium text-accent-ink">{progress.nextTitle}</p></>
              : <p className="font-semibold text-ink">You have completed the practice for this module.</p>}
          </div>
        </>
      )}
    </div>
  );
}

function ProgramPreview({ state, steps, index, playing, speed, onToggle, onReset, onSpeed, target, targetZone }: { state: SimState; steps: CanonicalNestStep[]; index: number; playing: boolean; speed: number; onToggle: () => void; onReset: () => void; onSpeed: (speed: number) => void; target: LearningTarget | null; targetZone?: { x: number; y: number; w: number; h: number } | null }) {
  const step = steps[Math.min(index, Math.max(steps.length - 1, 0))];
  const label = step ? previewLabel(step) : 'Build a valid program to preview it.';
  return <section data-tour="preview" className="overflow-hidden rounded-xl border border-line bg-surface"><div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3"><div><h3 className="text-sm font-semibold text-ink">Program preview</h3><p className="mt-1 text-xs text-ink-muted">SO-101 3D · Interactive stage · visual behavior may differ from hardware.</p></div><span className="text-xs tabular-nums text-ink-muted">{steps.length ? `Step ${Math.min(index + 1, steps.length)}/${steps.length}` : 'Ready'}</span></div><div className="relative h-[320px] overflow-hidden border-b border-line bg-[radial-gradient(circle_at_50%_42%,#ffffff_0%,#f3f1ea_64%,#e9e6dc_100%)] xl:h-[340px]"><p className="absolute left-4 top-3 text-xs text-ink-muted">{target ? `${target.label} · learning_preview_v1` : 'Live local preview'}</p><StudioViewerBoundary key="practice-program-preview"><So101Viewer3D state={state} learningTarget={target?.position ?? null} targetZone={targetZone} /></StudioViewerBoundary></div><div className="p-4"><p className="min-h-5 text-sm font-medium text-ink">{index >= steps.length && steps.length ? 'Preview completed' : label}</p><div className="mt-3 flex flex-wrap items-center justify-between gap-3"><div className="flex gap-1 rounded-md bg-sunken p-0.5">{[1, 2, 4].map((option) => <button key={option} type="button" onClick={() => onSpeed(option)} className={speed === option ? 'h-7 rounded bg-surface px-2 text-xs font-medium text-ink shadow-hairline' : 'h-7 rounded px-2 text-xs text-ink-muted hover:text-ink'}>{option}×</button>)}</div><div className="flex gap-2"><Button size="sm" variant="secondary" onClick={onReset} icon={<RotateCcwIcon className="h-3.5 w-3.5" />}>Reset</Button><Button size="sm" variant="primary" disabled={!steps.length} onClick={onToggle} icon={playing ? <PauseIcon className="h-3.5 w-3.5" /> : <PlayIcon className="h-3.5 w-3.5 fill-current" />}>{playing ? 'Pause' : index >= steps.length ? 'Preview again' : 'Preview'}</Button></div></div></div></section>;
}

function ReachTargetPanel({ target, steps, evaluation }: { target: LearningTarget | null; steps: CanonicalNestStep[]; evaluation: ApiSymbolicEvaluation | null }) {
  const answer = [...steps].reverse().find((step): step is Extract<CanonicalNestStep, { type: 'preview.move_xyz' }> => step.type === 'preview.move_xyz');
  const p = answer?.position; const t = target?.position;
  const delta = p && t ? { x: p.x - t.x, y: p.y - t.y, z: p.z - t.z } : null;
  return <section className="rounded-xl border border-line bg-surface p-5"><p className="text-xs font-medium uppercase tracking-wide text-accent-ink">Compare · Reflect</p><h2 className="mt-2 text-base font-semibold text-ink">{target?.label ?? 'Target A'}</h2><p className="mt-1 text-xs text-ink-muted">Learning Preview Coordinate Frame · <code>learning_preview_v1</code></p><dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs"><Coord label="Target" value={t} /><Coord label="Your answer" value={p} /><Coord label="Delta" value={delta} /></dl><p className="mt-4 rounded-md bg-sunken px-3 py-2 text-xs text-ink-muted">{evaluation ? (evaluation.verdict === 'passed' ? 'Your declared preview position matches Target A.' : 'Adjust X, Y and Z, then retry.') : 'Predict first, then validate and compare your result.'}</p><p className="mt-3 text-xs font-medium text-accent-ink">Visual learning preview — not physical robot reachability.</p></section>;
}
function Coord({ label, value }: { label: string; value?: { x: number; y: number; z: number } | null }) { return <div className="rounded-md bg-canvas p-2"><dt className="text-ink-subtle">{label}</dt><dd className="mt-1 font-mono text-[11px] text-ink">{value ? `${value.x}, ${value.y}, ${value.z}` : '—'}</dd></div>; }

function LessonGuide({ onStartTour, onOpenGuide }: { onStartTour: () => void; onOpenGuide: () => void }) {
  return <section className="overflow-hidden rounded-xl border border-line-strong bg-[linear-gradient(135deg,rgb(var(--accent-soft))_0%,rgb(var(--canvas))_64%,rgb(var(--surface))_100%)] p-5 shadow-[0_10px_24px_rgb(var(--accent)/0.08)]"><div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-highlight text-ink"><SparklesIcon className="h-4 w-4" /></span><div><p className="text-sm font-semibold text-ink">New here? Let VISTA show you.</p><p className="mt-1 text-[13px] leading-relaxed text-ink-muted">A short walkthrough highlights exactly where to build, preview, and check your mission.</p></div></div><div className="mt-4 grid grid-cols-2 gap-2"><Button size="sm" variant="primary" className="w-full" onClick={onStartTour} icon={<CircleHelpIcon className="h-3.5 w-3.5" />}>Start tour</Button><Button size="sm" variant="secondary" className="w-full" onClick={onOpenGuide} icon={<BookOpenIcon className="h-3.5 w-3.5" />}>Quick guide</Button></div></section>;
}

function QuickGuide({ open, onClose, onStartTour }: { open: boolean; onClose: () => void; onStartTour: () => void }) {
  return <Dialog open={open} onClose={onClose} size="sm" title="Your first robot program"><div className="space-y-5"><div className="rounded-xl border border-line bg-canvas p-4"><div className="flex items-center gap-2 text-xs font-medium text-accent-ink"><span className="h-2 w-2 animate-pulse rounded-full bg-accent" />Animated walkthrough · about 45 seconds</div><div className="mt-4 flex items-center gap-1.5"><span className="rounded bg-[#8155a3] px-2 py-1 text-xs font-semibold text-white">use left arm</span><span className="text-ink-subtle">→</span><span className="rounded bg-[#bd7908] px-2 py-1 text-xs font-semibold text-white">open</span><span className="text-ink-subtle">→</span><span className="rounded bg-[#687583] px-2 py-1 text-xs font-semibold text-white">wait 1s</span><span className="text-ink-subtle">→</span><span className="rounded bg-[#bd7908] px-2 py-1 text-xs font-semibold text-white">close</span></div></div><ol className="space-y-3 text-sm text-ink"><li className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-white">1</span><span><strong>Choose an arm.</strong><br /><span className="text-ink-muted">Drag “use left arm” below the start block.</span></span></li><li className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-white">2</span><span><strong>Build the sequence.</strong><br /><span className="text-ink-muted">Open, wait one second, then close the gripper.</span></span></li><li className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-white">3</span><span><strong>Preview before submitting.</strong><br /><span className="text-ink-muted">Watch the 3D robot, then validate and evaluate.</span></span></li></ol><Button variant="primary" className="w-full" onClick={onStartTour} icon={<CircleHelpIcon className="h-4 w-4" />}>Show me where</Button></div></Dialog>;
}

const tourSteps = [
  { selector: '', title: 'Welcome to your robot workspace', body: 'We will show you the three places you need for this lesson.' },
  { selector: '[data-tour="workspace"]', title: 'Build with blocks', body: 'Choose a category on the left, then drag blocks into the dotted workspace.' },
  { selector: '[data-tour="preview"]', title: 'Watch it first', body: 'Preview makes the 3D robot follow your block sequence before you submit.' },
  { selector: '[data-tour="actions"]', title: 'Check your work', body: 'Validate catches Blockly mistakes. Run & evaluate checks whether your robot solved the mission as often as you like; Submit assignment is the separate, final step.' },
];

function PracticeWalkthrough({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => { if (!open) { setStep(0); setRect(null); return; } const update = () => { const selector = tourSteps[step].selector; setRect(selector ? document.querySelector(selector)?.getBoundingClientRect() ?? null : null); }; update(); window.addEventListener('resize', update); window.addEventListener('scroll', update, true); return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); }; }, [open, step]);
  if (!open) return null;
  const current = tourSteps[step]; const last = step === tourSteps.length - 1;
  const left = rect ? Math.max(16, Math.min(rect.left, window.innerWidth - 340)) : Math.max(16, window.innerWidth / 2 - 160);
  const top = rect ? Math.min(rect.bottom + 16, window.innerHeight - 205) : Math.max(80, window.innerHeight / 2 - 95);
  return <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label="VISTA guided tour"><div className="absolute inset-0 bg-ink/20" />{rect && <div className="pointer-events-none fixed rounded-xl border-2 border-white/90 transition-all duration-500 ease-out" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12, boxShadow: '0 0 0 9999px rgb(var(--ink) / 0.62)' }} />}{!rect && <div className="absolute inset-0 bg-ink/50" />}<div className="on-dark fixed w-[min(320px,calc(100vw-32px))] rounded-2xl border border-white/15 bg-ink p-5 text-white shadow-2xl transition-all duration-500" style={{ left, top }}><div className="flex items-center justify-between"><span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ocean">Step {step + 1} of {tourSteps.length}</span><button type="button" className="text-xs text-white/65 hover:text-white" onClick={onClose}>Skip tour</button></div><h2 className="mt-3 text-lg font-semibold tracking-tight">{current.title}</h2><p className="mt-2 text-sm leading-relaxed text-white/75">{current.body}</p><div className="mt-5 flex items-center justify-between"><button type="button" disabled={step === 0} onClick={() => setStep((value) => value - 1)} className="inline-flex items-center gap-1 text-xs font-medium text-white/70 disabled:opacity-30"><ChevronLeftIcon className="h-4 w-4" />Back</button><button type="button" onClick={() => last ? onClose() : setStep((value) => value + 1)} className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-ink active:scale-[0.98]">{last ? 'Start building' : 'Next'}{!last && <ChevronRightIcon className="h-4 w-4" />}</button></div></div></div>;
}

function PhysicalExecutionPanel({ status, execution, canRun, previewOnly, onRequestRun, onStop, error }: { status: PhysicalRobotStatus | null; execution: PhysicalExecution | null; canRun: boolean; previewOnly?: boolean; onRequestRun: () => void; onStop: () => void; error: string | null }) {
  const running = execution?.state === 'queued' || execution?.state === 'running';
  const ready = status?.state === 'ready';
  if (previewOnly) return <section className="rounded-xl border border-line bg-surface p-5"><p className="text-xs font-medium uppercase tracking-wide text-accent-ink">Physical robot</p><h2 className="mt-2 text-base font-semibold text-ink">Locked</h2><p className="mt-2 text-[13px] leading-relaxed text-ink-muted">Locked — coordinate lesson is preview-only.</p></section>;
  return <section className="rounded-xl border border-line bg-surface p-5"><p className="text-xs font-medium uppercase tracking-wide text-accent-ink">Physical robot</p><div className="mt-2 flex items-center justify-between gap-2"><h2 className="text-base font-semibold text-ink">{status?.robotName ?? 'Checking robot…'}</h2><span className={ready ? 'inline-flex items-center gap-1 text-xs font-medium text-ok' : 'inline-flex items-center gap-1 text-xs font-medium text-ink-subtle'}><span className={ready ? 'h-1.5 w-1.5 rounded-full bg-ok' : 'h-1.5 w-1.5 rounded-full bg-ink-subtle'} />{ready ? 'READY' : status?.state === 'running' ? 'RUNNING' : 'OFFLINE'}</span></div><p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{status?.message ?? 'Checking the VISTA execution service…'}</p>{error && <p role="alert" className="mt-3 rounded bg-danger-soft px-2.5 py-2 text-xs text-danger">{error}</p>}<div className="mt-4">{running ? <Button variant="danger" className="w-full" onClick={onStop}>Stop robot</Button> : <Button variant="primary" className="w-full" disabled={!ready || !canRun} onClick={onRequestRun}>Run on robot</Button>}</div></section>;
}

function previewLabel(step: CanonicalNestStep): string {
  if (step.type === 'arm.select') return `Select ${step.arm} arm`;
  if (step.type === 'home') return `Move ${step.arm} arm home`;
  if (step.type === 'wait') return `Wait ${step.durationMs} ms`;
  if (step.type === 'preview.move_xyz') return `Preview position: ${step.position.x}, ${step.position.y}, ${step.position.z}`;
  return step.type === 'gripper.open' ? 'Open gripper' : 'Close gripper';
}

function ruleLabel(type: string): string {
  return ({
    arm_selected: 'Left arm selected',
    action_present: 'Open gripper action found',
    ordered_actions: 'Required action sequence',
    symbolic_duration: 'Wait duration is at least 1 second',
    final_gripper_state: 'Final gripper state',
    preview_target_match: 'Target position match',
    object_grasped: 'Object grasped',
    object_lifted: 'Object lifted',
    object_released: 'Object released',
    object_in_target_zone: 'Object in target zone',
  } as Record<string, string>)[type] ?? type;
}


/** Stage A/B placeholder: real assignment content as soon as it is known, plus honest, step-based progress (no fake percentages). */
/** A quiz attempt is answered here too, but it has no workspace or program: its loading state must not look like the Blockly editor. */
function QuizSkeleton({ title }: { title?: string }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10 md:px-8" role="status" aria-live="polite" aria-busy="true" data-testid="quiz-skeleton">
      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">Knowledge check</p>
      {title && <h1 className="mt-2 text-2xl font-bold text-ink">{title}</h1>}
      <p className="mt-3 text-sm text-ink-muted">Opening your quiz…</p>
      <div className="mt-5 h-64 animate-pulse rounded-xl border border-line bg-sunken/60 motion-reduce:animate-none" aria-hidden />
    </div>
  );
}

function PracticeSkeleton({ early, stage }: { early: { title: string; instructions: string | null } | null; stage: 'attempt' | 'program' }) {
  const steps = [['Opening your attempt', true], ['Loading assignment details', stage === 'program'], ['Restoring your saved program', false]] as const;
  return (
    <div className="mx-auto w-full max-w-[1680px] px-4 py-6 md:px-8 md:py-9" role="status" aria-live="polite" aria-busy="true" data-testid="practice-skeleton">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,480px)]">
        <main className="min-w-0 rounded-xl border border-line bg-surface p-4 md:p-5">
          <p className="text-sm text-ink-muted">Practice workspace · Task</p>
          {early ? <><h2 className="mt-2 text-2xl font-semibold text-ink">{early.title}</h2>{early.instructions && <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-ink-muted">{early.instructions}</p>}</> : <div className="mt-3 space-y-2" aria-hidden><div className="h-7 w-2/3 animate-pulse rounded bg-sunken" /><div className="h-4 w-1/2 animate-pulse rounded bg-sunken" /></div>}
          <ul className="mt-4 space-y-1 text-sm text-ink-muted">{steps.map(([label, done]) => <li key={label} className="flex items-center gap-2"><span className={`inline-block h-2 w-2 rounded-full ${done ? 'bg-ok' : 'animate-pulse bg-line-strong'}`} aria-hidden />{label}{done ? ' — done' : '…'}</li>)}</ul>
          <div className="mt-4 h-[420px] animate-pulse rounded-lg border border-line bg-sunken/60" aria-label="Blockly editor is loading" />
        </main>
        <aside className="hidden space-y-4 xl:block"><div className="h-72 animate-pulse rounded-xl border border-line bg-sunken/60" aria-label="3D preview is loading" /></aside>
      </div>
    </div>
  );
}
