import { format, isValid } from 'date-fns';
import type { ApiInstructorSubmission, ApiMyLearning, ApiTeachingClassroom } from '../lib/api';
import { submissionStage } from './teacherSubmissionsModel';

/**
 * The platform has no notification store, so the Notification Center reports real events derived from the APIs the
 * workspace already reads (assignments, grades, submissions). Nothing is fabricated: an event exists only when the
 * data behind it exists, and a call-to-action exists only when the route it points to does.
 */
export type NotificationKind = 'success' | 'error' | 'warning' | 'info';
export interface NotificationDetail { label: string; value: string }
export interface NotificationCta { label: string; to: string }
export interface NotificationEvent {
  /** Stable across polls and reloads, and changes when the underlying state changes (a graded attempt is a new event). */
  id: string;
  kind: NotificationKind;
  /** Who it is from: the course or classroom, or the student. */
  source: string;
  title: string;
  summary: string;
  /** ISO time the event happened, when the API says so. */
  at: string | null;
  /** Shown instead of a clock time when the API has no event time (for example "Due Jul 15"). */
  timeLabel: string | null;
  details: NotificationDetail[];
  cta: NotificationCta | null;
  /** Already-finished history. It is listed, but never counts as unread the first time a person's inbox is built. */
  historic: boolean;
}
export interface NotificationFeed { events: NotificationEvent[]; emptyText: string }

const SOON_MS = 72 * 3_600_000;
const day = (iso: string) => { const d = new Date(iso); return isValid(d) ? format(d, 'EEE, MMM d · HH:mm') : iso; };
const dueLabel = (iso: string) => { const d = new Date(iso); return isValid(d) ? `Due ${format(d, 'MMM d')}` : null; };

export function studentNotifications(learning: ApiMyLearning[] | undefined, now: number = Date.now()): NotificationFeed {
  const events: NotificationEvent[] = [];
  for (const item of learning ?? []) {
    const id = item.classroom_assignment_id;
    const to = `/my-learning/${id}`;
    const where = `${item.classroom_name} · ${item.course_title}`;
    const base = { source: item.classroom_name, at: null, historic: false } as const;
    const common: NotificationDetail[] = [{ label: 'Assignment', value: item.title }, { label: 'Class', value: item.classroom_name }, { label: 'Course', value: item.course_title }];
    const status = item.status ?? (item.learning_status === 'started' ? 'in_progress' : item.learning_status);
    const open = status === 'assigned' || status === 'in_progress';
    const due = item.due_at ? new Date(item.due_at).getTime() : Number.NaN;
    if (open && Number.isFinite(due) && due < now) {
      events.push({ ...base, id: `overdue:${id}`, kind: 'error', title: 'Assignment overdue', summary: `${item.title} · ${where}`, timeLabel: dueLabel(item.due_at!), details: [...common, { label: 'Was due', value: day(item.due_at!) }], cta: { label: 'Open assignment', to } });
    } else if (open && Number.isFinite(due) && due - now <= SOON_MS) {
      events.push({ ...base, id: `deadline:${id}`, kind: 'warning', title: 'Assignment deadline approaching', summary: `${item.title} · ${where}`, timeLabel: dueLabel(item.due_at!), details: [...common, { label: 'Due', value: day(item.due_at!) }], cta: { label: 'View assignment', to } });
    } else if (status === 'assigned') {
      events.push({ ...base, id: `assigned:${id}`, kind: 'info', title: 'New assignment available', summary: `${item.title} · ${where}`, timeLabel: item.due_at ? dueLabel(item.due_at) : null, details: [...common, ...(item.due_at ? [{ label: 'Due', value: day(item.due_at) }] : [])], cta: { label: 'Open assignment', to } });
    } else if (status === 'submitted') {
      events.push({ ...base, id: `submitted:${id}`, kind: 'info', historic: true, title: 'Submission received', summary: item.awaiting_grade === false ? `${item.title} · ${item.classroom_name}` : `${item.title} · waiting for your instructor`, timeLabel: null, details: [...common, { label: 'Status', value: item.awaiting_grade === false ? 'Submitted' : 'Submitted, awaiting grade' }], cta: { label: 'View assignment', to } });
    } else if (status === 'evaluated') {
      const hasScore = typeof item.score === 'number';
      const feedback = item.teacher_feedback?.trim();
      const score = hasScore ? `${item.score}${item.score_max ? ` / ${item.score_max}` : ''}` : null;
      events.push({ ...base, id: `grade:${id}:${item.score ?? 'none'}`, kind: 'success', historic: true, title: hasScore ? 'Grade published' : 'Instructor feedback', summary: `${item.title} · ${hasScore ? `score ${score}` : item.classroom_name}`, timeLabel: null,
        details: [...common, ...(score ? [{ label: 'Score', value: score }] : []), ...(typeof item.passed === 'boolean' ? [{ label: 'Result', value: item.passed ? 'Passed' : 'Not passed' }] : []), ...(feedback ? [{ label: 'Instructor feedback', value: feedback }] : [])], cta: { label: 'View assignment', to } });
    }
  }
  return { events, emptyText: 'You are all caught up. Assignments, deadlines and grades will appear here.' };
}

export function teacherNotifications(rooms: Array<Pick<ApiTeachingClassroom, 'id' | 'name'>>, submissionsByRoom: Array<ApiInstructorSubmission[] | undefined>): NotificationFeed {
  const events: NotificationEvent[] = [];
  rooms.forEach((room, index) => {
    for (const sub of submissionsByRoom[index] ?? []) {
      if (submissionStage(sub) !== 'awaiting') continue;
      const student = sub.full_name?.trim() || 'A student';
      const title = sub.assignment_title ?? sub.challenge_title ?? 'Assignment';
      events.push({ id: `submission:${sub.id}`, kind: 'info', source: student, title: 'New student submission', summary: `${title} · ${room.name} · awaiting review`, at: sub.submitted_at, timeLabel: null, historic: false,
        details: [{ label: 'Student', value: student }, { label: 'Assignment', value: title }, { label: 'Class', value: room.name }, ...(sub.submitted_at ? [{ label: 'Submitted', value: day(sub.submitted_at) }] : []), { label: 'Status', value: 'Awaiting assessment' }],
        cta: { label: 'Review submissions', to: `/teacher/submissions?classroomId=${room.id}` } });
    }
  });
  events.sort((a, b) => (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0));
  return { events: events.slice(0, 40), emptyText: 'No submissions are waiting for your review.' };
}
