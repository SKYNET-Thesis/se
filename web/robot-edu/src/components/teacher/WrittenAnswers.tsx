import type { ApiInstructorSubmissionDetail } from '../../lib/api';
import { formatDateTime } from '../../queries/teacherSubmissionsModel';

/** Everything the learner wrote for this submission: with the submit action, after assessment, and about a demonstration. */
function writtenAnswers(item: ApiInstructorSubmissionDetail) {
  const stored = item.submissionReflections ?? [];
  const answers: Array<{ key: string; source: string; prompt: string | null; response: string | null; createdAt: string | null }> = stored.map((entry) => ({
    key: entry.id, source: entry.experimentId ? 'Robot demonstration' : 'Written after assessment', prompt: entry.promptText, response: entry.responseText, createdAt: entry.createdAt,
  }));
  if (item.submittedReflection?.trim()) answers.push({ key: 'submitted', source: 'Written when submitting', prompt: null, response: item.submittedReflection, createdAt: item.submitted_at ?? null });
  for (const experiment of item.experiments ?? []) {
    const reflection = experiment.demonstration?.reflection;
    // demonstration reflections recorded without a submission link are only reachable through the experiment
    if (reflection && !stored.some((entry) => entry.experimentId === experiment.id)) answers.push({ key: experiment.id, source: 'Robot demonstration', prompt: reflection.prompt, response: reflection.response, createdAt: reflection.createdAt ?? null });
  }
  return answers.sort((a, b) => Date.parse(a.createdAt ?? '') - Date.parse(b.createdAt ?? ''));
}

/** The same list on both instructor review screens. */
export function WrittenAnswers({ item }: { item: ApiInstructorSubmissionDetail }) {
  const reflections = writtenAnswers(item);
  return reflections.length ? <ul className="space-y-3">{reflections.map((reflection) => <li key={reflection.key} className="min-w-0 text-sm"><p className="text-xs text-ink-subtle"><span className="font-semibold">{reflection.source}</span> · {formatDateTime(reflection.createdAt)}</p>{reflection.prompt && <p className="mt-0.5 break-words text-xs font-medium text-ink-muted">{reflection.prompt}</p>}<p className="mt-0.5 whitespace-pre-wrap break-words text-ink">{reflection.response || 'No response recorded.'}</p></li>)}</ul> : <p className="text-sm text-ink-muted">No written answers or reflections were submitted with this attempt.</p>;
}
