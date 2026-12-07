import { STUDENT_PHYSICAL_RUN_UI } from '../lib/studentPhysical';
import { StudentPhysicalNotice } from '../components/robot/StudentPhysicalNotice';
import { isBlocklyAssignment, isPythonAssignment, practicalLabPath } from '../lib/pythonLabModel';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  InfoIcon,
  LockIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TargetIcon,
} from 'lucide-react';
import { CourseLearningShell } from '../components/learning/CourseLearningShell';
import {
  buildLessonActivities,
  hasBuiltInContent,
  activityTypeLabels,
} from '../components/learning/lessonActivities';
import { countLabel } from '../lib/terms';
import { catalogApi, learnerApi, learningMediaApi, progressionApi, type LessonDetailResponse } from '../lib/api';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { useOptionalRole } from '../contexts/RoleContext';
import { LearningBreadcrumb } from '../components/learning/LearningBreadcrumb';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { Badge } from '../components/ui/Badge';
import { ActivityContentPreview } from '../components/authoring/ActivityEditorPanel';
import { createRobotExecutionClient, preRunRuntimeKind, runtimeProvenanceLabel, type PhysicalExecution } from '../lib/robotExecution';
import { DigitalTwinPanel } from '../components/digital-twin/DigitalTwinPanel';
import { useAttemptViewerScope } from '../components/digital-twin/useAttemptViewerScope';
import { useActivityProgress } from '../components/learning/useActivityProgress';
import { DesktopLabLauncher } from '../components/learning/DesktopLabLauncher';
import { requiresDesktopLab } from '../lib/desktopLabLink';

function RobotReadinessPanel({
  lesson,
  courseId,
}: {
  lesson: LessonDetailResponse;
  courseId: string;
}) {
  const { session } = useSupabaseSession();
  const attemptId = lesson.qualification?.attemptId ?? lesson.activeAttempt?.id ?? '';
  const client = useMemo(createRobotExecutionClient, []);

  const { data: status, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ['physical-readiness', attemptId, session?.access_token],
    queryFn: () => client.getRobotStatus(session?.access_token ?? '', attemptId),
    enabled: Boolean(session?.access_token && attemptId),
  });

  const readiness = status?.readiness;
  const gates = [
    {
      id: 'allocation',
      title: 'Classroom Robot Allocation',
      description: status?.robotName
        ? `${status.robotName} (${status.robotModel ?? 'SO-101'}${status.robotSerial ? ` · ${status.robotSerial}` : ''})`
        : 'Classroom robot assigned',
      passed: Boolean(readiness?.allocated),
    },
    {
      id: 'entitlement',
      title: 'Organization Robot Entitlement',
      description: 'Active subscription/entitlement for robot hardware',
      passed: Boolean(readiness?.entitled),
    },
    {
      id: 'runtime',
      title: 'Robot Execution Runtime',
      description: 'Private orchestrator service online',
      passed: Boolean(readiness?.runtimeOnline),
    },
    {
      id: 'checkik',
      title: 'Low-Level Safety Controller (CHECKIK)',
      description: 'Hardware edge safety interface connected',
      passed: Boolean(readiness?.checkikReachable),
    },
    {
      id: 'motion',
      title: 'Motion Safety Authorization',
      description: 'Hardware safety profile permits blockly motion',
      passed: Boolean(readiness?.motionEnabled),
    },
    {
      id: 'estop',
      title: 'Emergency Stop Status',
      description: 'Local E-stop hardware switch disengaged',
      passed: Boolean(readiness && !readiness.latchedMotionLock),
    },
    {
      id: 'qualification',
      title: 'Pick & Place Simulation Qualification',
      description: lesson.qualification
        ? `Qualified Version ${lesson.qualification.versionNumber} verified`
        : 'Authoritative symbolic PASS required',
      passed: Boolean(readiness?.symbolicPassed ?? lesson.qualification),
    },
  ];

  const allPassed = Boolean(status?.eligible && gates.every((g) => g.passed));
  const preRunKind = preRunRuntimeKind(status?.readiness?.runtimeMode);
  const localSimulation = preRunKind === 'mock' || preRunKind === 'mujoco';
  const simulationName = preRunKind === 'mujoco' ? 'MuJoCo simulation' : 'fake follower';

  if (!lesson.qualification) {
    return (
      <section className="rounded-xl border border-line bg-surface p-7 space-y-4">
        <div className="flex items-center gap-2">
          <LockIcon className="h-5 w-5 text-warn" />
          <h2 className="text-xl font-bold text-ink">{localSimulation ? 'Local Simulation Readiness Check' : 'Robot Readiness / Safety Check'}</h2>
        </div>
        <div className="rounded-lg border border-line bg-sunken p-4 text-xs text-ink-muted">
          Simulation qualification is required before physical lab preflight. Return to Pick & Place to qualify your program.
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-line bg-surface p-7 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="flex items-center gap-2">
          <ShieldCheckIcon className="h-5 w-5 text-accent-ink" />
          <h2 className="text-xl font-bold text-ink">{localSimulation ? 'Local Simulation Readiness Check' : 'Robot Readiness / Safety Check'}</h2>
        </div>
        <Badge tone={allPassed ? 'ok' : 'warn'}>
          {localSimulation ? allPassed ? 'Simulation Ready' : 'Simulation Unavailable' : allPassed ? 'Preflight Verified' : 'Physical Lab (Gated)'}
        </Badge>
      </div>

      <div className="rounded-lg border border-accent/20 bg-accent-soft/40 p-4 space-y-2 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheckIcon className="h-4 w-4 text-accent-ink" />
          <span className="font-semibold text-accent-ink uppercase tracking-wider">Preflight Safety Check</span>
        </div>
        <p className="text-ink/90 leading-relaxed">
          Qualified Target: <strong className="text-ink">Pick &amp; Place — Version {lesson.qualification.versionNumber}</strong> ({lesson.qualification.programVersionId})
        </p>
        <p className="text-ink-muted leading-relaxed">
          {localSimulation
            ? `The configured ${simulationName} is an isolated simulation${preRunKind === 'mujoco' ? ' (MuJoCo; the server verifies the execution after the run)' : ''}. No physical robot will be connected or moved.`
            : allPassed
            ? 'Hardware safety controller and runtime are ready for student authorization.'
            : 'Hardware execution is gated until preflight hardware authorization is enabled (P0.9). No fake robot execution or synthetic readiness will be performed.'}
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink uppercase tracking-wider">Authoritative Server Gates</h3>
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isLoading || isRefetching}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-sunken disabled:opacity-40"
          >
            <RotateCcwIcon className={`h-3 w-3 ${isRefetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-sunken" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {gates.map((gate) => (
              <div
                key={gate.id}
                className={`flex items-start justify-between gap-3 rounded-lg border p-3 text-xs ${
                  gate.passed ? 'border-ok/30 bg-ok-soft/20' : 'border-danger/30 bg-danger-soft/20'
                }`}
              >
                <div className="flex items-start gap-2">
                  {gate.passed ? (
                    <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
                  ) : (
                    <ShieldAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                  )}
                  <div>
                    <span className="font-semibold text-ink block">{gate.title}</span>
                    <span className="text-[11px] text-ink-muted">{gate.description}</span>
                  </div>
                </div>
                <Badge tone={gate.passed ? 'ok' : 'danger'}>
                  {gate.passed ? 'OK' : 'OFFLINE'}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>

      {allPassed ? (
        <div className="rounded-xl border border-ok/30 bg-ok-soft/50 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2Icon className="h-5 w-5 text-ok" />
            <h3 className="text-sm font-bold text-ink">All Preflight Gates Satisfied</h3>
          </div>
          <p className="text-xs text-ink/90 leading-relaxed">
            The robot runtime and hardware safety controller are ready. Proceed to the Physical Experiment to complete the safety confirmation.
          </p>
          <div className="pt-1">
            <Link
              to={`/courses/${courseId}/lessons/${lesson.id}/activities/${lesson.id}-physical`}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover"
            >
              Proceed to Physical Experiment <ArrowRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-line bg-sunken p-4 text-xs space-y-1">
          <span className="font-semibold text-ink block">Server Status Details</span>
          <p className="text-ink-muted">
            {status?.message ?? 'Robot runtime status is currently unavailable.'}
          </p>
        </div>
      )}
    </section>
  );
}

function PhysicalExperimentPanel({
  lesson,
  courseId,
}: {
  lesson: LessonDetailResponse;
  courseId: string;
}) {
  const { session } = useSupabaseSession();
  const attemptId = lesson.qualification?.attemptId ?? lesson.activeAttempt?.id ?? '';
  const client = useMemo(createRobotExecutionClient, []);
  const queryClient = useQueryClient();
  const { data: runtimeStatus } = useQuery({
    queryKey: ['physical-readiness', attemptId, session?.access_token],
    queryFn: () => client.getRobotStatus(session?.access_token ?? '', attemptId),
    enabled: Boolean(session?.access_token && attemptId),
  });
  const preRunKind = preRunRuntimeKind(runtimeStatus?.readiness?.runtimeMode);
  const localSimulation = preRunKind === 'mock' || preRunKind === 'mujoco';
  const simulationName = preRunKind === 'mujoco' ? 'MuJoCo simulation' : 'fake follower';

  const [perimeterClear, setPerimeterClear] = useState(false);
  const [armHomed, setArmHomed] = useState(false);
  const [motionConfirmed, setMotionConfirmed] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [execution, setExecution] = useState<PhysicalExecution | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allConfirmed = perimeterClear && armHomed && motionConfirmed;

  useEffect(() => {
    if (!session?.access_token || !attemptId) return;
    let active = true;
    client.restoreExecution({ accessToken: session.access_token, attemptId })
      .then((existing) => {
        if (active && existing) {
          setExecution(existing);
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [client, session?.access_token, attemptId]);

  useEffect(() => {
    if (!session?.access_token || !execution?.id) return;
    const isTerminal = ['succeeded', 'failed', 'stopped', 'cancelled'].includes(execution.state);
    if (isTerminal) return;

    const timer = window.setInterval(async () => {
      try {
        const snap = await client.getExecution({
          accessToken: session.access_token,
          executionId: execution.id,
        });
        setExecution(snap);
        if (snap.state === 'succeeded') {
          void queryClient.invalidateQueries();
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to query execution status.');
      }
    }, 800);

    return () => window.clearInterval(timer);
  }, [client, execution?.id, execution?.state, session?.access_token, queryClient]);

  const handleStart = async () => {
    if (!session?.access_token || !attemptId || !allConfirmed) return;
    setExecuting(true);
    setError(null);
    try {
      const run = await client.executeProgram({
        accessToken: session.access_token,
        attemptId,
        safetyConfirmed: true,
      });
      setExecution(run);
      if (run.state === 'succeeded') {
        void queryClient.invalidateQueries();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Execution failed to start.');
    } finally {
      setExecuting(false);
    }
  };

  const handleStop = async () => {
    if (!session?.access_token || !execution?.id) return;
    try {
      const stopped = await client.stopExecution({
        accessToken: session.access_token,
        executionId: execution.id,
      });
      setExecution(stopped);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to stop execution.');
    }
  };

  const isRunning = execution && ['pending', 'queued', 'running'].includes(execution.state);
  const twinScope = useAttemptViewerScope(session?.access_token, attemptId, execution?.robot?.id, Boolean(execution?.id && execution.robot?.id && !execution.runtime?.physical));

  return (
    <section className="space-y-6">
      {lesson.qualification && (
        <div className="rounded-xl border border-line bg-surface p-5 space-y-2">
          <div className="flex items-center gap-2">
            <TargetIcon className="h-5 w-5 text-accent-ink" />
            <h3 className="text-sm font-bold text-ink">Authoritative Target Program</h3>
          </div>
          <p className="text-sm text-ink-muted">
            Executing qualified program: <strong className="text-ink">Pick &amp; Place — Version {lesson.qualification.versionNumber}</strong>
          </p>
          <p className="font-mono text-xs text-ink-subtle break-all">
            ProgramVersion ID: {lesson.qualification.programVersionId}
          </p>
        </div>
      )}

      {(!execution || execution.state === 'failed' || execution.state === 'stopped') && (
        <div className="rounded-xl border border-line bg-surface p-6 space-y-5">
          <div className="flex items-center gap-2 border-b border-line pb-3">
            <ShieldAlertIcon className="h-5 w-5 text-accent-ink" />
            <h3 className="text-base font-bold text-ink">{localSimulation ? 'Explicit Simulation Confirmation Checklist' : 'Explicit Safety Confirmation Checklist'}</h3>
          </div>
          <p className="text-sm text-ink-muted leading-relaxed">
            {localSimulation
              ? `Starting the local ${simulationName} requires explicit learner action. Opening or refreshing this page will not start a run. Confirm all 3 simulation prerequisites below.`
              : 'Physical motion requires explicit learner action. Opening this page or refreshing will never start motion. Confirm all 3 safety prerequisites below to enable execution.'}
          </p>

          <fieldset className="space-y-3">
            <label className="flex items-start gap-3 rounded-lg border border-line p-3.5 hover:bg-sunken cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={perimeterClear}
                onChange={(e) => setPerimeterClear(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-line text-accent"
              />
              <span className="text-sm text-ink">{localSimulation ? `This run is configured for the local ${simulationName} only.` : 'Workspace perimeter is clear of obstacles, tools, and personnel.'}</span>
            </label>
            <label className="flex items-start gap-3 rounded-lg border border-line p-3.5 hover:bg-sunken cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={armHomed}
                onChange={(e) => setArmHomed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-line text-accent"
              />
              <span className="text-sm text-ink">{localSimulation ? 'No physical robot or hardware driver is connected to this runtime.' : 'SO-101 physical robot arm is powered and in safe homed starting envelope.'}</span>
            </label>
            <label className="flex items-start gap-3 rounded-lg border border-line p-3.5 hover:bg-sunken cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={motionConfirmed}
                onChange={(e) => setMotionConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-line text-accent"
              />
              <span className="text-sm text-ink">{localSimulation ? 'I explicitly authorize this local simulation run.' : 'I explicitly confirm and authorize physical motion execution on the robot.'}</span>
            </label>
          </fieldset>

          {error && (
            <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft/40 p-4 text-xs font-medium text-danger">
              {error}
            </div>
          )}

          <div className="pt-2">
            <button
              id="confirm-and-execute-btn"
              type="button"
              disabled={!allConfirmed || executing}
              onClick={() => void handleStart()}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              {executing ? 'Starting run…' : localSimulation ? 'Confirm & Run Local Simulation' : 'Confirm & Execute on Robot'} <ArrowRightIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {execution && (
        <div className="rounded-xl border border-line bg-surface p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="flex items-center gap-2">
              <ClockIcon className="h-5 w-5 text-accent-ink" />
              <h3 className="text-base font-bold text-ink">{execution.runtime?.mode === 'fake_follower' ? 'Fake Follower Simulation Status' : 'Physical Robot Run Status'}</h3>
            </div>
            <Badge tone={execution.state === 'succeeded' ? 'ok' : isRunning ? 'accent' : 'danger'}>
              {execution.state.toUpperCase()}
            </Badge>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-ink">{execution.label}</p>
            {execution.message && (
              <p className="text-xs text-ink-muted">{execution.message}</p>
            )}
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs pt-2">
              <div className="rounded-lg bg-sunken p-2.5">
                <dt className="text-ink-muted">Run ID</dt>
                <dd className="font-mono text-ink mt-0.5 break-all">{execution.id}</dd>
              </div>
              <div className="rounded-lg bg-sunken p-2.5">
                <dt className="text-ink-muted">Robot Target</dt>
                <dd className="font-mono text-ink mt-0.5">{execution.robot?.name ?? 'SO-101'} ({execution.robot?.serial ?? 'Demo'})</dd>
              </div>
            </dl>
          </div>

          {execution.robot?.id && !execution.runtime?.physical && (
            <div className="pt-2">
              {twinScope.scope ? (
                <DigitalTwinPanel
                  viewerScopeToken={twinScope.scope.token}
                  scopeExpiresAt={twinScope.scope.expiresAt}
                  expectedRobotId={execution.robot.id}
                  mode="simulation" />
              ) : (
                <p role="status" className="rounded-lg bg-sunken p-3 text-xs text-ink-muted">
                  {twinScope.status === 'unavailable' ? 'Digital Twin telemetry is not available for this run.' : 'Requesting this run\u2019s Digital Twin telemetry…'}
                </p>
              )}
            </div>
          )}

          {isRunning && (
            <div className="pt-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <div className="h-2 w-2 rounded-full bg-accent animate-ping" />
                {execution.runtime?.mode === 'fake_follower' ? 'Fake follower simulation executing…' : 'Robot executing physical trajectory…'}
              </div>
              <button
                type="button"
                onClick={() => void handleStop()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-danger/40 bg-danger-soft/50 px-4 py-2 text-xs font-semibold text-danger hover:bg-danger-soft"
              >
                Emergency Stop
              </button>
            </div>
          )}

          {execution.state === 'succeeded' && (
            <div className="rounded-xl border border-ok/30 bg-ok-soft/50 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <CheckCircle2Icon className="h-5 w-5 text-ok" />
                <h4 className="text-sm font-bold text-ink">{`${execution.runtime?.provenance === 'PHYSICAL_ROBOT' ? 'Physical' : execution.runtime?.provenance === 'MOCK_RUNTIME' || execution.runtime?.provenance === 'SIMULATION' ? 'Simulation' : 'Unverified'} Run Succeeded${execution.evidence === 'available' ? ' & Evidence Persisted' : ''}`}</h4>
              </div>
              <p className="text-xs text-ink/90 leading-relaxed">
                {execution.runtime?.provenance === 'PHYSICAL_ROBOT'
                  ? 'The SO-101 robot completed the physical trajectory. ' + (execution.evidence === 'available' ? 'Durable evidence has been recorded in Education API.' : 'Evidence is not available yet.')
                  : `The ${runtimeProvenanceLabel(execution.runtime)} completed this run. It does not represent verified physical robot execution. ${execution.evidence === 'available' ? 'Durable evidence has been recorded in Education API.' : 'Evidence is not available yet.'}`}
              </p>
              <div className="pt-1">
                <Link
                  to={`/courses/${courseId}/lessons/${lesson.id}/activities/${lesson.id}-evidence`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  View Execution Evidence <ArrowRightIcon className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          )}

          {(execution.state === 'failed' || execution.state === 'stopped') && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setExecution(null);
                  setMotionConfirmed(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-xs font-semibold text-ink hover:bg-sunken"
              >
                <RotateCcwIcon className="h-3.5 w-3.5" />
                Reset &amp; Retry Checklist
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function PhysicalEvidencePanel({
  lesson,
  courseId,
}: {
  lesson: LessonDetailResponse;
  courseId: string;
}) {
  const isCompleted = lesson.status === 'completed' || lesson.progressPercent === 100;

  return (
    <section className="space-y-6">
      <div className="rounded-2xl border border-line bg-surface p-7 shadow-hairline space-y-6">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="flex items-center gap-2.5">
            {isCompleted ? (
              <CheckCircle2Icon className="h-6 w-6 text-ok" />
            ) : (
              <ClockIcon className="h-6 w-6 text-ink-subtle" />
            )}
            <h2 className="text-2xl font-bold text-ink">
              {isCompleted ? 'Authoritative Physical Evidence Verified' : 'Physical Evidence Pending Execution'}
            </h2>
          </div>
          <Badge tone={isCompleted ? 'ok' : 'neutral'}>
            {isCompleted ? 'Module completed (100%)' : 'In Progress'}
          </Badge>
        </div>

        {isCompleted ? (
          <>
            <p className="text-sm leading-relaxed text-ink/90">
              The SO-101 physical robot completed execution of your qualified ProgramVersion. Persisted evidence proves authoritative execution and progression.
            </p>

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-lg border border-line bg-surface/80 p-3">
                <dt className="font-semibold text-ink-muted uppercase tracking-wider">Execution Mode</dt>
                <dd className="mt-1 font-mono font-medium text-ink">real_robot (Physical Hardware)</dd>
              </div>
              <div className="rounded-lg border border-line bg-surface/80 p-3">
                <dt className="font-semibold text-ink-muted uppercase tracking-wider">Target Hardware</dt>
                <dd className="mt-1 font-mono font-medium text-ink">SO-101 Manipulator (Calibrated)</dd>
              </div>
              <div className="rounded-lg border border-line bg-surface/80 p-3">
                <dt className="font-semibold text-ink-muted uppercase tracking-wider">Qualified Program Version</dt>
                <dd className="mt-1 font-mono font-medium text-ink break-all">
                  {lesson.qualification?.programVersionId ?? 'Verified'}
                </dd>
              </div>
              <div className="rounded-lg border border-line bg-surface/80 p-3">
                <dt className="font-semibold text-ink-muted uppercase tracking-wider">Course 1 Completion</dt>
                <dd className="mt-1 font-mono font-medium text-ok">100% — All 5 Modules Completed</dd>
              </div>
            </dl>

            <div className="rounded-xl border border-ok/30 bg-ok-soft/50 p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-ok">
                ✓ Verified Physical Experiment Succeeded
              </p>
              <p className="text-xs text-ink/90 leading-relaxed">
                By satisfying all preflight safety gates, confirming physical readiness, and executing the verified program on hardware, you have successfully completed Course 1: Robotics Fundamentals.
              </p>
            </div>

            <div className="pt-2">
              <Link
                to={`/courses/${courseId}`}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover"
              >
                Return to Course Path <ArrowRightIcon className="h-4 w-4" />
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-ink-muted">
              Physical experiment evidence is generated after an authorized robot run completes with <code className="rounded bg-sunken px-1 font-mono text-xs">status = succeeded</code>.
            </p>
            <p className="text-sm leading-relaxed text-ink-muted">
              Evidence review and reflection will be recorded and generated after an authorized physical robot experiment is executed in P0.9.
            </p>
            {lesson.qualification && (
              <p className="text-xs text-ink-muted">
                Preflight Program Version: <strong className="text-ink">Pick &amp; Place — Version {lesson.qualification.versionNumber}</strong> ({lesson.qualification.programVersionId})
              </p>
            )}
            <div className="pt-2">
              <Link
                to={`/courses/${courseId}/lessons/${lesson.id}/activities/${lesson.id}-physical`}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover"
              >
                Go to Physical Experiment <ArrowRightIcon className="h-4 w-4" />
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function PhysicalReflectionPanel({
  lesson,
  courseId,
}: {
  lesson: LessonDetailResponse;
  courseId: string;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-7 shadow-hairline space-y-6">
      <div className="flex items-center gap-2.5 border-b border-line pb-4">
        <TargetIcon className="h-6 w-6 text-accent-ink" />
        <h2 className="text-2xl font-bold text-ink">{lesson.title} — Reflection</h2>
      </div>
      <p className="text-sm text-ink-muted leading-relaxed">
        Consider the real-world engineering realities of transitioning from simulated code to physical manipulation.
      </p>

      <div className="space-y-4 text-sm text-ink/90">
        <div className="rounded-lg border border-line bg-sunken p-4 space-y-1">
          <h3 className="font-semibold text-ink">1. Simulation vs. Real Hardware Dynamics</h3>
          <p className="text-xs text-ink-muted leading-relaxed">
            In simulation, mass is idealized and target positions are reached with mathematical precision. In physical reality, motor backlash, cable elasticity, and inertia cause minor deviations. How did motion pauses dampen arm vibration?
          </p>
        </div>

        <div className="rounded-lg border border-line bg-sunken p-4 space-y-1">
          <h3 className="font-semibold text-ink">2. Defense-in-Depth Hardware Safety</h3>
          <p className="text-xs text-ink-muted leading-relaxed">
            Why does local edge safety (CHECKIK / E-stop) remain authoritative even if a cloud API approves a run? Why must cloud authorization never bypass local emergency stop?
          </p>
        </div>

        <div className="rounded-lg border border-line bg-sunken p-4 space-y-1">
          <h3 className="font-semibold text-ink">3. Provenance &amp; Qualification Integrity</h3>
          <p className="text-xs text-ink-muted leading-relaxed">
            Why is physical robot motion restricted exclusively to exact immutable ProgramVersions that achieved an authoritative symbolic PASS, rather than live mutable draft workspaces?
          </p>
        </div>
      </div>

      <div className="pt-2">
        <Link
          to={`/courses/${courseId}`}
          className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover"
        >
          Finish Module <ArrowRightIcon className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}

function PracticeQuiz({
  lesson,
  courseId,
}: {
  lesson: LessonDetailResponse;
  courseId: string;
}) {
  const { session } = useSupabaseSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [started, setStarted] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{ passed: boolean; score: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const questions =
    lesson.assignment?.constraints?.kind === 'knowledge_check'
      ? lesson.assignment.constraints.questions ?? []
      : [];
  const question = questions[index];

  const submit = async () => {
    if (!session || !lesson.assignment?.classroomAssignmentId) return;
    setSubmitting(true);
    setError(null);
    try {
      let attemptId = lesson.activeAttempt?.id;
      if (!attemptId) {
        attemptId = (
          await learnerApi.createAttempt(
            lesson.assignment.classroomAssignmentId,
            session.access_token,
          )
        ).id;
      }
      const graded = await learnerApi.submitKnowledgeCheck(
        attemptId,
        {
          answers: Object.entries(answers).map(([questionId, optionId]) => ({
            questionId,
            optionId,
          })),
        },
        session.access_token,
      );
      setResult({ passed: graded.passed, score: graded.score });
      if (graded.passed) {
        void queryClient.invalidateQueries({ queryKey: studentLearningKeys.all });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit this knowledge check.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!started) {
    return (
      <main className="mx-auto w-full max-w-4xl px-2 py-8 md:px-8">
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <header className="bg-accent-soft px-7 py-8">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">
              Practice Quiz
            </p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink md:text-4xl">
              {lesson.assignment?.title ?? 'Knowledge Check'}
            </h1>
            <button
              type="button"
              onClick={async () => {
                if (questions.length > 0) { setStarted(true); return; }
                // A Question Bank quiz has no inline questions: it is taken on its classroom delivery page.
                let deliveryId = lesson.assignment?.classroomAssignmentId;
                if (!deliveryId && session) {
                  const mine = await progressionApi.quizzes(session.access_token).catch(() => []);
                  deliveryId = mine.find((q) => q.assignment_id === lesson.assignment?.id)?.classroom_assignment_id ?? undefined;
                }
                if (deliveryId) navigate(`/my-learning/${deliveryId}`);
                else setError('This quiz has not been delivered to your classroom yet.');
              }}
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Start practice quiz <ArrowRightIcon className="h-4 w-4" />
            </button>
            {error && <p role="alert" className="mt-3 text-sm text-danger-ink">{error}</p>}
          </header>
          <div className="grid gap-8 px-7 py-8 md:grid-cols-[1fr_260px]">
            <div>
              <p className="text-base leading-7 text-ink-muted">
                {lesson.assignment?.instructions ?? lesson.content?.summary}
              </p>
            </div>
            <aside className="rounded-xl border border-line bg-surface p-5">
              <h2 className="font-semibold text-ink">What to expect</h2>
              <dl className="mt-4 space-y-3 text-sm text-ink-muted">
                <div>
                  <dt className="font-medium text-ink">Questions</dt>
                  <dd>{questions.length ? countLabel(questions.length, 'question') : 'Shown when you start'}</dd>
                </div>
                <div>
                  <dt className="font-medium text-ink">How it is checked</dt>
                  <dd>Your answers are checked when you submit. Passing completes this activity.</dd>
                </div>
              </dl>
            </aside>
          </div>
        </section>
      </main>
    );
  }

  if (result) {
    return (
      <main className="mx-auto w-full max-w-3xl px-2 py-12 md:px-8">
        <section
          aria-live="polite"
          className={`rounded-2xl border p-8 ${
            result.passed
              ? 'border-ok/30 bg-ok-soft/60'
              : 'border-danger/30 bg-danger-soft/60'
          }`}
        >
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">
            Practice Quiz result
          </p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink">
            {result.passed ? 'Knowledge Check Passed!' : 'Did not meet passing criteria'}
          </h1>
          <p className="mt-3 text-base text-ink-muted">
            Score: {result.score}% — verified by the server.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            {result.passed ? (
              <Link
                to={`/courses/${courseId}`}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Continue learning <ArrowRightIcon className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setAnswers({});
                    setIndex(0);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <RotateCcwIcon className="h-4 w-4" /> Try again
                </button>
                <Link
                  to={`/courses/${courseId}/lessons/${lesson.id}`}
                  className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition-colors duration-150 ease-out hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Review module overview
                </Link>
              </>
            )}
          </div>
        </section>
      </main>
    );
  }

  if (!question) {
    return <main className="p-8 text-ink-muted">Knowledge check content is unavailable.</main>;
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-2 py-8 md:px-8">
      <section className="rounded-2xl border border-line bg-surface p-7 shadow-hairline">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">
          Practice Quiz
        </p>
        <h1 className="mt-2 text-2xl font-bold text-ink md:text-3xl">
          {lesson.assignment?.title}
        </h1>
        <p className="mt-4 text-xs font-medium text-ink-muted">
          Question {index + 1} of {questions.length}
        </p>
        <fieldset className="mt-5">
          <legend className="text-lg font-semibold text-ink leading-snug">
            {question.prompt}
          </legend>
          <div className="mt-5 space-y-3">
            {question.options.map((option) => (
              <label
                key={option}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border p-4 text-sm transition-colors duration-150 ease-out ${
                  answers[question.id] === option
                    ? 'border-accent bg-accent-soft font-medium text-accent-ink'
                    : 'border-line hover:bg-sunken text-ink'
                }`}
              >
                <input
                  type="radio"
                  name={question.id}
                  checked={answers[question.id] === option}
                  onChange={() =>
                    setAnswers((value) => ({ ...value, [question.id]: option }))
                  }
                  className="h-4 w-4 text-accent"
                />
                <span className="capitalize">{option.replace(/_/g, ' ')}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="mt-4 text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <div className="mt-8 flex items-center justify-between border-t border-line pt-4">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setIndex((value) => value - 1)}
            className="rounded-lg border border-line px-4 py-2 text-sm font-semibold transition-colors duration-150 ease-out hover:bg-sunken disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Previous
          </button>
          {index === questions.length - 1 ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit()}
              className="rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit assignment'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIndex((value) => value + 1)}
              className="rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover"
            >
              Next
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

function StudentActivityContent({ activityId, content, token }: { activityId: string; content: Record<string, unknown>; token: string }) {
  const ids = new Set<string>();
  if (typeof content.videoMediaId === 'string' && content.videoMediaId) ids.add(content.videoMediaId);
  if (Array.isArray(content.mediaIds)) content.mediaIds.forEach((id) => { if (typeof id === 'string') ids.add(id); });
  if (Array.isArray(content.blocks)) content.blocks.forEach((block) => { if (block && typeof block === 'object' && typeof (block as Record<string, unknown>).mediaId === 'string') ids.add((block as Record<string, string>).mediaId); });
  const mediaIds = [...ids];
  const queries = useQueries({ queries: mediaIds.map((mediaId) => ({ queryKey: ['activity-media-url', activityId, mediaId], queryFn: () => learningMediaApi.activityUrl(activityId, mediaId, token), enabled: Boolean(activityId && mediaId && token), staleTime: 30_000 })) });
  const mediaUrls = Object.fromEntries(mediaIds.flatMap((id, index) => queries[index]?.data?.url ? [[id, { url: queries[index].data!.url, filename: queries[index].data!.filename }]] : []));
  const failed = queries.filter((query) => query.isError).length;
  // A missing or unavailable file must never hide the lesson text: show the content with what could be loaded, and say what is missing.
  return <>
    {failed > 0 && <p className="mb-4 rounded-md border border-danger/30 bg-danger-soft p-3 text-sm text-danger" role="alert">{failed === 1 ? '1 attached file is' : `${failed} attached files are`} unavailable right now. The rest of this lesson is shown below; try again later or ask your instructor.</p>}
    <ActivityContentPreview content={content} mediaUrls={mediaUrls} />
  </>;
}

export function ActivityReader() {
  const { courseId = '', lessonId = '', activityId = '' } = useParams();
  const navigate = useNavigate();
  const { session, sessionRevision } = useSupabaseSession();
  const role = useOptionalRole()?.role ?? null;
  const queryClient = useQueryClient();
  const progressQuery = useActivityProgress(courseId);
  const [savingCompletion, setSavingCompletion] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [completionNotice, setCompletionNotice] = useState<string | null>(null);

  const query = useQuery({
    queryKey: studentLearningKeys.lessonDetail(lessonId, session?.user?.id, sessionRevision),
    queryFn: () => catalogApi.lessonDetail(lessonId, session?.access_token ?? ''),
    enabled: Boolean(session?.access_token && lessonId),
  });

  if (query.isError && !query.data) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-16 text-sm text-ink-muted" role="alert">
        Activity could not be loaded.
        <button type="button" className="ml-2 font-semibold text-accent-ink underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => void query.refetch()}>Retry</button>
      </div>
    );
  }

  if (query.isLoading || query.data?.id !== lessonId) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-16" aria-live="polite">
        <p className="sr-only">Loading activity</p>
        <div className="h-8 w-2/3 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
        <div className="mt-6 h-32 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
      </div>
    );
  }

  if (!query.data) {
    return <div className="p-10 text-sm text-ink-muted">Activity unavailable.</div>;
  }

  const lesson = query.data;

  if (lesson.status === 'locked') {
    return (
      <CourseLearningShell courseId={courseId} lessonId={lessonId} lesson={lesson}>
        <div className="rounded-xl border border-line bg-surface p-8">
          <LockIcon className="h-6 w-6 text-warn" />
          <h1 className="mt-3 text-2xl font-bold">Module locked</h1>
          <p className="mt-2 text-ink-muted">
            {lesson.lockReason?.message ?? 'Complete the required modules to unlock this module.'}
          </p>
        </div>
      </CourseLearningShell>
    );
  }

  const activities = buildLessonActivities(lesson);
  // The fixed explanations below belong to the built-in Course 1; an authored activity shows only what its author wrote.
  const builtIn = hasBuiltInContent(lesson);
  if (activities.length === 0) {
    return (
      <CourseLearningShell courseId={courseId} lessonId={lessonId} lesson={lesson}>
        <div className="rounded-xl border border-line bg-surface p-8">
          <h1 className="text-2xl font-bold text-ink">{lesson.title}</h1>
          <p className="mt-2 text-ink-muted">{lesson.sectionSource ? 'No activities have been published in this module yet.' : 'Activities could not be loaded. Reload the page to try again.'}</p>
          <Link to={`/courses/${courseId}`} className="mt-4 inline-block text-sm font-semibold text-accent-ink underline">Back to Course Path</Link>
        </div>
      </CourseLearningShell>
    );
  }
  const index = activities.findIndex((item) => item.id === activityId);
  const studentHome = !role || role === 'student';
  const activity = activities[index] ?? activities[0];
  const completed = progressQuery.data?.activities?.some(
    (item) => item.activityId === activity.id && item.status === 'completed',
  ) ?? false;

  const markCompleted = async () => {
    if (!session || !progressQuery.data?.activities || savingCompletion || completed) return;
    setSavingCompletion(true);
    setCompletionError(null);
    setCompletionNotice(null);
    try {
      const row = await progressionApi.completeActivity(activity.id, session.access_token);
      if (row.activityId !== activity.id || row.status !== 'completed' || !row.completedAt) {
        throw new Error('The server did not confirm this activity completion.');
      }
      const key = studentLearningKeys.activityProgress(courseId, session.user.id, sessionRevision);
      queryClient.setQueryData(key, (previous: { courseId: string; activities: typeof row[] } | undefined) => {
        if (!previous) return previous;
        return {
          ...previous,
          activities: [...previous.activities.filter((item) => item.activityId !== row.activityId), row],
        };
      });
      setCompletionNotice('Activity completed.');
      void queryClient.invalidateQueries({ queryKey: key });
    } catch (cause) {
      setCompletionError(cause instanceof Error ? cause.message : 'Could not save activity completion.');
    } finally {
      setSavingCompletion(false);
    }
  };

  const go = (offset: number) => {
    const next = activities[index + offset];
    if (next) {
      navigate(`/courses/${courseId}/lessons/${lessonId}/activities/${next.id}`);
    }
  };

  const openPracticeWorkspace = async () => {
    if (!session) return;
    if ((isPythonAssignment(lesson.assignment?.constraints) || isBlocklyAssignment(lesson.assignment?.constraints)) && lesson.assignment?.classroomAssignmentId) {
      navigate(practicalLabPath(isBlocklyAssignment(lesson.assignment?.constraints) ? 'blockly' : 'python', lesson.assignment.classroomAssignmentId));
      return;
    }
    if (lesson.activeAttempt?.id) {
      navigate(`/practice/${lesson.activeAttempt.id}`);
      return;
    }
    if (lesson.assignment?.classroomAssignmentId) {
      try {
        const attempt = await learnerApi.createAttempt(
          lesson.assignment.classroomAssignmentId,
          session.access_token,
        );
        navigate(`/practice/${attempt.id}`);
      } catch {
        // Fallback
        navigate(`/courses/${courseId}/lessons/${lessonId}`);
      }
    }
  };

  if (activity.type === 'knowledge_check') {
    return (
      <CourseLearningShell
        courseId={courseId}
        lessonId={lessonId}
        lesson={lesson}
        focused
        activityId={activity.id}
      >
        <PracticeQuiz lesson={lesson} courseId={courseId} />
      </CourseLearningShell>
    );
  }

  return (
    <CourseLearningShell
      courseId={courseId}
      lessonId={lessonId}
      lesson={lesson}
      focused
      activityId={activity.id}
    >
      <main className="min-h-[70vh] px-1 py-4 md:px-6 md:py-8">
        <LearningBreadcrumb items={[
          studentHome ? { label: 'My learning', to: '/my-learning' } : { label: 'Courses', to: '/courses' },
          { label: lesson.course_title, to: `/courses/${courseId}` },
          { label: lesson.title, to: `/courses/${courseId}/lessons/${lessonId}` },
          { label: activity.title },
        ]} />

        <header className="mt-8 border-b border-line pb-6">
          <h1 className="text-3xl font-extrabold tracking-tight text-ink md:text-4xl">
            {activity.title}
          </h1>
          <div className="mt-3 flex items-center gap-2">
            <Badge tone="accent">{activityTypeLabels[activity.type]}</Badge>
            {activities.length > 1 && <span className="text-xs font-medium text-ink-muted" data-testid="activity-position">Activity {Math.max(index, 0) + 1} of {activities.length}</span>}
            {activity.durationMinutes && (
              <span className="text-xs font-medium text-ink-muted">
                {activity.durationMinutes} min
              </span>
            )}
          </div>
        </header>

        <article className="mx-auto mt-8 max-w-3xl space-y-8 text-[16px] leading-7 text-ink">
          {activity.type === 'reading' && (
            activity.content?.version === 1 && Array.isArray(activity.content.blocks) ?
              <StudentActivityContent activityId={activity.id} content={activity.content} token={session?.access_token ?? ''} /> : <>
              <p className="text-lg leading-relaxed text-ink-muted">
                {activity.description || (builtIn ? '' : 'This activity has no content yet.')}
              </p>

              {builtIn && <>
              <section className="space-y-6">
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  Learn the Concepts
                </h2>

                {lesson.ordinal === 2 ? (
                  <div className="space-y-6">
                    <div>
                      <h3 className="text-lg font-semibold text-ink">
                        Deterministic Sequencing
                      </h3>
                      <p className="mt-2 text-ink/90">
                        Robots execute instructions one step at a time in sequence. The home
                        command ensures the robot starts from an exact, known position.
                      </p>
                    </div>

                    <div>
                      <h3 className="text-lg font-semibold text-ink">
                        Target Positioning
                      </h3>
                      <p className="mt-2 text-ink/90">
                        Instead of manual joint angles, VISTA specifies target positions in the
                        robot&apos;s 3D workspace. The system determines the movement required to
                        reach the target.
                      </p>
                    </div>

                    <div>
                      <h3 className="text-lg font-semibold text-ink">
                        Pauses &amp; Motion Timing
                      </h3>
                      <p className="mt-2 text-ink/90">
                        Wait commands allow motion to stabilize between consecutive actions.
                      </p>
                    </div>
                  </div>
                ) : (
                  lesson.content?.conceptSections?.map((section) => (
                    <div key={section.title}>
                      <h3 className="text-lg font-semibold text-ink">{section.title}</h3>
                      <p className="mt-2 text-ink/90">{section.content}</p>
                    </div>
                  ))
                )}
              </section>

              {lesson.content?.safetyNotes?.length ? (
                <section className="rounded-xl border border-danger/30 bg-danger-soft/60 p-6">
                  <div className="flex items-center gap-2">
                    <ShieldAlertIcon className="h-5 w-5 text-danger" />
                    <h3 className="text-lg font-semibold text-danger">Safety Protocols</h3>
                  </div>
                  <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/90">
                    {lesson.content.safetyNotes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
              </>}
            </>
          )}

          {activity.type === 'video' && <StudentActivityContent activityId={activity.id} content={activity.content ?? {}} token={session?.access_token ?? ''} />}

          {activity.type === 'demonstration' && (
            <>
              {activity.content?.version === 1 && typeof activity.content.instructions === 'string' && <ActivityContentPreview content={activity.content} />}
              <p className="text-lg leading-relaxed text-ink-muted">
                {activity.description}
              </p>

              {!builtIn ? null : lesson.ordinal === 5 ? (
                <section className="space-y-6">
                  {lesson.qualification ? (
                    <div className="rounded-2xl border-2 border-ok/30 bg-[linear-gradient(135deg,#f0fdf4_0%,#ffffff_100%)] p-7 space-y-5 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <CheckCircle2Icon className="h-6 w-6 text-ok" />
                          <span className="text-xs font-semibold uppercase tracking-wider text-ok">
                            Qualified Program
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone="ok">Simulation: PASS</Badge>
                          <Badge tone="accent">Ready for physical preflight</Badge>
                        </div>
                      </div>

                      <div>
                        <h2 className="text-2xl font-bold tracking-tight text-ink md:text-3xl">
                          Pick &amp; Place — Version {lesson.qualification.versionNumber}
                        </h2>
                        <p className="mt-2 text-sm text-ink-muted leading-relaxed">
                          This exact immutable ProgramVersion passed authoritative Pick & Place simulation evaluation and is resolved by backend provenance for Physical Robot Lab handoff.
                        </p>
                      </div>

                      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                        <div className="rounded-lg border border-line bg-surface/80 p-3">
                          <dt className="font-semibold text-ink-muted uppercase tracking-wider">Program Version ID</dt>
                          <dd className="mt-1 font-mono font-medium text-ink break-all">
                            {lesson.qualification.programVersionId}
                          </dd>
                        </div>
                        <div className="rounded-lg border border-line bg-surface/80 p-3">
                          <dt className="font-semibold text-ink-muted uppercase tracking-wider">Symbolic Evaluation</dt>
                          <dd className="mt-1 font-mono font-medium text-ok">
                            {lesson.qualification.verdict ?? 'passed'} ({lesson.qualification.evaluationId})
                          </dd>
                        </div>
                        <div className="rounded-lg border border-line bg-surface/80 p-3">
                          <dt className="font-semibold text-ink-muted uppercase tracking-wider">Schematic Experiment</dt>
                          <dd className="mt-1 font-mono font-medium text-ink break-all">
                            {lesson.qualification.experimentId}
                          </dd>
                        </div>
                        <div className="rounded-lg border border-line bg-surface/80 p-3">
                          <dt className="font-semibold text-ink-muted uppercase tracking-wider">Qualified At</dt>
                          <dd className="mt-1 font-mono font-medium text-ink">
                            {new Date(lesson.qualification.passedAt).toLocaleString()}
                          </dd>
                        </div>
                      </dl>

                      {lesson.qualification.changeSummary && (
                        <div className="rounded-lg bg-surface/80 border border-line p-3 text-xs">
                          <span className="font-semibold text-ink-muted uppercase tracking-wider block">Change Summary</span>
                          <span className="mt-0.5 text-ink font-medium">{lesson.qualification.changeSummary}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-line bg-surface p-7 space-y-4 shadow-hairline">
                      <div className="flex items-center gap-2.5">
                        <ClockIcon className="h-6 w-6 text-ink-subtle" />
                        <h2 className="text-2xl font-bold text-ink">Awaiting Qualification</h2>
                      </div>
                      <p className="text-sm text-ink-muted leading-relaxed">
                        No qualified ProgramVersion found. You must successfully pass the authoritative Pick &amp; Place challenge simulation to qualify a program version for physical lab execution.
                      </p>
                      <div className="pt-2">
                        <Link
                          to={`/courses/${courseId}`}
                          className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover"
                        >
                          Return to Course Path <ArrowRightIcon className="h-4 w-4" />
                        </Link>
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <section className="space-y-6">
                  <h2 className="text-2xl font-bold tracking-tight text-ink">
                    Robot Concept in Action
                  </h2>

                  <div className="space-y-4">
                    <p className="text-ink/90">
                      The robot computes the required arm pose to place the gripper at the commanded 3D
                      coordinates. Sequencing <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-sm">home → move to target → wait</code> creates
                      safe, reproducible movement.
                    </p>

                    <div className="space-y-3 pt-2">
                      <h3 className="text-lg font-semibold text-ink">How the Robot Interprets the Target</h3>
                      <p className="text-ink/90">
                        Instead of manual joint angles, target positions exist in 3D Cartesian workspace coordinates (X, Y, Z). The system solves inverse kinematics to position the end-effector accurately.
                      </p>
                    </div>

                    <div className="space-y-3">
                      <h3 className="text-lg font-semibold text-ink">Deterministic Motion Sequencing</h3>
                      <p className="text-ink/90">
                        Executing <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-sm">home → move to target → wait</code> ensures predictable state: homing resets the baseline, target motion plans safe interpolation, and wait dampens vibrations.
                      </p>
                    </div>

                    <div className="space-y-3">
                      <h3 className="text-lg font-semibold text-ink">Preview Simulation Verification</h3>
                      <p className="text-ink/90">
                        Before sending execution commands to physical hardware, preview simulation calculates and visualizes the complete trajectory to verify coordinate reachability and obstacle clearance.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-accent/20 bg-accent-soft/50 p-6">
                    <div className="flex items-center gap-2">
                      <InfoIcon className="h-5 w-5 text-accent-ink" />
                      <h3 className="text-base font-semibold text-accent-ink">
                        Simulation Preview
                      </h3>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-ink/90">
                      Observe the preview simulation to verify the robot trajectory before execution.
                    </p>
                  </div>
                </section>
              )}
            </>
          )}

          {activity.type === 'guided_practice' && (
            <>
              <p className="text-lg leading-relaxed text-ink-muted">
                {activity.description}
              </p>

              <section className="rounded-2xl border border-line bg-surface p-7 shadow-hairline space-y-6">
                <div>
                  <div className="flex items-center gap-2">
                    <TargetIcon className="h-5 w-5 text-accent-ink" />
                    <h2 className="text-2xl font-bold text-ink">Your Practice Mission</h2>
                  </div>
                  {builtIn && <>
                  <p className="mt-3 text-ink/90">
                    Program the left arm to:
                  </p>
                  <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-ink/90">
                    <li><strong className="text-ink">home</strong> the arm to calibrated position.</li>
                    <li><strong className="text-ink">move to Target A</strong> using 3D workspace coordinates.</li>
                    <li><strong className="text-ink">wait</strong> for motion stabilization.</li>
                  </ol>
                  </>}
                </div>

                {lesson.assignment?.allowedBlocks?.length ? (
                  <div className="rounded-lg bg-sunken p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                      Allowed Canonical Commands
                    </p>
                    <p className="mt-1 font-mono text-sm font-semibold text-ink">
                      {lesson.assignment.allowedBlocks.join(' · ')}
                    </p>
                  </div>
                ) : null}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => void openPracticeWorkspace()}
                    className="inline-flex items-center gap-2 rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {isBlocklyAssignment(lesson.assignment?.constraints) ? 'Open Blockly Lab' : isPythonAssignment(lesson.assignment?.constraints) ? 'Open Python Lab' : 'Open practice workspace'} <ArrowRightIcon className="h-4 w-4" />
                  </button>
                </div>
              </section>
            </>
          )}

          {(activity.type === 'simulation' || activity.type === 'challenge') && (
            <>
              <p className="text-lg leading-relaxed text-ink-muted">
                {activity.description}
              </p>

              <section className="space-y-6">
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  Authoritative 3D Simulation
                </h2>
                {builtIn && <p className="text-ink/90">
                  Run the simulation to verify that your robot sequence reaches Target A with correct timing and trajectory.
                </p>}

                <div className="rounded-xl border border-line bg-surface p-6 space-y-4 shadow-hairline">
                  {builtIn && <>
                  <h3 className="text-base font-semibold text-ink">Simulation Target Details</h3>
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-sm">
                    <div className="rounded-lg bg-sunken p-3">
                      <dt className="text-xs text-ink-muted">Target Position</dt>
                      <dd className="mt-1 font-mono font-semibold text-ink">X: 240, Y: 220, Z: 120</dd>
                    </div>
                    <div className="rounded-lg bg-sunken p-3">
                      <dt className="text-xs text-ink-muted">Active Arm</dt>
                      <dd className="mt-1 font-mono font-semibold text-ink">Left Arm</dd>
                    </div>
                    <div className="rounded-lg bg-sunken p-3">
                      <dt className="text-xs text-ink-muted">Required Sequence</dt>
                      <dd className="mt-1 font-mono font-semibold text-ink">home → move → wait</dd>
                    </div>
                  </dl>
                  </>}

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => void openPracticeWorkspace()}
                      className="inline-flex items-center gap-2 rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {isBlocklyAssignment(lesson.assignment?.constraints) ? 'Open Blockly Lab' : isPythonAssignment(lesson.assignment?.constraints) ? 'Open Python Lab' : 'Open simulation in workspace'} <ArrowRightIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}

          {(activity.type === 'result' || activity.type === 'reflection') && (
            <>
              <p className="text-lg leading-relaxed text-ink-muted">
                {activity.description}
              </p>

              {lesson.ordinal === 5 && (builtIn || activity.id === `${lesson.id}-evidence` || activity.id === `${lesson.id}-reflection`) ? (
                activity.type === 'reflection' ? (
                  <PhysicalReflectionPanel lesson={lesson} courseId={courseId} />
                ) : (
                  <PhysicalEvidencePanel lesson={lesson} courseId={courseId} />
                )
              ) : lesson.status === 'completed' || lesson.qualification ? (
                <section className="rounded-2xl border border-ok/30 bg-ok-soft/60 p-8 space-y-4">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2Icon className="h-6 w-6 text-ok" />
                    <h2 className="text-2xl font-bold text-ink">Simulation Evaluation Passed</h2>
                  </div>
                  <p className="text-sm leading-relaxed text-ink/90">
                    {builtIn ? 'Complete the target-position simulation successfully using the required action sequence.' : "This module's practice requirement is complete."}
                  </p>
                  <p className="text-xs font-semibold uppercase tracking-wider text-ok">
                    ✓ Verified by server
                  </p>
                  <div className="flex flex-wrap gap-3 pt-3">
                    <Link
                      to={`/courses/${courseId}`}
                      className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      Continue learning <ArrowRightIcon className="h-4 w-4" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => void openPracticeWorkspace()}
                      className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition-colors duration-150 ease-out hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {isBlocklyAssignment(lesson.assignment?.constraints) ? 'Open Blockly Lab' : isPythonAssignment(lesson.assignment?.constraints) ? 'Open Python Lab' : 'Review workspace'}
                    </button>
                  </div>
                </section>
              ) : (
                <section className="rounded-2xl border border-line bg-surface p-8 space-y-4 shadow-hairline">
                  <div className="flex items-center gap-2.5">
                    <ClockIcon className="h-6 w-6 text-ink-subtle" />
                    <h2 className="text-2xl font-bold text-ink">Awaiting Simulation Completion</h2>
                  </div>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    {builtIn ? 'Complete the target-position simulation successfully using the required action sequence.' : "Complete this module's practice to see your result."}
                  </p>
                  <p className="text-xs text-ink-muted">
                    Build and evaluate your robot sequence in the practice workspace to see your official simulation result.
                  </p>
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => void openPracticeWorkspace()}
                      className="inline-flex items-center gap-2 rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {isBlocklyAssignment(lesson.assignment?.constraints) ? 'Open Blockly Lab' : isPythonAssignment(lesson.assignment?.constraints) ? 'Open Python Lab' : 'Open practice workspace'} <ArrowRightIcon className="h-4 w-4" />
                    </button>
                  </div>
                </section>
              )}
            </>
          )}

          {(activity.type === 'reading' || activity.type === 'video' || activity.type === 'demonstration') && (
            <section className="border-t border-line pt-6" aria-busy={savingCompletion}>
              {completed ? (
                <p className="text-sm font-semibold text-ok">✓ Activity completed</p>
              ) : (
                <button
                  type="button"
                  disabled={savingCompletion || !session || !progressQuery.data?.activities}
                  onClick={() => void markCompleted()}
                  className="min-h-11 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                >
                  {savingCompletion ? 'Saving…' : 'Mark as Completed'}
                </button>
              )}
              {completionError && <p role="alert" className="mt-2 text-sm text-danger">{completionError}</p>}
              {completionNotice && <p role="status" className="mt-2 text-sm text-ok">{completionNotice}</p>}
            </section>
          )}

          {activity.type === 'physical_lab' && (
            activity.content?.version === 1 && typeof activity.content.instructions === 'string' ?
              <ActivityContentPreview content={activity.content} /> : <>
              {activity.id.includes('readiness') ? (
                <RobotReadinessPanel lesson={lesson} courseId={courseId} />
              ) : (
                STUDENT_PHYSICAL_RUN_UI ? <PhysicalExperimentPanel lesson={lesson} courseId={courseId} /> : <StudentPhysicalNotice />
              )}
            </>
          )}
          {activity.type === 'physical_lab' && lesson.assignment?.classroomAssignmentId && requiresDesktopLab(lesson.assignment.constraints) && <DesktopLabLauncher classroomAssignmentId={lesson.assignment.classroomAssignmentId} />}
        </article>

        <nav
          aria-label="Activity navigation"
          className="mt-14 flex items-center justify-between border-t border-line pt-6"
        >
          <button
            type="button"
            disabled={index <= 0}
            onClick={() => go(-1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors duration-150 ease-out hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← Previous
          </button>
          <button
            type="button"
            disabled={index < 0 || index >= activities.length - 1}
            onClick={() => go(1)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next item →
          </button>
        </nav>
      </main>
    </CourseLearningShell>
  );
}
