import type { ApiLessonPractice } from '../../lib/api';

/**
 * What a Guided Practice asks of the student, read from the practical template of the activity: the mission, the learning objectives, the hints and the
 * rubric criteria that an Instructor may later grade. Used by the Lesson page and by both Labs, so the context never changes between them.
 */
export function LessonPracticePanel({ practice, compact = false }: { practice: ApiLessonPractice; compact?: boolean }) {
  const objectives = practice.objectives.length ? practice.objectives.map((o) => `${o.code} — ${o.description}`) : practice.assignment.learningObjectives;
  return (
    <div className="space-y-3 text-sm text-ink-muted" data-testid="lesson-practice-panel">
      <div>
        <p className="text-label text-ink">{practice.assignment.title}</p>
        <p className="text-xs">{practice.courseTitle} / {practice.lessonTitle}{practice.assignment.difficulty ? ` · ${practice.assignment.difficulty.toLowerCase()}` : ''}</p>
      </div>
      <p role="note" data-testid="practice-notice" className="rounded-md border border-line bg-sunken px-3 py-2 text-ink">{practice.notice.message}</p>
      {practice.assignment.instructions && <p className="whitespace-pre-wrap" data-testid="practice-instructions">{practice.assignment.instructions}</p>}
      {objectives.length > 0 && (
        <section aria-label="Learning objectives"><h3 className="font-medium text-ink">Learning objectives</h3>
          <ul className="list-disc space-y-0.5 pl-5">{objectives.map((o) => <li key={o}>{o}</li>)}</ul></section>)}
      {!compact && practice.template.hints.length > 0 && (
        <details><summary className="cursor-pointer font-medium text-ink">Hints ({practice.template.hints.length})</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">{practice.template.hints.map((h) => <li key={h}>{h}</li>)}</ol></details>)}
      {!compact && practice.rubric.length > 0 && (
        <details><summary className="cursor-pointer font-medium text-ink">How an Instructor grades this ({practice.rubric.reduce((sum, c) => sum + c.maxPoints, 0)} points)</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{practice.rubric.map((c) => <li key={c.title}>{c.title} — {c.maxPoints}{c.description ? `: ${c.description}` : ''}</li>)}</ul></details>)}
    </div>
  );
}
