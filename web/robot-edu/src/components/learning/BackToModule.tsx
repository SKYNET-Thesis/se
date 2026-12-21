import { Link } from 'react-router-dom';
import { useModuleReturn } from '../../lib/moduleReturn';

/**
 * The Back link of an assignment page or its lab. It replaces the history entry, so the browser's Back does not reopen the workspace
 * the learner just left. `fallback` is used only when the assignment has no module to return to.
 */
export function BackToModule({ classroomAssignmentId, fallback, className }: { classroomAssignmentId: string; fallback: { to: string; label: string }; className: string }) {
  const { to, loading } = useModuleReturn(classroomAssignmentId);
  if (loading) return <span className={className} aria-busy="true">← Back</span>;
  return <Link className={className} replace={Boolean(to)} to={to ?? fallback.to}>{to ? '← Back to the module' : fallback.label}</Link>;
}
