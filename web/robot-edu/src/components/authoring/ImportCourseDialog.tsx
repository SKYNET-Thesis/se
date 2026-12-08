import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { catalogApi, userErrorMessage, type ApiCourseImportPreview, type ApiCourseImportResult } from '../../lib/api';
import { checkPackageFile } from '../../lib/courseImport';

type Props = {
  open: boolean; onClose: () => void; token: string;
  /** Schools the user may import into when they are not a System Administrator; with several, the user chooses. */
  schools: string[]; isGlobal: boolean;
  onImported: (result: ApiCourseImportResult) => void;
};
const field = 'mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink';
const COUNTS: Array<[keyof NonNullable<ApiCourseImportPreview['summary']>, string]> = [
  ['modules', 'Modules'], ['sections', 'Sections'], ['activities', 'Activities'], ['assignments', 'Assignments'], ['quizzes', 'Quizzes'], ['questions', 'Questions'],
  ['blocklyPracticals', 'Blockly practicals'], ['pythonPracticals', 'Python practicals'], ['rubricCriteria', 'Rubric criteria'], ['resources', 'Resources'], ['unresolvedReferences', 'Unresolved references'],
];

/**
 * Course Import: pick a package file → basic check → server preview (counts, warnings) → confirm → server re-validates and creates a NEW DRAFT course.
 * Nothing is published, assigned or delivered; the course opens in the Course Builder.
 */
export function ImportCourseDialog({ open, onClose, token, schools, isGlobal, onImported }: Props) {
  const [fileName, setFileName] = useState('');
  const [pkg, setPkg] = useState<Record<string, unknown> | null>(null);
  const [preview, setPreview] = useState<ApiCourseImportPreview | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const submitting = useRef(false);

  const needsSchool = !isGlobal && schools.length > 1;
  const target = needsSchool ? organizationId || undefined : !isGlobal ? schools[0] : undefined;
  const reset = () => { setFileName(''); setPkg(null); setPreview(null); setFileError(null); setTitle(''); setOrganizationId(''); setConfirmed(false); setAllowDuplicate(false); submitting.current = false; previewMutation.reset(); importMutation.reset(); };
  const close = () => { if (importMutation.isPending) return; reset(); onClose(); };

  const previewMutation = useMutation({
    mutationFn: (args: { value: Record<string, unknown>; organizationId?: string }) => catalogApi.previewCourseImport(token, { package: args.value, ...(args.organizationId ? { organizationId: args.organizationId } : {}) }),
    onSuccess: (result) => { setPreview(result); setTitle(result.summary?.title ?? ''); },
  });
  const importMutation = useMutation({
    mutationFn: () => catalogApi.importCourse(token, { package: pkg, expectedSha256: preview!.contentSha256!, ...(target ? { organizationId: target } : {}), ...(title.trim() && title.trim() !== preview!.summary?.title ? { title: title.trim() } : {}), ...(allowDuplicate ? { allowDuplicate: true } : {}) }),
    onSuccess: (result) => onImported(result),
    onSettled: () => { submitting.current = false; },
  });

  const choose = async (file: File | null) => {
    setPkg(null); setPreview(null); setFileError(null); setConfirmed(false); setAllowDuplicate(false); previewMutation.reset(); importMutation.reset();
    setFileName(file?.name ?? '');
    if (!file) return;
    const check = await checkPackageFile(file);
    if (!check.ok) { setFileError(check.message); return; }
    setPkg(check.value);
    if (!needsSchool) previewMutation.mutate({ value: check.value, organizationId: target });
  };
  const choosePreviewSchool = (id: string) => { setOrganizationId(id); if (pkg && id) { setPreview(null); previewMutation.mutate({ value: pkg, organizationId: id }); } };

  const sameContent = !!preview?.duplicates.some((d) => d.sameContent);
  const canImport = !!preview?.valid && !!preview.contentSha256 && confirmed && (!sameContent || allowDuplicate) && !!title.trim() && !importMutation.isPending && (!needsSchool || !!organizationId);
  const submit = () => { if (!canImport || submitting.current) return; submitting.current = true; importMutation.mutate(); };
  const error = fileError ?? (previewMutation.error ? userErrorMessage(previewMutation.error, 'The package could not be checked.') : null) ?? (importMutation.error ? userErrorMessage(importMutation.error, 'The course could not be imported. Nothing was created.') : null);

  return <Dialog open={open} onClose={close} title="Import course" size="lg"
    description="Choose a VISTA course package (.json, up to 1 MB). It is checked first; nothing is created until you confirm. The course is always created as a draft."
    footer={<><Button variant="secondary" onClick={close} disabled={importMutation.isPending}>Cancel</Button><Button disabled={!canImport} loading={importMutation.isPending} onClick={submit}>Import as draft</Button></>}>
    <div className="space-y-3">
      <label className="block text-sm font-medium">Package file<input className={field} type="file" accept=".json,application/json" aria-label="Course package file" onChange={(e) => void choose(e.target.files?.[0] ?? null)} disabled={importMutation.isPending} /></label>
      {needsSchool && <label className="block text-sm font-medium">School
        <select className={field} value={organizationId} aria-label="Target school" onChange={(e) => choosePreviewSchool(e.target.value)}><option value="">Choose a school…</option>{schools.map((id, i) => <option key={id} value={id}>School {i + 1} ({id.slice(0, 8)})</option>)}</select></label>}
      {previewMutation.isPending && <p className="text-sm" role="status">Checking {fileName}…</p>}
      {error && <p role="alert" className="rounded-md border border-danger/20 bg-danger-soft p-2 text-sm text-danger">{error}</p>}
      {preview && !preview.valid && <div role="alert" className="rounded-md border border-danger/20 bg-danger-soft p-3 text-sm text-danger">
        <p className="font-medium">This package cannot be imported.</p>
        <ul className="mt-1 list-disc pl-5">{preview.problems.slice(0, 12).map((p, i) => <li key={i}>{p}</li>)}</ul>
        {preview.problems.length > 12 && <p className="mt-1">…and {preview.problems.length - 12} more.</p>}
      </div>}
      {preview?.valid && preview.summary && <>
        <div className="rounded-md border border-line p-3">
          <p className="text-sm font-semibold text-ink">{preview.summary.title}</p>
          {preview.summary.description && <p className="mt-1 text-sm text-ink-muted">{preview.summary.description}</p>}
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3" aria-label="Package contents">
            {COUNTS.map(([key, label]) => <div key={key} className="flex justify-between gap-2 border-b border-line py-1"><dt className="text-ink-muted">{label}</dt><dd className="font-medium text-ink">{String(preview.summary![key] ?? 0)}</dd></div>)}
          </dl>
        </div>
        {preview.warnings.length > 0 && <div role="status" aria-label="Warnings" className="rounded-md border border-warn/30 bg-warn-soft p-3 text-sm">
          <p className="font-medium">{preview.warnings.length} warning{preview.warnings.length === 1 ? '' : 's'}</p>
          <ul className="mt-1 list-disc pl-5">{preview.warnings.slice(0, 20).map((w, i) => <li key={i}>{w.message}</li>)}</ul>
          {preview.warnings.length > 20 && <p className="mt-1">…and {preview.warnings.length - 20} more.</p>}
        </div>}
        <label className="block text-sm font-medium">Course title<input className={field} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
        {sameContent && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={allowDuplicate} onChange={(e) => setAllowDuplicate(e.target.checked)} />This exact course already exists. Create another separate copy anyway.</label>}
        <label className="flex items-start gap-2 text-sm font-medium"><input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I reviewed this preview. Create a new draft course from it. Nothing is published or assigned.</label>
      </>}
    </div>
  </Dialog>;
}
