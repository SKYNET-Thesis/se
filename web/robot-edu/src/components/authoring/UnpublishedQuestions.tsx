import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { quizAuthoringApi, type UnpublishedQuestion } from '../../lib/api';

export const unpublishedQuestionsKey = (lessonId: string) => ['quiz-authoring-unpublished', lessonId] as const;

/**
 * Draft and in-review questions of the lesson (for example imported without "Publish immediately"). Learners and the quiz
 * builder only see published questions, so the author checks each one here and publishes it through the canonical
 * review and publish steps.
 */
export function UnpublishedQuestions({ lessonId, token, onPublished }: { lessonId: string; token: string; onPublished: () => void }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: unpublishedQuestionsKey(lessonId), queryFn: () => quizAuthoringApi.unpublished(lessonId, token) });
  const publish = useMutation({
    mutationFn: async (question: UnpublishedQuestion) => {
      if (question.status === 'draft') await quizAuthoringApi.submitReview(question.versionId, token);
      await quizAuthoringApi.publishVersion(question.versionId, token);
    },
    onSuccess: () => onPublished(),
    // Refresh also after a refusal: the question may now be "in review".
    onSettled: () => queryClient.invalidateQueries({ queryKey: unpublishedQuestionsKey(lessonId) }),
  });

  if (query.isError) return <p role="alert" className="text-sm text-danger">Unpublished questions could not be loaded: {query.error instanceof Error ? query.error.message : 'Request failed.'}</p>;
  const questions = query.data ?? [];
  if (questions.length === 0) return null;
  return (
    <section aria-label="Unpublished questions" className="space-y-2 rounded-md border border-warn/40 bg-warn-soft p-3">
      <p className="text-sm font-semibold text-ink">{questions.length === 1 ? '1 question is' : `${questions.length} questions are`} not published</p>
      <p className="text-xs text-ink-muted">Check the answer before publishing. Only published questions can be added to a quiz.</p>
      {publish.error && <p role="alert" className="text-sm text-danger">{publish.error.message}</p>}
      <ul className="space-y-2">
        {questions.map((question) => (
          <li key={question.versionId} className="rounded border border-line bg-surface p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{question.stem}</p>
                <p className="text-xs text-ink-subtle">
                  {question.code} · {question.type.replace('_', ' ')} · {question.status === 'in_review' ? 'in review' : 'draft'}
                  {question.objectiveCodes.length ? ` · ${question.objectiveCodes.join(', ')}` : ' · no Learning Outcome'}
                </p>
              </div>
              <Button size="sm" variant="secondary" disabled={publish.isPending} aria-label={`Publish question ${question.code}`} onClick={() => publish.mutate(question)}>
                Publish
              </Button>
            </div>
            <ul className="mt-2 list-disc pl-5 text-sm text-ink-muted">
              {question.options.map((option) => (
                <li key={option.id} className={question.answerKey.includes(option.id) ? 'font-medium text-ink' : undefined}>
                  {option.text}{question.answerKey.includes(option.id) ? ' (correct)' : ''}
                </li>
              ))}
            </ul>
            {question.explanation && <p className="mt-1 text-xs text-ink-muted">Explanation: {question.explanation}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
