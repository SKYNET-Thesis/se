import type { ApiSymbolicEvaluation, CoursePathResponse } from '../lib/api';

/** Result wording derived from the persisted evaluation. `targetLabel` is set only for a real reach-target task. */
export function resultCopy(evaluation: Pick<ApiSymbolicEvaluation, 'ruleResults' | 'metrics'>, taskName: string | null, targetLabel: string | null) {
  const total = evaluation.metrics?.ruleCount ?? evaluation.ruleResults.length;
  const passedCount = evaluation.metrics?.passedRuleCount ?? evaluation.ruleResults.filter((rule) => rule.passed).length;
  const forTask = taskName ? ` for “${taskName}”` : '';
  const checks = total > 0 ? `${passedCount} of ${total} checks passed${forTask}.` : `The program was checked${forTask}.`;
  const has = (...types: string[]) => evaluation.ruleResults.some((rule) => types.includes(rule.type));
  const hint = has('object_in_target_zone')
    ? 'Review your grasp, transport, and release in the target zone, then try again.'
    : has('object_grasped', 'object_lifted', 'object_released')
    ? 'Review your approach and gripper blocks, then try again.'
    : targetLabel
    ? 'Review your Move to Position block and try again.'
    : 'Review the checks below, then try again.';
  return {
    success: targetLabel ? `${targetLabel} reached successfully.` : checks,
    failure: targetLabel ? `The robot did not reach ${targetLabel}.` : 'The robot program did not pass every check.',
    checks,
    hint,
  };
}

/** For views that only have the evaluation: a target-match rule is what makes a task a reach-target task. */
export function reachTargetLabel(ruleResults: ApiSymbolicEvaluation['ruleResults']): string | null {
  return ruleResults.some((rule) => rule.type === 'preview_target_match') ? 'Target A' : null;
}

/** Which kind of simulator evidence the checked rules describe. */
export function evidenceKind(ruleResults: ApiSymbolicEvaluation['ruleResults']): 'target_zone' | 'manipulation' | 'target' | 'general' {
  const has = (...types: string[]) => ruleResults.some((rule) => types.includes(rule.type));
  if (has('object_in_target_zone')) return 'target_zone';
  if (has('object_grasped', 'object_lifted', 'object_released')) return 'manipulation';
  return reachTargetLabel(ruleResults) ? 'target' : 'general';
}

const OPEN_STATUSES = ['available', 'current', 'in_progress'];

/** What the server's course path says about this module and the one that follows it in the same course. */
export function moduleProgressAfterRun(path: CoursePathResponse, lessonId: string) {
  const current = path.lessons.find((lesson) => lesson.id === lessonId);
  if (!current) return null;
  const completed = current.status === 'completed';
  const next = path.lessons.filter((lesson) => lesson.ordinal > current.ordinal).sort((a, b) => a.ordinal - b.ordinal)[0];
  const open = completed && next && OPEN_STATUSES.includes(next.status) ? next : null;
  return { completed, title: current.title, nextId: open?.id ?? null, nextTitle: open?.title ?? null };
}
