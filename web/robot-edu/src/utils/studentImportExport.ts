import type { ApiSchoolImportResult } from '../lib/api';
import { readCsv } from './csv';
import { template, type ImportKind } from './schoolImport';
import { buildXlsx } from './xlsx';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const RESULT_HEADERS = ['No.', 'Full Name', 'School Code', 'Student Code (Username)', 'Email', 'Temporary Password', 'Import Status', 'Note'] as const;
const STATUS_LABEL = { created: 'Created', unchanged: 'Already existed (no change)', failed: 'Failed' } as const;


/**
 * ONE credential rule for every export (ACC1 + onboarding). Provenance is the server's own `status`: a temporary password is written only for a row the
 * server reports as CREATED in this very operation ('created', or 'created_and_added' for a class import). A password that is present on an existing,
 * duplicate, failed or retried-existing row is ignored, never copied, never looked up and never invented. A setup code is a different, single-use
 * credential that the server issues in this same operation (also for an existing student whose account is still pending setup); it is written only when present.
 */
const CREATED = new Set(['created', 'created_and_added']);
export function issuedCredentials(item: { status: string; temporaryPassword?: string; setupCode?: string }): { password: string; setupCode: string } {
  if (item.status === 'failed') return { password: '', setupCode: '' };
  const password = CREATED.has(item.status) ? item.temporaryPassword ?? '' : '';
  return { password, setupCode: password ? '' : item.setupCode ?? '' };
}

/** The .xlsx template is the CSV template of the SAME import, row for row, so both always have the same columns the importer requires. */
export function templateRows(kind: ImportKind): string[][] {
  const parsed = readCsv(template(kind));
  return parsed.ok ? parsed.records.map((record) => record.cells) : [];
}
export const buildTemplateXlsx = (kind: ImportKind) => buildXlsx(templateRows(kind), { sheetName: kind === 'students' ? 'Students' : 'Teachers', columnWidths: [16, 18, 16, 14, 28, 28] });

/**
 * One-time onboarding files, built in the browser from the in-memory result of the import that is still open: no server call, no storage.
 * A row carries a password or setup code only while the result is open (the pages wipe both when it closes), so a closed result can never re-export them.
 */
export function studentResultRows(result: ApiSchoolImportResult, emails: ReadonlyMap<number, string> = new Map()): string[][] {
  return [[...RESULT_HEADERS], ...result.results.map((item, index) => {
    // Only a row CREATED in this import carries a password: the API returns one only with status "created", and the file never infers a credential for an existing
    // or failed row, even if a value is present. Nothing is looked up or regenerated.
    const { password, setupCode } = issuedCredentials(item);
    const status = STATUS_LABEL[item.status] ?? String(item.status);
    const note = item.status === 'failed' ? (item.message || item.code || 'Failed')
      : setupCode ? `Setup code (single use): ${setupCode}`
      : item.status === 'unchanged' ? 'Existing account: no password in this file. Use "Reissue temporary password" if the student needs a new one.' : '';
    return [String(index + 1), item.name || `Row ${item.row}`, item.schoolCode || result.schoolCode || '', item.studentCode || '', emails.get(item.row) ?? '', password, status, note];
  })];
}
export const buildResultsXlsx = (result: ApiSchoolImportResult, emails?: ReadonlyMap<number, string>) => buildXlsx(studentResultRows(result, emails), { sheetName: 'Account list', columnWidths: [6, 28, 14, 24, 30, 30, 34, 56] });

export interface StudentOnboardingSource {
  schoolCode?: string;
  results: Array<{ row: number; status: 'created' | 'unchanged' | 'failed' | 'created_and_added' | 'existing_added'; name?: string; schoolCode?: string; studentCode?: string; code?: string; message?: string; temporaryPassword?: string; temporaryPasswordExpiresAt?: string; setupCode?: string; credentialProvisioningPending?: boolean }>;
}
export interface StudentOnboardingOptions { className?: string; origin?: string; timeZone?: string }

const STUDENT_HEADERS = ['Full Name', 'School Code', 'Student Code', 'Class', 'Login Method', 'Temporary Password', 'Setup Code', 'Expires At', 'First Login Instructions', 'Creation Status', 'Error Reason'];

/** `2030-01-01T09:30:00+07:00 (Asia/Ho_Chi_Minh)`: ISO date-time in the administrator's time zone, with the zone named. */
function localDateTime(iso: string | undefined, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset' }).formatToParts(date).map((part) => [part.type, part.value]));
  const offset = parts.timeZoneName.replace('GMT', '') || '+00:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset} (${timeZone})`;
}

const isNew = (status: string) => status === 'created' || status === 'created_and_added';

export function studentOnboardingRows(source: StudentOnboardingSource, { className = '', origin = window.location.origin, timeZone }: StudentOnboardingOptions = {}): string[][] {
  return [[...STUDENT_HEADERS], ...source.results.map((item) => {
    const failed = item.status === 'failed';
    const { password, setupCode } = issuedCredentials(item);
    const created = item.status === 'created_and_added' ? 'Created and added' : 'Created';
    let status = 'Existing student (no new credential)';
    let reason = '';
    if (failed) { status = 'Failed'; reason = item.message || item.code || 'Failed'; }
    else if (password) status = created;
    else if (setupCode) status = isNew(item.status) ? created : 'Existing student (new setup code issued)';
    else if (item.credentialProvisioningPending) { status = 'Provisioning in progress (no credential)'; reason = 'Retry this row shortly.'; }
    else if (isNew(item.status)) status = `${created} (no credential returned)`;
    const method = password ? 'Temporary password' : setupCode ? 'Setup code' : '';
    const instructions = password ? `Sign in at ${origin} with School Code + Student Code + this password, then set a new password.`
      : setupCode ? `At ${origin}, choose "First time here? Set up your account", then enter School Code, Student Code and this setup code to create your password.` : '';
    // The API returns an expiry for temporary passwords only; a setup-code expiry is never guessed.
    return [item.name || `Row ${item.row}`, item.schoolCode || source.schoolCode || '', item.studentCode || '', className, method, password, setupCode, password ? localDateTime(item.temporaryPasswordExpiresAt, timeZone) : '', instructions, status, reason];
  })];
}
export const buildStudentOnboardingXlsx = (source: StudentOnboardingSource, options?: StudentOnboardingOptions) =>
  buildXlsx(studentOnboardingRows(source, options), { sheetName: 'Student onboarding', columnWidths: [28, 14, 16, 20, 20, 36, 36, 44, 90, 44, 44] });

export function onboardingSummary(source: StudentOnboardingSource) {
  const count = (test: (item: StudentOnboardingSource['results'][number]) => boolean) => source.results.filter(test).length;
  return { created: count((item) => isNew(item.status)), existing: count((item) => item.status === 'unchanged' || item.status === 'existing_added'), failed: count((item) => item.status === 'failed'), withLogin: count((item) => { const c = issuedCredentials(item); return Boolean(c.password || c.setupCode); }) };
}

const TEACHER_HEADERS = ['Full Name', 'Email', 'Employee Code', 'Onboarding Method', 'Delivery Status', 'Next Step', 'Creation Status', 'Error Reason'];
const TEACHER_STATUS = { created: 'Created', unchanged: 'Already existed (no change)', failed: 'Failed' } as const;
const NEXT_STEP = {
  sent: 'Ask the teacher to open the invitation e-mail.',
  failed: 'Resend the invitation from Users.',
  not_configured: 'Resend the invitation from Users.',
  skipped: 'No e-mail was sent: this address already has a VISTA sign-in. Ask the teacher to sign in. If they never set a password, resend the invitation from Users.',
} as const;

/** Lists only the fields named here, so nothing secret in a response can reach the teacher file. Teacher imports invite by e-mail. */
export function teacherOnboardingRows(result: ApiSchoolImportResult): string[][] {
  return [[...TEACHER_HEADERS], ...result.results.map((item) => {
    const delivery = item.emailStatus ?? (item.invitationSent ? 'sent' : 'skipped');
    const attempted = item.status === 'created' || (item.status === 'failed' && delivery === 'failed');
    const nextStep = item.status === 'failed' ? 'Fix the problem, then import this row again.' : item.status === 'unchanged' ? 'Already in this school. Check the account in Users.' : NEXT_STEP[delivery];
    return [item.name || `Row ${item.row}`, item.email || '', item.employeeCode || '', attempted ? 'Invitation e-mail' : '', delivery === 'sent' ? 'Invitation requested' : delivery, nextStep, TEACHER_STATUS[item.status], item.status === 'failed' ? item.message || item.code || 'Failed' : ''];
  })];
}
export const buildTeacherOnboardingXlsx = (result: ApiSchoolImportResult) => buildXlsx(teacherOnboardingRows(result), { sheetName: 'Teacher onboarding', columnWidths: [28, 32, 18, 22, 16, 80, 28, 44] });

/** Hands the bytes to the browser's download and releases the object URL at once; nothing is kept in storage or in the DOM. */
export function downloadBytes(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
  try { const link = document.createElement('a'); link.href = url; link.download = filename; link.rel = 'noopener'; link.click(); } finally { URL.revokeObjectURL(url); }
}
const dayStamp = () => new Date().toISOString().slice(0, 10);
export const resultsFilename = () => `vista-student-account-list-${dayStamp()}.xlsx`;
const two = (value: number) => String(value).padStart(2, '0');
const stamp = (now: Date) => `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
export const studentOnboardingFilename = (schoolCode: string | undefined, now = new Date()) => `vista-student-onboarding-${(schoolCode ?? '').replace(/[^A-Za-z0-9-]/g, '') || 'school'}-${stamp(now)}.xlsx`;
export const teacherOnboardingFilename = (now = new Date()) => `vista-teacher-onboarding-${stamp(now)}.xlsx`;
export const templateFilename = (kind: ImportKind) => `vista-${kind}-template.xlsx`;
