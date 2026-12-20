import { Link } from 'react-router-dom';
import type { ApiTeachingClassroom } from '../../lib/api';
import { awaitingSubmissionsPath } from '../../queries/teacherSubmissionsModel';
import { cn } from '../../utils/cn';
import { CLEAR_GHOST } from '../ui/Button';
import { LinkButton } from '../ui/LinkButton';
import { ATTENTION_TEXT } from '../ui/statusTones';

export type ReviewCount = number | 'loading' | 'error';

interface ClassroomTableProps {
  rooms: ApiTeachingClassroom[];
  /** One entry per room, same order. Without it the "To review" column is left out. */
  toReview?: ReviewCount[];
  showCode?: boolean;
}

function ToReview({ room, count }: { room: ApiTeachingClassroom; count: ReviewCount }) {
  if (count === 'loading') return <span className="text-ink-subtle">…</span>;
  if (count === 'error') return <span className="text-xs text-ink-subtle">Unavailable</span>;
  if (count === 0) return <span className="text-ink-subtle">—</span>;
  return <Link to={awaitingSubmissionsPath(room.id)} aria-label={`${count} to review in ${room.name}`} className={cn('rounded-sm px-1 py-1 font-semibold underline decoration-1 underline-offset-4 hover:decoration-2', ATTENTION_TEXT)}>{count}</Link>;
}

/** The classrooms a teacher is assigned to, one row each. */
export function ClassroomTable({ rooms, toReview, showCode = false }: ClassroomTableProps) {
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <thead className="bg-sunken text-sm text-ink-muted">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Classroom</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">Students</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">Assignments</th>
            {toReview && <th scope="col" className="px-3 py-2.5 text-right font-medium">To review</th>}
            <th scope="col" className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rooms.map((room, index) => (
            <tr key={room.id} className="hover:bg-sunken/40">
              <td className="break-words px-4 py-3">
                <p className="font-medium text-ink">{room.name}</p>
                <p className="text-xs text-ink-subtle">{showCode && room.code ? `${room.organization_name} · ${room.code}` : room.organization_name}</p>
              </td>
              <td className="px-3 py-3 text-right tabular-nums text-ink-muted">{room.student_count}</td>
              <td className="px-3 py-3 text-right tabular-nums text-ink-muted">{room.assignment_count}</td>
              {toReview && <td className="px-3 py-3 text-right tabular-nums"><ToReview room={room} count={toReview[index]} /></td>}
              <td className="px-3 py-3 text-right"><LinkButton to={`/teacher/classes/${room.id}`} size="sm" variant="ghost" className={CLEAR_GHOST} aria-label={`Open ${room.name}`}>Open</LinkButton></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
