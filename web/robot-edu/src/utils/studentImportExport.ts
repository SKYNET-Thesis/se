import type { ApiSchoolImportResult } from '../lib/api';
import { readCsv } from './csv';
import { template, type ImportKind } from './schoolImport';
import { buildXlsx } from './xlsx';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const RESULT_HEADERS = ['Full Name', 'School Code', 'Student Code', 'Temporary Password', 'Creation Status', 'Error Reason'] as const;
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
export function studentResultRows(result: ApiSchoolImportResult): string[][] {
  return [[...RESULT_HEADERS], ...result.results.map((item) => [item.name || `Row ${item.row}`, item.schoolCode || result.schoolCode || '', item.studentCode || '', item.temporaryPassword || '', item.status === 'unchanged' && item.temporaryPassword ? 'Existing student (new temporary password issued)' : (STATUS_LABEL[item.status] ?? String(item.status)), item.status === 'failed' ? (item.message || item.code || 'Failed') : ''])];
}
export const buildResultsXlsx = (result: ApiSchoolImportResult) => buildXlsx(studentResultRows(result), { sheetName: 'Import results', columnWidths: [28, 14, 16, 30, 26, 48] });

/** Hands the bytes to the browser's download and releases the object URL at once; nothing is kept in storage or in the DOM. */
export function downloadBytes(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
  try { const link = document.createElement('a'); link.href = url; link.download = filename; link.rel = 'noopener'; link.click(); } finally { URL.revokeObjectURL(url); }
}
const stamp = () => new Date().toISOString().slice(0, 10);
export const resultsFilename = () => `vista-student-import-results-${stamp()}.xlsx`;
export const templateFilename = (kind: ImportKind) => `vista-${kind}-template.xlsx`;
