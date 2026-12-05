import { activityTypeLabels, buildLessonActivitySections } from '../learning/lessonActivities';
import type { LessonContent } from '../../lib/api';
import type { Lesson } from '../../pages/admin/CanonicalCurriculumEditor';

/** Read-only view of the built-in Course 1 content: the same activities learners get, from the same builder. */
export function BuiltInCourseOutline({ lessons }: { lessons: Lesson[] }) {
  return (
    <div className="space-y-4">
      <p role="status" className="rounded-lg border border-line bg-sunken/40 p-3 text-sm text-ink">
        This course uses VISTA's built-in Course 1 content. Learners see the activities below. They are read-only in
        Course Builder; module titles and summaries can be managed under Curriculum Structure.
      </p>
      {lessons.map((lesson) => (
        <section key={lesson.id} aria-label={`Module ${lesson.ordinal}: ${lesson.title}`} className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-base font-semibold text-ink">Module {lesson.ordinal}: {lesson.title}</h3>
          {typeof lesson.content?.summary === 'string' && <p className="mt-1 text-sm text-ink-muted">{lesson.content.summary}</p>}
          {buildLessonActivitySections({
            id: lesson.id,
            ordinal: lesson.ordinal,
            title: lesson.title,
            status: 'available',
            builtInContent: true,
            content: lesson.content as Partial<LessonContent> | undefined,
          }).map((section) => (
            <div key={section.title} className="mt-3">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{section.title}</h4>
              <ul className="mt-1.5 space-y-1.5">
                {section.items.map((item) => (
                  <li key={item.id} className="rounded-lg border border-line px-3 py-2">
                    <p className="text-sm font-medium text-ink">
                      {item.title} <span className="font-normal text-ink-subtle">· {activityTypeLabels[item.type]}</span>
                    </p>
                    {item.description && <p className="mt-0.5 whitespace-pre-line text-sm text-ink-muted">{item.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
