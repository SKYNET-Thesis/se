import type { ApiSchoolImportResult } from '../lib/api';
import { readCsv } from './csv';
import { template, type ImportKind } from './schoolImport';
import { buildXlsx } from './xlsx';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const RESULT_HEADERS = ['No.', 'Full Name', 'School Code', 'Student Code (Username)', 'Email', 'Temporary Password', 'Import Status', 'Note'] as const;
const STATUS_LABEL = { created: 'Created', unchanged: 'Already existed (no change)', failed: 'Failed' } as const;

/** The .xlsx template is the CSV template of the SAME import, row for row, so both always have the same columns the importer requires. */
export function templateRows(kind: ImportKind): string[][] {
  const parsed = readCsv(template(kind));
  return parsed.ok ? parsed.records.map((record) => record.cells) : [];
}
export const buildTemplateXlsx = (kind: ImportKind) => buildXlsx(templateRows(kind), { sheetName: kind === 'students' ? 'Students' : 'Teachers', columnWidths: [16, 18, 16, 14, 28, 28] });

/**
 * Result sheet of the CURRENT import only, built from the in-memory API result: no server call, no storage. A row carries a password only while the result is
 * still open (the page wipes `temporaryPassword` from state when the review dialog closes), so a closed result can never re-export credentials.
 */
export function studentResultRows(result: ApiSchoolImportResult, emails: ReadonlyMap<number, string> = new Map()): string[][] {
  return [[...RESULT_HEADERS], ...result.results.map((item, index) => {
    // A password is exported only for a row that is not failed and still carries one in this session; nothing is ever looked up or regenerated.
    const password = item.status !== 'failed' ? item.temporaryPassword || '' : '';
    const status = item.status === 'unchanged' && password ? 'Existing student (new temporary password issued)' : (STATUS_LABEL[item.status] ?? String(item.status));
    const note = item.status === 'failed' ? (item.message || item.code || 'Failed')
      : item.status === 'unchanged' && !password ? 'Existing account: no password in this file. Use "Reissue temporary password" if the student needs a new one.' : '';
    return [String(index + 1), item.name || `Row ${item.row}`, item.schoolCode || result.schoolCode || '', item.studentCode || '', emails.get(item.row) ?? '', password, status, note];
  })];
}
export const buildResultsXlsx = (result: ApiSchoolImportResult, emails?: ReadonlyMap<number, string>) => buildXlsx(studentResultRows(result, emails), { sheetName: 'Account list', columnWidths: [6, 28, 14, 24, 30, 30, 34, 56] });

/** Hands the bytes to the browser's download and releases the object URL at once; nothing is kept in storage or in the DOM. */
export function downloadBytes(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
  try { const link = document.createElement('a'); link.href = url; link.download = filename; link.rel = 'noopener'; link.click(); } finally { URL.revokeObjectURL(url); }
}
const stamp = () => new Date().toISOString().slice(0, 10);
export const resultsFilename = () => `vista-student-account-list-${stamp()}.xlsx`;
export const templateFilename = (kind: ImportKind) => `vista-${kind}-template.xlsx`;
