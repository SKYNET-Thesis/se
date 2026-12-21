import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ApiAttemptHistoryItem, ApiClassroomAssignment } from '../../lib/api';
import { practicalLabPath, type PythonAssignment } from '../../lib/pythonLabModel';
import { Tabs } from '../ui/Tabs';
import { PythonLabHints } from './PythonLabHints';
import { RobotApiReference } from './RobotApiReference';
import { RunCriteria } from './RunCriteria';

type SideTab = 'description' | 'robot-api' | 'hints' | 'submissions';

const Heading = ({ children }: { children: string }) => <h3 className="text-sm font-semibold text-ink">{children}</h3>;

const CHECKS = (
  <section aria-label="Validation criteria" className="space-y-1">
    <Heading>What the simulation checks</Heading>
    <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-muted">
      <li>The code runs in a sandbox and uses only the supported commands.</li>
      <li>Every target is inside the joint limits and speed limit.</li>
      <li>The SO-101 model follows the motion without colliding with itself.</li>
    </ul>
    <p className="text-xs text-ink-muted">A passed run means the program is valid in simulation. It is not a grade, it moves no robot and it does not authorize physical execution.</p>
  </section>
);

export const hintsOf = (detail: ApiClassroomAssignment | null): string[] => {
  const hints = (detail?.constraints as { hints?: unknown } | null | undefined)?.hints;
  return Array.isArray(hints) ? hints.filter((h): h is string => typeof h === 'string' && Boolean(h.trim())) : [];
};

/** Tabbed left panel. Panels stay mounted so opened hints and the reading position survive a tab switch. */
function SidePanel({ items, children }: { items: Array<{ id: SideTab; label: string }>; children: Partial<Record<SideTab, ReactNode>> }) {
  const [tab, setTab] = useState<SideTab>('description');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs<SideTab> label="Practice information" size="sm" value={tab} onChange={setTab} className="shrink-0 flex-wrap px-2" items={items} />
      {items.map((item) => <div key={item.id} role="tabpanel" id={`panel-${item.id}`} aria-labelledby={`tab-${item.id}`} hidden={tab !== item.id} className={tab === item.id ? 'min-h-0 flex-1 overflow-y-auto p-4' : 'hidden'}>{children[item.id]}</div>)}
    </div>
  );
}

function Submissions({ summary, attempts }: { summary: PythonAssignment; attempts: ApiAttemptHistoryItem[] | null }) {
  if (!attempts) return <p className="text-sm text-ink-muted">Your attempts could not be loaded here. Open the assignment page to see them.</p>;
  return (
    <div className="space-y-3" data-testid="submissions-panel">
      {attempts.length === 0 ? <p className="text-sm text-ink-muted">No attempt yet.</p> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {[...attempts].sort((a, b) => b.attempt_number - a.attempt_number).map((a) => (
            <li key={a.id} className="space-y-0.5 px-3 py-2 text-xs text-ink-muted">
              <p className="font-medium text-ink">Attempt {a.attempt_number} · {a.submitted_at ? `submitted ${new Date(a.submitted_at).toLocaleString()}` : 'not submitted'}</p>
              <p>{!a.submitted_at ? 'In progress.' : a.grading_released ? `Result: ${a.score === null ? 'released' : `score ${a.score}`}${a.passed === null ? '' : a.passed ? ' · passed' : ' · not passed'}` : 'Waiting for your instructor to release the grade.'}</p>
              {a.submitted_at && <Link className="text-accent-ink underline-offset-4 hover:underline" to={practicalLabPath(summary.language, summary.classroomAssignmentId, a.id)}>Show the submitted run</Link>}
            </li>))}
        </ul>
      )}
      <Link className="text-sm text-accent-ink underline-offset-4 hover:underline" to={`/my-learning/${summary.classroomAssignmentId}`}>Open the assignment page for feedback</Link>
    </div>
  );
}

/** Left panel of an assignment Python practical: only what the server returned for this assignment, plus the shared API reference. */
export function AssignmentPanel({ summary, detail, attempts }: { summary: PythonAssignment; detail: ApiClassroomAssignment | null; attempts: ApiAttemptHistoryItem[] | null }) {
  const objectives = detail?.learning_objectives ?? [];
  const rubric = detail?.rubric ?? [];
  const max = summary.maxAttempts;
  return (
    <SidePanel items={[{ id: 'description', label: 'Description' }, { id: 'robot-api', label: 'Robot API' }, { id: 'hints', label: 'Hints' }, { id: 'submissions', label: 'Submissions' }]}>
      {{
        description: (
          <div className="space-y-5" data-testid="assignment-description">
            <div>
              <h2 className="text-base font-semibold text-ink">{summary.title}</h2>
              <p className="mt-1 text-xs text-ink-muted">{[summary.classroomName, detail?.lesson_title, summary.dueAt ? `due ${new Date(summary.dueAt).toLocaleString()}` : 'no due date'].filter(Boolean).join(' · ')}</p>
              <p className="mt-1 text-xs text-ink-muted" data-testid="attempt-info">{attempts ? `Attempts used: ${attempts.length}${typeof max === 'number' ? ` of ${max}` : ''}` : typeof max === 'number' ? `Attempt limit: ${max}` : ''}</p>
            </div>
            <section aria-label="Task" className="space-y-1"><Heading>Task</Heading><p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink">{summary.instructions || 'Your instructor did not write task instructions for this assignment.'}</p></section>
            {objectives.length > 0 && <section aria-label="Learning objectives" className="space-y-1"><Heading>Learning objectives</Heading><ul className="list-disc pl-5 text-sm text-ink-muted">{objectives.map((o) => <li key={o}>{o}</li>)}</ul></section>}
            {rubric.length > 0 && <section aria-label="Grading rubric" className="space-y-1"><Heading>How your instructor grades it</Heading><ul className="divide-y divide-line rounded-md border border-line">{rubric.map((c) => <li key={c.id ?? c.title} className="flex justify-between gap-3 px-3 py-2 text-xs"><span><span className="font-medium text-ink">{c.title}</span>{c.description && <span className="block text-ink-muted">{c.description}</span>}</span><span className="shrink-0 text-ink-muted">{c.maxPoints} pts</span></li>)}</ul></section>}
            <RunCriteria constraints={detail?.constraints} />
            {CHECKS}
            <section aria-label="How to submit" className="space-y-1"><Heading>Submission</Heading><p className="text-xs text-ink-muted">Run the program until it passes, then press Submit to assignment. Submitting hands in the code of that run and uses one attempt. Your instructor releases the grade.</p></section>
          </div>
        ),
        'robot-api': <RobotApiReference />,
        hints: <PythonLabHints key={summary.classroomAssignmentId} hints={hintsOf(detail)} />,
        submissions: <Submissions summary={summary} attempts={attempts} />,
      }}
    </SidePanel>
  );
}

/** Left panel of the standalone Lab: documentation only, plus links to the practicals that are open. There is no assignment here and nothing to submit. */
export function PracticePanel({ assignments }: { assignments: PythonAssignment[] }) {
  return (
    <SidePanel items={[{ id: 'description', label: 'Description' }, { id: 'robot-api', label: 'Robot API' }]}>
      {{
        description: (
          <div className="space-y-5" data-testid="lab-description">
            <section aria-label="Simulation instructions" className="space-y-1"><Heading>Practice workspace</Heading><p className="text-sm leading-6 text-ink-muted">Write Python for the SO-101 arm and press Run simulation. An Edge device runs it in a sandbox; the Digital Twin replays the recorded MuJoCo motion. Nothing here moves a real robot, and nothing is handed in.</p></section>
            {assignments.length > 0 && <section aria-label="Open Python practicals" className="space-y-1"><Heading>Your open practicals</Heading><ul className="space-y-1 text-sm">{assignments.map((a) => <li key={a.classroomAssignmentId}><Link className="text-accent-ink underline-offset-4 hover:underline" to={practicalLabPath(a.language, a.classroomAssignmentId)}>{a.title}</Link> <span className="text-xs text-ink-subtle">{a.classroomName}</span></li>)}</ul></section>}
            {CHECKS}
          </div>
        ),
        'robot-api': <RobotApiReference />,
      }}
    </SidePanel>
  );
}
