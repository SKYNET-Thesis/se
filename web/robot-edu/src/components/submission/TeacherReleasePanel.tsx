import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { instructorApi, type ApiInstructorSubmissionDetail } from '../../lib/api';
import { Button } from '../ui/Button';
import { StatusBadge } from '../ui/StatusBadge';
import { failed, saved, SaveNotice, type Notice } from '../ui/SaveNotice';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ReviewCard } from '../teacher/EvidenceCard';

/**
 * The last grading step: the explicit release of grade and feedback to the student (and the audited way back).
 * Students see nothing of the assessment or feedback until this is released.
 */
export function TeacherReleasePanel({ item, submissionId, token, onReleased, unsavedReason = null }: { item: ApiInstructorSubmissionDetail; submissionId: string; token: string; onReleased: () => Promise<void> | void; unsavedReason?: string | null }) {
  const attempt = item.attempt ?? null;
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<Notice | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  const release = useMutation({
    mutationFn: () => instructorApi.releaseGrading(submissionId, token),
    onSuccess: async () => { setMessage(saved('Grade and feedback released to the student.')); await onReleased(); },
    onError: (error) => setMessage(failed(error, 'The grade could not be released.')),
  });
  const reopen = useMutation({
    mutationFn: () => instructorApi.reopenGrading(attempt!.id, token, reason.trim()),
    onSuccess: async () => { setReopening(false); setReason(''); setMessage(saved('Release withdrawn. The student no longer sees this grade; assess again and release the corrected grade. The change is recorded in the audit log.')); await onReleased(); },
    onError: (error) => setMessage(failed(error, 'The grade could not be reopened.')),
  });
  if (!attempt) return <ReviewCard title="Release"><p className="text-sm text-ink-muted">This earlier submission is not linked to a specific attempt, so it cannot be released from here.</p></ReviewCard>;
  const released = Boolean(attempt.gradingReleasedAt);
  // With a rubric the assessment comes first. Without one there is no assessment to save, so feedback is what gets released.
  const hasRubric = (item.rubric_criteria?.length ?? 0) > 0;
  const blocked = unsavedReason ?? (item.assessment ? null : hasRubric ? 'Save the assessment before releasing it.' : (item.feedback?.length ?? 0) > 0 ? null : 'Send feedback before releasing it.');
  return <ReviewCard title="Release" aside={<StatusBadge status={released ? 'released' : item.assessment ? 'gradedUnreleased' : 'none'}>{released ? `Released ${new Date(attempt.gradingReleasedAt!).toLocaleString()}` : 'Not released to student'}</StatusBadge>}>
    <div className="flex flex-wrap items-center gap-3">
      {!released && <Button disabled={Boolean(blocked)} aria-describedby={blocked ? 'release-blocked-reason' : undefined} loading={release.isPending} onClick={() => setConfirming(true)} variant="primary">Release grade & feedback</Button>}
      {!released && blocked && <p id="release-blocked-reason" className="text-sm text-ink-muted">{blocked}</p>}
      {released && !reopening && <Button variant="secondary" onClick={() => setReopening(true)}>Reopen grading</Button>}
    </div>
    {reopening && <div className="mt-3 space-y-2 rounded-md border border-line p-3"><label className="block text-sm font-medium text-ink">Reason for withdrawing the released grade<textarea name="reopen-reason" autoComplete="off" className="mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label><p className="text-xs text-ink-muted">The student stops seeing this grade immediately. The withdrawn grade and your reason are kept in the audit log.</p><div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => { setReopening(false); setReason(''); }}>Cancel</Button><Button size="sm" loading={reopen.isPending} disabled={reason.trim().length < 5} onClick={() => reopen.mutate()}>Withdraw release</Button></div></div>}
    <SaveNotice notice={message} className="mt-3" />
    <ConfirmDialog open={confirming} tone="primary" title="Release grade and feedback?" description="The student will be able to see the rubric scores, overall feedback and comments for this attempt." confirmLabel="Release" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); if (!blocked) release.mutate(); }} />
  </ReviewCard>;
}
