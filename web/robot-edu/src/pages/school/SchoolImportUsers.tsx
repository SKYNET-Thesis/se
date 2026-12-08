import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CopyIcon, DownloadIcon, FileUpIcon, Loader2Icon, SearchIcon, ShieldAlertIcon } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { COPY_PASSWORD_DONE, COPY_PASSWORD_FAILED, COPY_PASSWORD_LABEL, copyTemporaryPassword } from '../../lib/temporaryPassword';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { useNavigate } from 'react-router-dom';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useRole } from '../../contexts/RoleContext';
import { educationAdminApi, type ApiSchoolImportResult } from '../../lib/api';
import { importInvalidations } from '../../queries/schoolAdminQueries';
import { importResultView } from '../../utils/importResult';
import { buildResultsXlsx, buildTemplateXlsx, downloadBytes, resultsFilename, templateFilename } from '../../utils/studentImportExport';
import { filterImportRows, importSummary, markExistingStudents, parseSchoolCsv, rowStatus, template, type ImportKind, type ImportRow, type ImportStatus } from '../../utils/schoolImport';

const PAGE_SIZE = 10;
const dash = (value?: string) => value || '—';

/** `organizationId` is supplied by the System Administrator page (the target school); a School Administrator always imports into their own organization. */
export function SchoolImportUsers({ organizationId: targetOrganizationId, studentsOnly = false, heading }: { organizationId?: string; studentsOnly?: boolean; heading?: string } = {}) {
  const navigate = useNavigate(); const { session } = useSupabaseSession(); const { memberships } = useRole(); const queryClient = useQueryClient(); const token = session?.access_token ?? '';
  const [kind, setKind] = useState<ImportKind>(studentsOnly ? 'students' : 'teachers');
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [filter, setFilter] = useState<'All' | ImportStatus>('All');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const organizationId = targetOrganizationId ?? (memberships.find(item => item.roleCode === 'school_admin' && item.status === 'active')?.organizationId ?? '');
  const [provisioning, setProvisioning] = useState(false);
  const [readyOnlyConfirmOpen, setReadyOnlyConfirmOpen] = useState(false);
  const [result, setResult] = useState<ApiSchoolImportResult | null>(null);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [codeCheckFailed, setCodeCheckFailed] = useState(false);
  // Only the latest chosen file may update the preview.
  const uploadSequence = useRef(0);
  const summary = useMemo(() => importSummary(rows), [rows]);
  const filteredRows = useMemo(() => filterImportRows(rows, filter, query), [rows, filter, query]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const visibleRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const noun = kind === 'students' ? 'student' : 'teacher';
  useEffect(() => {
    if (reviewOpen) return;
    setResult(current => current ? { ...current, results: current.results.map(item => ({ ...item, setupCode: undefined, temporaryPassword: undefined })) } : null);
    setCopyError(null);
    setCopySuccess(null);
  }, [reviewOpen]);
  const resetReviewControls = () => { setFilter('All'); setQuery(''); setPage(1); };
  const switchKind = (next: ImportKind) => { uploadSequence.current++; setCodeCheckFailed(false); setKind(next); setRows([]); setFileName(''); setResult(null); setProvisionError(null); setReviewOpen(false); resetReviewControls(); };
  const chooseAnother = () => { uploadSequence.current++; setCodeCheckFailed(false); setRows([]); setFileName(''); setResult(null); setProvisionError(null); setReviewOpen(false); resetReviewControls(); if (fileRef.current) fileRef.current.value = ''; };
  const upload = async (file: File) => {
    // Taken before any await, so the file chosen last wins however long reading or checking takes.
    const sequence = ++uploadSequence.current;
    setCodeCheckFailed(false);
    setFileName(file.name); setResult(null); setProvisionError(null); resetReviewControls();
    try {
      // .xlsx is read on the server (bounded reader, no formulas); .csv is read locally. Both end up in the same review and validation.
      const text = file.name.toLowerCase().endsWith('.xlsx') ? (await educationAdminApi.parseImportFile(organizationId, token, file)).csv : await file.text();
      if (sequence !== uploadSequence.current) return;
      let parsed = parseSchoolCsv(kind, text);
      const codes = kind === 'students' ? parsed.filter(row => row.errors.length === 0 && row.studentCode).map(row => row.studentCode!) : [];
      if (codes.length && organizationId) {
        try { parsed = markExistingStudents(parsed, (await educationAdminApi.existingStudentCodes(organizationId, token, codes)).existing); }
        catch { if (sequence === uploadSequence.current) setCodeCheckFailed(true); }
        if (sequence !== uploadSequence.current) return;
      }
      setRows(parsed);
    } catch (error) { if (sequence !== uploadSequence.current) return; setRows([{ row: 1, firstName: '', lastName: '', fullName: '', email: '', errors: [error instanceof Error ? error.message : 'The file could not be read.'] }]); }
    setReviewOpen(true);
  };
  const downloadXlsxTemplate = () => downloadBytes(buildTemplateXlsx(kind), templateFilename(kind));
  const downloadResultsXlsx = () => { if (result) downloadBytes(buildResultsXlsx(result, new Map(rows.map(row => [row.row, row.email]))), resultsFilename()); };
  const download = () => { const link = document.createElement('a'); const url = URL.createObjectURL(new Blob([template(kind)], { type: 'text/csv' })); link.href = url; link.download = `vista-${kind}-template.csv`; link.click(); URL.revokeObjectURL(url); };
  const updateFilter = (next: 'All' | ImportStatus) => { setFilter(next); setPage(1); };
  const updateQuery = (next: string) => { setQuery(next); setPage(1); };
  const importing = useRef(false);
  const submitImport = async (targetRows = rows) => { if (!organizationId || !targetRows.length || importing.current) return; importing.current = true; setProvisioning(true); setProvisionError(null); try { const next=await educationAdminApi.importUsers(organizationId, token, { kind, rows: targetRows.map(row => ({ firstName:row.firstName,lastName:row.lastName,email:row.email||undefined,employeeCode:row.employeeCode,studentCode:row.studentCode,gradeLevel:row.gradeLevel,guardianEmail:row.guardianEmail||undefined })) });setResult(next);if(next.created+next.unchanged>0)await Promise.all(importInvalidations(organizationId).map(queryKey=>queryClient.invalidateQueries({queryKey}))); } catch { setProvisionError('The import could not be completed. Your file is still loaded, so you can try again. Accounts created before the interruption are listed as existing and are not duplicated; use Reissue temporary password for them if a student needs a new one.'); } finally { importing.current = false; setProvisioning(false); } };
  const retryFailed = () => { const failedRows = new Set(result?.results.filter(item => item.status === 'failed').map(item => item.row) ?? []); setResult(null); void submitImport(rows.filter(row => failedRows.has(row.row))); };
  const resultView = result ? importResultView(result) : null;
  const setupCodeResults = result?.results.filter(item => item.setupCode) ?? [];
  const temporaryCredentialResults = result?.results.filter(item => item.status === 'created' && item.temporaryPassword) ?? [];
  const pendingProvisioningResults = result?.results.filter(item => item.credentialProvisioningPending) ?? [];
  const copyText = async (text: string) => {
    setCopyError(null);
    setCopySuccess(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopySuccess('Setup codes copied. Share each line only with its matching student.');
    } catch {
      setCopyError('The clipboard is not available. Select the text and copy it manually.');
    }
  };
  const copyPassword = async (password: string) => {
    setCopyError(null);
    setCopySuccess(null);
    if (await copyTemporaryPassword(password) === 'copied') setCopySuccess(COPY_PASSWORD_DONE); else setCopyError(COPY_PASSWORD_FAILED);
  };
  const copyAllSetupCodes = () => {
    const lines = [...setupCodeResults.map(item => `${item.name || `Row ${item.row}`} | student code: ${item.studentCode || '—'} | school code: ${result?.schoolCode || '—'} | setup code: ${item.setupCode}`)];
    void copyText(lines.join('\n'));
  };

  return <main className="mx-auto max-w-6xl px-5 py-8">
    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">School administration</p>
    <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">{heading ?? 'Import users'}</h1>
    <p className="mt-2 max-w-2xl text-ink-muted">Download the template, upload a .csv or .xlsx file (formulas are never evaluated), then review every record before accounts are created.</p>
    <div className="mt-7 flex gap-2 border-b border-line" role="tablist" aria-label="Import type">
      {((studentsOnly ? ['students'] : ['teachers', 'students']) as ImportKind[]).map(item => <button key={item} type="button" role="tab" aria-selected={kind === item} onClick={() => switchKind(item)} className={kind === item ? 'border-b-2 border-accent px-4 py-3 text-sm font-semibold text-accent' : 'px-4 py-3 text-sm font-medium text-ink-muted hover:text-ink'}>{item === 'teachers' ? 'Teachers' : 'Students'}</button>)}
    </div>
    <p className="mt-4 text-sm text-ink-muted">{kind === 'students' ? 'Student email is optional. When temporary-password rollout is enabled, new accounts receive a one-time password; legacy pending accounts retain Setup Code activation.' : 'Teacher email and employee code are required.'}</p>
    <section className="mt-6 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={download} icon={<DownloadIcon className="h-4 w-4" />}>Download {noun} template (.csv)</Button>
        <Button variant="secondary" onClick={downloadXlsxTemplate} icon={<DownloadIcon className="h-4 w-4" />}>Download {noun} template (.xlsx)</Button>
        <input ref={fileRef} className="hidden" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Upload CSV or XLSX" onChange={event => { const next = event.target.files?.[0]; if (next) void upload(next); }} />
        <Button onClick={() => fileRef.current?.click()} disabled={provisioning} icon={<FileUpIcon className="h-4 w-4" />}>{fileName ? 'Choose another file' : 'Upload CSV or XLSX'}</Button>
      </div>
      {rows.length > 0 && <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-line pt-5">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Uploaded file</p><p className="mt-1 font-medium text-ink">{fileName}</p></div>
        <div className="flex flex-wrap gap-4 text-sm"><Metric label="Records" value={summary.Records} /><Metric label="Ready" value={summary.Ready} tone="text-ok" /><Metric label="Duplicate" value={summary.Duplicate} tone="text-warn" /><Metric label="Needs review" value={summary['Needs review']} tone="text-danger" /></div>
        <div className="flex gap-2"><Button variant="secondary" onClick={() => setReviewOpen(true)}>Review data</Button><Button variant="ghost" onClick={chooseAnother} disabled={provisioning}>Choose another file</Button></div>
      </div>}
    </section>
    <Dialog open={reviewOpen} onClose={() => { if (!provisioning) setReviewOpen(false); }} size="xl" title={`Review ${noun} import`} description={<><span>Review and validate {summary.Records} {noun} records before importing them.</span><span className="mt-1 block text-xs">{fileName}</span></>} footer={result && resultView ? resultView.tone === 'failed' ? <><Button variant="secondary" onClick={retryFailed}>Try again</Button><Button onClick={() => setReviewOpen(false)}>Close</Button></> : <><p className="mr-auto self-center text-xs text-ink-muted">{resultView.persistence ? 'All records were saved successfully.' : 'Some records were saved successfully.'}</p>{result.failed > 0 && <Button variant="secondary" onClick={retryFailed}>Retry failed</Button>}<Button variant="secondary" onClick={() => navigate('/school/users')}>View users</Button><Button onClick={() => setReviewOpen(false)}>Done</Button></> : <><p className="mr-auto self-center text-xs text-ink-muted">Ready means the row passed validation. No account has been created yet.</p><Button variant="secondary" onClick={() => setReviewOpen(false)} disabled={provisioning}>Cancel</Button>{summary.Ready > 0 && summary.Ready !== rows.length ? <Button variant="secondary" onClick={() => setReadyOnlyConfirmOpen(true)} loading={provisioning} disabled={!organizationId}>Import {summary.Ready} ready only</Button> : null}<Button onClick={() => void submitImport()} loading={provisioning} disabled={!organizationId || rows.length === 0 || summary.Ready !== rows.length}>Confirm import</Button></>}>
      <div className="space-y-5">
        {provisioning && <div role="status" aria-live="polite" aria-busy="true" data-testid="import-progress" className="flex items-start gap-3 rounded-md border border-accent/30 bg-accent-soft px-4 py-3 text-sm text-ink"><Loader2Icon className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-accent" aria-hidden /><div><p className="font-semibold">Importing the {noun} list…</p><p className="mt-0.5 text-ink-muted">Accounts are being created. This can take a minute for a long list. Keep this window open and do not submit again.</p></div></div>}
        {codeCheckFailed && <p role="alert" className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">Student codes could not be checked against the school. Existing students may show as Ready; the import leaves them unchanged.</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Metric label="Records" value={summary.Records} /><Metric label="Ready" value={summary.Ready} tone="text-ok" /><Metric label="Duplicate" value={summary.Duplicate} tone="text-warn" /><Metric label="Needs review" value={summary['Needs review']} tone="text-danger" /></div>
        <div className="flex flex-col justify-between gap-3 border-y border-line py-3 lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-1" aria-label="Import row filters">{(['All', 'Ready', 'Duplicate', 'Needs review'] as const).map(item => <button key={item} type="button" onClick={() => updateFilter(item)} className={filter === item ? 'rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white' : 'rounded-md px-3 py-1.5 text-sm text-ink-muted hover:bg-sunken'}>{item} {item === 'All' ? summary.Records : summary[item]}</button>)}</div>
          <label className="flex h-9 max-w-sm items-center gap-2 rounded-md border border-line-input bg-surface px-3 text-sm text-ink-muted"><SearchIcon className="h-4 w-4" /><span className="sr-only">Search import rows</span><input value={query} onChange={event => updateQuery(event.target.value)} className="w-full bg-transparent outline-none" placeholder={kind === 'students' ? 'Search name, student code or email' : 'Search name, employee code or email'} /></label>
        </div>
        <div className="overflow-x-auto rounded-lg border border-line"><table className="w-full min-w-[1000px] text-left text-sm"><thead className="sticky top-0 bg-sunken text-xs uppercase tracking-wide text-ink-muted"><tr><th className="px-3 py-3">Row</th><th className="px-3 py-3">{kind === 'students' ? 'Student' : 'Teacher'}</th>{kind === 'students' ? <><th className="px-3 py-3">Student code</th><th className="px-3 py-3">Grade</th><th className="px-3 py-3">Email</th><th className="px-3 py-3">Guardian email</th></> : <><th className="px-3 py-3">Employee code</th><th className="px-3 py-3">Email</th></>}<th className="px-3 py-3">Status</th><th className="px-3 py-3">Issue</th></tr></thead><tbody>{visibleRows.map(row => <ImportTableRow key={row.row} row={row} kind={kind} />)}{visibleRows.length === 0 && <tr><td colSpan={kind === 'students' ? 8 : 6} className="px-3 py-10 text-center text-ink-muted">No records match this filter.</td></tr>}</tbody></table></div>
        <div className="flex items-center justify-end gap-3 text-sm"><Button variant="secondary" size="sm" disabled={page === 1} onClick={() => setPage(current => current - 1)}>Previous</Button><span className="text-ink-muted">Page {page} of {pageCount}</span><Button variant="secondary" size="sm" disabled={page === pageCount} onClick={() => setPage(current => current + 1)}>Next</Button></div>
        {provisionError && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{provisionError}</p>}
        {result?.schoolCode && kind === 'students' && <div className="rounded-md border border-line bg-sunken px-4 py-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">School code</p><p className="mt-1 font-mono text-lg font-semibold text-ink">{result.schoolCode}</p><p className="mt-1 text-xs text-ink-muted">Share this with students along with their student code.</p></div>}
        {result && kind === 'students' && result.created + result.unchanged > 0 && <div className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-4 py-3"><Button size="sm" variant="secondary" icon={<DownloadIcon className="h-4 w-4" />} onClick={downloadResultsXlsx}>Export Account List</Button><p className="text-xs text-ink-muted">{temporaryCredentialResults.length > 0 ? 'Excel file (.xlsx) built in your browser from this import only: No., full name, school code, student code, email, temporary password, status. It contains passwords, so store it securely, share it only with the instructor who hands out the logins, and delete it afterwards. It is not uploaded or stored, and it cannot be exported again after this result closes. Accounts that already existed are listed without a password.' : 'Excel file (.xlsx) of this import. No temporary password is available in this result (existing accounts keep their current password), so the Temporary Password column is empty. Use Reissue temporary password in the people list if a student needs a new one.'}</p></div>}
        {pendingProvisioningResults.length > 0 && <p role="status" className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">Some student accounts are still being reconciled with Supabase Auth. No credential was handed off. Retry those rows after provisioning finishes.</p>}
        {temporaryCredentialResults.length > 0 && <section className="rounded-md border border-warn/40 bg-warn-soft px-4 py-4"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold text-ink">One-time temporary credentials</h3></div><p className="mt-1 text-sm text-ink-muted">Save and share these credentials securely. They cannot be viewed again after this result closes. New students must change the temporary password at first sign-in. Credentials expire at the displayed time; use Reissue from the student list if needed.</p><div className="mt-3 divide-y divide-line">{temporaryCredentialResults.map(item => <div key={`${item.row}-${item.studentCode}`} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium text-ink">{item.name || `Row ${item.row}`} · {item.status === 'created' ? 'New student' : 'Existing student'}</p><p className="font-mono text-sm text-ink-muted">{result?.schoolCode} · {item.studentCode} · {item.temporaryPassword}</p><p className="mt-1 text-xs text-ink-muted">Expires {item.temporaryPasswordExpiresAt ? new Date(item.temporaryPasswordExpiresAt).toLocaleString() : 'as configured'}</p></div><Button size="sm" variant="secondary" icon={<CopyIcon className="h-4 w-4" />} onClick={() => { void copyPassword(item.temporaryPassword ?? ''); }}>{COPY_PASSWORD_LABEL}</Button></div>)}</div></section>}
        {setupCodeResults.length > 0 && <section className="rounded-md border border-line bg-surface px-4 py-4"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold text-ink">One-time student setup codes</h3><Button size="sm" variant="secondary" icon={<CopyIcon className="h-4 w-4" />} onClick={copyAllSetupCodes}>Copy all codes</Button></div><p className="mt-1 text-sm text-ink-muted">Share each code with its student. Students use it once to set their own password; codes expire after seven days. These codes are not saved and disappear when this result closes.</p><div className="mt-3 divide-y divide-line">{setupCodeResults.map(item => <div key={`${item.row}-${item.setupCode}`} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium text-ink">{item.name || `Row ${item.row}`}</p><p className="font-mono text-sm text-ink-muted">{item.studentCode} · {item.setupCode}</p></div><Button size="sm" variant="secondary" icon={<CopyIcon className="h-4 w-4" />} onClick={() => { void copyText(item.setupCode ?? ''); }}>Copy</Button></div>)}</div></section>}
        {copyError && <p role="alert" className="text-sm text-danger">{copyError}</p>}
        {copySuccess && <p role="status" className="text-sm text-ok">{copySuccess}</p>}
        {result && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Import result totals" data-testid="import-totals"><Metric label="Total rows" value={result.processed} /><Metric label="Created" value={result.created} tone="text-ok" /><Metric label="Existing / skipped" value={result.unchanged} tone="text-warn" /><Metric label="Failed" value={result.failed} tone="text-danger" /></div>}
        {result && resultView ? <div className={resultView.tone === 'success' ? 'rounded-md bg-ok-soft px-4 py-4 text-sm text-ok' : resultView.tone === 'partial' ? 'rounded-md bg-warn-soft px-4 py-4 text-sm text-warn' : 'rounded-md bg-danger-soft px-4 py-4 text-sm text-danger'}><p className="text-base font-semibold">{resultView.title}</p><p className="mt-1">{resultView.description}</p>{resultView.tone === 'failed' && <p className="mt-1">Please try again. If the problem continues, contact your administrator.</p>}{result.failed > 0 && <div className="mt-4 space-y-2 border-t border-current/20 pt-3">{result.results.filter(item => item.status === 'failed').map(item => <div key={item.row}><p className="font-medium">{item.name || `Row ${item.row}`}{item.schoolCode || item.studentCode ? ` · ${item.schoolCode ?? item.studentCode}` : ''}</p><p className="text-xs opacity-90">{item.message || 'Could not create account. Please try again.'}</p></div>)}</div>}</div> : summary.Ready !== rows.length && <div className="flex items-center gap-2 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn"><ShieldAlertIcon className="h-4 w-4" />Resolve duplicate and review rows before importing.</div>}
      </div>
    </Dialog>
    <ConfirmDialog open={readyOnlyConfirmOpen} tone="primary" confirmLabel={`Import ${summary.Ready} ready only`}
      title={`Import only the ${summary.Ready} ready ${summary.Ready === 1 ? 'record' : 'records'}?`}
      description={`${rows.length - summary.Ready} ${rows.length - summary.Ready === 1 ? 'record has' : 'records have'} problems and will be skipped. No account is created for skipped records; fix them and import them later.`}
      onCancel={() => setReadyOnlyConfirmOpen(false)}
      onConfirm={() => { setReadyOnlyConfirmOpen(false); void submitImport(rows.filter(row => rowStatus(row) === 'Ready')); }} />
  </main>;
}
function Metric({ label, value, tone = 'text-ink' }: { label: string; value: number; tone?: string }) { return <div><p className={`text-xl font-semibold ${tone}`}>{value}</p><p className="text-xs text-ink-muted">{label}</p></div>; }
function ImportTableRow({ row, kind }: { row: ImportRow; kind: ImportKind }) {
  const status = rowStatus(row); const badge = status === 'Ready' ? 'bg-ok-soft text-ok' : status === 'Duplicate' ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger';
  return <tr className="border-t border-line align-top"><td className="px-3 py-3 text-ink-muted">{row.row}</td><td className="px-3 py-3 font-medium text-ink">{dash(row.fullName)}</td>{kind === 'students' ? <><td className="px-3 py-3">{dash(row.studentCode)}</td><td className="px-3 py-3">{dash(row.gradeLevel)}</td><td className="px-3 py-3">{dash(row.email)}</td><td className="px-3 py-3">{dash(row.guardianEmail)}</td></> : <><td className="px-3 py-3">{dash(row.employeeCode)}</td><td className="px-3 py-3">{dash(row.email)}</td></>}<td className="px-3 py-3"><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${badge}`}>{status}</span></td><td className="max-w-xs px-3 py-3 text-ink-muted">{row.errors.join(' ') || '—'}</td></tr>;
}
