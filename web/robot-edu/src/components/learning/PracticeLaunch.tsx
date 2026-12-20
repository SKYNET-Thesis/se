import { Link } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { blocklyLabLessonPath, pythonLabLessonActivityPath } from '../../lib/pythonLabModel';
import { useLessonPractice } from '../../hooks/useLessonPractice';
import { LessonPracticePanel } from './LessonPracticePanel';

const buttonClass = 'inline-flex items-center gap-2 rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-white transition-colors duration-150 ease-out hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2';

/**
 * The way into a Guided Practice from its Lesson. The language comes from the practical template (never from a title or the course level):
 * Blockly opens the Blockly Lab, Python opens the Python Lab, both in the context of THIS activity. An Instructor's delivery is NOT required to practise;
 * when this activity counts only once an Instructor has assigned it, or the practice cannot be opened, the page says so instead of showing a dead button.
 * `delivered` is the classroom delivery the student already has (that path is unchanged: it hands in and is graded).
 */
export function PracticeLaunch({ activityId, delivered, openDelivered, label }: { activityId: string; delivered: boolean; openDelivered: () => void; label?: string }) {
  const query = useLessonPractice(activityId);
  if (query.isPending) return <p role="status" className="text-sm text-ink-muted">Loading the practice…</p>;
  if (query.isError || !query.data) {
    const message = query.error instanceof ApiError ? query.error.message : 'This practice could not be opened.';
    return (
      <div role="alert" className="space-y-1 rounded-lg border border-warn/40 bg-warn-soft/40 p-4 text-sm text-ink" data-testid="practice-unavailable">
        <p className="font-semibold">The practice workspace is not available</p>
        <p>{message}</p>
        {delivered && <button type="button" onClick={openDelivered} className="mt-2 font-semibold text-accent-ink underline">Open the assignment instead</button>}
      </div>
    );
  }
  const practice = query.data;
  const language = practice.template.language;
  const to = language === 'blockly' ? blocklyLabLessonPath(activityId) : pythonLabLessonActivityPath(activityId);
  const name = language === 'blockly' ? 'Blockly Lab' : 'Python Lab';
  return (
    <div className="space-y-4" data-testid="practice-launch" data-language={language}>
      <div className="rounded-lg border border-line bg-surface p-4"><LessonPracticePanel practice={practice} /></div>
      <div className="flex flex-wrap items-center gap-3">
        {delivered
          ? <button type="button" onClick={openDelivered} className={buttonClass}>Open the assignment in the {name}</button>
          : <Link to={to} className={buttonClass}>{label ?? `Open ${name}`}</Link>}
        {delivered && <Link to={to} className="text-sm font-medium text-accent-ink underline">Practise without handing in</Link>}
      </div>
    </div>
  );
}
