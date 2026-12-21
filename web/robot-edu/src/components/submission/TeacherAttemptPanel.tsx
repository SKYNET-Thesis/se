import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { instructorApi, type ApiInstructorSubmissionDetail } from '../../lib/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { failed, SaveNotice, type Notice } from '../ui/SaveNotice';
import { formatBytes } from './submissionState';
import { AttachmentLoadError } from './AttachmentLoadError';

/** The files the student attached to the ATTEMPT behind a submission. Releasing the grade lives in TeacherReleasePanel. */
export function TeacherAttemptPanel({ item, token }: { item: ApiInstructorSubmissionDetail; token: string }) {
  const attempt = item.attempt ?? null;
  const [message, setMessage] = useState<Notice | null>(null);
  const files = useQuery({ queryKey: ['teacher-attempt-files', attempt?.id], queryFn: () => instructorApi.attemptFiles(attempt!.id, token), enabled: Boolean(token && attempt?.id) });
  const open = async (fileId: string) => {
    try { window.open((await instructorApi.attemptFileUrl(attempt!.id, fileId, token)).url, '_blank', 'noopener'); }
    catch (error) { setMessage(failed(error, 'The file could not be opened.')); }
  };
  return <section aria-label="Student attachments" className="rounded-lg border border-line bg-surface p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-[15px] font-semibold text-ink">Student attachments</h2>
      {item.origin === 'reconstructed' && <Badge tone="outline" className="normal-case">Rebuilt from history</Badge>}
    </div>
    {!attempt && <p className="mt-2 text-sm text-ink-muted">This earlier submission is not linked to a specific attempt, so it has no attachments.</p>}
    {files.isLoading && <p className="mt-2 text-sm text-ink-muted">Loading attachments…</p>}
    {files.error && <AttachmentLoadError error={files.error} onRetry={() => void files.refetch()} />}
    {files.isSuccess && files.data.length === 0 && <p className="mt-2 text-sm text-ink-muted">No files were attached to this attempt.</p>}
    {files.isSuccess && files.data.length > 0 && <ul className="mt-2 divide-y divide-line border-y border-line">{files.data.map((file) => <li key={file.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="truncate font-medium text-ink">{file.original_filename} <span className="text-xs font-normal text-ink-subtle">{formatBytes(file.size_bytes)}</span></span><Button size="sm" variant="ghost" onClick={() => void open(file.id)}>Download</Button></li>)}</ul>}
    <SaveNotice notice={message} className="mt-3" />
  </section>;
}
