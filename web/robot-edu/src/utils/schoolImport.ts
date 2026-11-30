import { csvSyntaxMessage, readCsv } from './csv';

export type ImportKind = 'teachers' | 'students';
export type ImportStatus = 'Ready' | 'Duplicate' | 'Needs review';
export type ImportRow = { row:number; firstName:string; lastName:string; fullName:string; email:string; employeeCode?:string; studentCode?:string; gradeLevel?:string; guardianEmail?:string; errors:string[] };
const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function template(kind: ImportKind) { return kind === 'teachers' ? 'first_name,last_name,email,employee_code\nNguyen,Van A,teacher@school.edu,GV001\n' : 'first_name,last_name,student_code,grade_level,email,guardian_email\nLe,Van B,HS001,Grade 3,,parent@school.edu\n'; }
export const requiredColumns = (kind: ImportKind) => (kind === 'teachers' ? ['first_name', 'last_name', 'email', 'employee_code'] : ['first_name', 'last_name', 'student_code', 'grade_level']);

/** Message used on rows whose value count differs from the header; exported so callers can recognise them. */
export const columnCountMessage = (found: number, expected: number) => `This row has ${found} values but the header has ${expected} columns, so its values can’t be matched to columns. Check for a missing value or a comma outside quotation marks.`;

export type SchoolCsvFile =
  | { ok: true; rows: ImportRow[]; misalignedRows: number[] }
  | { ok: false; kind: 'syntax' | 'missing-columns'; message: string; columns?: string[] };

/**
 * Reads a school import file with the RFC 4180 reader (quoted values, `""`, CRLF/LF/CR, BOM, line breaks inside quotes).
 * Everything the previous comma-splitting parser accepted is still accepted the same way: empty lines are skipped,
 * rows shorter than the header are read with empty trailing values, duplicate header names resolve to the first one,
 * and rows made only of commas are kept and fail validation. What changes is the corruption case: a row with MORE values
 * than the header (for example a comma inside an unquoted name) is never mapped to columns, because its values would
 * land in the wrong fields; it carries `columnCountMessage` and is kept out of the Ready set. `row` is the position
 * among the non-empty lines plus 2 (the header is row 1), as before.
 */
export function readSchoolCsv(kind: ImportKind, source: string): SchoolCsvFile {
  const parsed = readCsv(source);
  if (!parsed.ok) return { ok: false, kind: 'syntax', message: csvSyntaxMessage(parsed.error) };
  const records = parsed.records.filter((record) => !(record.cells.length === 1 && record.cells[0] === ''));   // empty lines only, as before
  const headers = records[0]?.cells.map((value) => value.trim()) ?? [];
  const missing = requiredColumns(kind).filter((column) => !headers.includes(column));
  if (missing.length) return { ok: false, kind: 'missing-columns', columns: missing, message: `Missing required CSV columns: ${missing.join(', ')}.` };

  const emails = new Set<string>(); const codes = new Set<string>(); const misalignedRows: number[] = [];
  const rows = records.slice(1).map((record, index) => {
    const row = index + 2;
    const cells = record.cells.length > headers.length && record.cells.slice(headers.length).every((cell) => cell.trim() === '') ? record.cells.slice(0, headers.length) : record.cells;
    if (cells.length > headers.length) {
      misalignedRows.push(row);
      return { row, firstName: '', lastName: '', fullName: '', email: '', errors: [columnCountMessage(cells.length, headers.length)] } satisfies ImportRow;
    }
    const value = (header: string) => (cells[headers.indexOf(header)] ?? '').trim();
    const firstName = value('first_name'), lastName = value('last_name'), email = value('email').toLowerCase(), code = kind === 'teachers' ? value('employee_code') : value('student_code'), gradeLevel = value('grade_level'), guardianEmail = value('guardian_email').toLowerCase(), errors: string[] = [];
    if(!firstName)errors.push('First name is required.'); if(!lastName)errors.push('Last name is required.'); if(kind==='teachers'&&(!email||!valid.test(email)))errors.push('Email is required and must be valid.'); if(kind==='teachers'&&!code)errors.push('Employee code is required.'); if(kind==='students'&&!code)errors.push('Student code is required.'); if(kind==='students'&&!gradeLevel)errors.push('Grade level is required.'); if(kind==='students'&&email&&!valid.test(email))errors.push('Email is malformed.'); if(kind==='students'&&guardianEmail&&!valid.test(guardianEmail))errors.push('Guardian email is malformed.'); if(code&&codes.has(code))errors.push(`Duplicate ${kind==='teachers'?'employee':'student'} code in upload.`); if(code)codes.add(code); if(email&&emails.has(email))errors.push('Duplicate email in upload.'); if(email)emails.add(email);
    return { row, firstName, lastName, fullName: `${firstName} ${lastName}`.trim(), email, employeeCode: kind === 'teachers' ? code : undefined, studentCode: kind === 'students' ? code : undefined, gradeLevel, guardianEmail, errors } satisfies ImportRow;
  });
  return { ok: true, rows, misalignedRows };
}

/**
 * Row list for School Import (unchanged signature). A file that can't be read becomes one row carrying the reason, which
 * the review shows as "Needs review" and which blocks Confirm, as before.
 */
export function parseSchoolCsv(kind: ImportKind | string, source?: string): ImportRow[] {
  if (source === undefined) { source = kind as string; kind = 'teachers'; }
  const file = readSchoolCsv(kind as ImportKind, source);
  return file.ok ? file.rows : [{ row: 1, firstName: '', lastName: '', fullName: '', email: '', errors: [file.message] }];
}
/** Marks otherwise-valid student rows whose code the school already has (`existing` is lower case, as the API returns it). */
export function markExistingStudents(rows: ImportRow[], existing: string[]): ImportRow[] {
  const taken = new Set(existing);
  return rows.map((row) => row.errors.length === 0 && row.studentCode && taken.has(row.studentCode.trim().toLowerCase())
    ? { ...row, errors: ['Duplicate: this student code already exists in this school. To give the student a new password or code, use Teachers & students.'] }
    : row);
}
export function rowStatus(row:ImportRow):ImportStatus{return row.errors.some(error=>error.startsWith('Duplicate'))?'Duplicate':row.errors.length?'Needs review':'Ready';}
export function importSummary(rows:ImportRow[]){return rows.reduce((summary,row)=>{summary[rowStatus(row)]++;return summary;},{Records:rows.length,Ready:0,Duplicate:0,'Needs review':0} as Record<'Records'|ImportStatus,number>);}
export function filterImportRows(rows:ImportRow[],status:'All'|ImportStatus,query:string){const needle=query.trim().toLowerCase();return rows.filter(row=>(status==='All'||rowStatus(row)===status)&&(!needle||[row.fullName,row.email,row.employeeCode,row.studentCode,row.gradeLevel,row.guardianEmail].some(value=>value?.toLowerCase().includes(needle))));}
