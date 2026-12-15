import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { instructorApi, type ApiInstructorSubmissionDetail } from '../../lib/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { StatusBadge } from '../ui/StatusBadge';
import { failed, saved, SaveNotice, type Notice } from '../ui/SaveNotice';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { formatBytes } from './submissionState';
import { AttachmentLoadError } from './AttachmentLoadError';

/**
 * Instructor view of the ATTEMPT behind a submission: which attempt this is, its attachments, and the explicit
 * release of grading/feedback to the student. Students see nothing of the assessment or feedback until this is released.
 */
export function TeacherAttemptPanel({ item, submissionId, token, onReleased }: { item: ApiInstructorSubmissionDetail; submissionId: string; token: string; onReleased: () => Promise<void> | void }) {
  const attempt = item.attempt ?? null;
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<Notice | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  const files = useQuery({ queryKey: ['teacher-attempt-files', attempt?.id], queryFn: () => instructorApi.attemptFiles(attempt!.id, token), enabled: Boolean(token && attempt?.id) });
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
  const open = async (fileId: string) => {
    try { window.open((await instructorApi.attemptFileUrl(attempt!.id, fileId, token)).url, '_blank', 'noopener'); }
    catch (error) { setMessage(failed(error, 'The file could not be opened.')); }
  };
  if (!attempt) return <section className="rounded-lg border border-line bg-surface p-5"><h2 className="text-[15px] font-semibold text-ink">Attempt</h2><p className="mt-3 text-sm text-ink-muted">This earlier submission is not linked to a specific attempt, so it cannot be released from here.</p></section>;
  const released = Boolean(attempt.gradingReleasedAt);
  return <section aria-label="Attempt and release" className="rounded-lg border border-line bg-surface p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-[15px] font-semibold text-ink">Attempt {attempt.attemptNumber}{item.origin === 'reconstructed' && <Badge tone="outline" className="ml-2 normal-case">Rebuilt from history</Badge>}</h2>
      <div className="flex items-center gap-3">
        <StatusBadge status={released ? 'released' : item.assessment ? 'gradedUnreleased' : 'none'}>{released ? `Released ${new Date(attempt.gradingReleasedAt!).toLocaleString()}` : 'Not released to student'}</StatusBadge>
        {!released && <Button size="sm" loading={release.isPending} onClick={() => setConfirming(true)}>Release grade & feedback</Button>}
        {released && !reopening && <Button size="sm" variant="secondary" onClick={() => setReopening(true)}>Reopen grading</Button>}
      </div>
    </div>
    {reopening && <div className="mt-3 space-y-2 rounded-md border border-line p-3"><label className="block text-sm font-medium text-ink">Reason for withdrawing the released grade<textarea name="reopen-reason" autoComplete="off" className="mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label><p className="text-xs text-ink-muted">The student stops seeing this grade immediately. The withdrawn grade and your reason are kept in the audit log.</p><div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => { setReopening(false); setReason(''); }}>Cancel</Button><Button size="sm" loading={reopen.isPending} disabled={reason.trim().length < 5} onClick={() => reopen.mutate()}>Withdraw release</Button></div></div>}
    <h3 className="mt-4 text-sm font-semibold text-ink">Student attachments</h3>
    {files.isLoading && <p className="mt-2 text-sm text-ink-muted">Loading attachments…</p>}
    {files.error && <AttachmentLoadError error={files.error} onRetry={() => void files.refetch()} />}
    {files.isSuccess && files.data.length === 0 && <p className="mt-2 text-sm text-ink-muted">No files were attached to this attempt.</p>}
    {files.isSuccess && files.data.length > 0 && <ul className="mt-2 divide-y divide-line border-y border-line">{files.data.map((file) => <li key={file.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="truncate font-medium text-ink">{file.original_filename} <span className="text-xs font-normal text-ink-subtle">{formatBytes(file.size_bytes)}</span></span><Button size="sm" variant="ghost" onClick={() => void open(file.id)}>Download</Button></li>)}</ul>}
    <SaveNotice notice={message} className="mt-3" />
    <ConfirmDialog open={confirming} tone="primary" title="Release grade and feedback?" description="The student will be able to see the rubric scores, overall feedback and comments for this attempt." confirmLabel="Release" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); release.mutate(); }} />
  </section>;
}
