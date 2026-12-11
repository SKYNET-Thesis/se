// @vitest-environment node
import { describe, expect, it } from 'vitest';
// The REAL server reader behind POST .../import/parse-file: proves the generated files are accepted exactly as an uploaded template would be.
import { parseXlsx, readImportTable, toCsv } from '../../../../services/education-api/src/modules/learning/question-import';
import { readSchoolCsv } from './schoolImport';
import { buildResultsXlsx, buildStudentOnboardingXlsx, buildTemplateXlsx, templateRows } from './studentImportExport';

describe('xlsx files are readable by the server importer', () => {
  it('template round-trips to the same table and passes the student CSV validation', () => {
    const table = parseXlsx(Buffer.from(buildTemplateXlsx('students')), { rejectFormulas: true });
    expect(table).toEqual(templateRows('students'));
    const file = readSchoolCsv('students', toCsv(table));
    expect(file.ok).toBe(true);
  });
  it('formula-looking values and a password starting with "-" read back verbatim, never rejected as formulas', () => {
    const out = parseXlsx(Buffer.from(buildResultsXlsx({ schoolCode: 'S', results: [{ row: 2, name: '=1+1', studentCode: '-x', temporaryPassword: '-pw+', status: 'created' }] } as any)), { rejectFormulas: true });
    expect(out[1]).toEqual(['1', '=1+1', 'S', '-x', '', '-pw+', 'Created', '']);
    const onboarding = parseXlsx(Buffer.from(buildStudentOnboardingXlsx({ schoolCode: 'S', results: [{ row: 2, name: '=1+1', studentCode: '-x', temporaryPassword: '-pw+', status: 'created' }] }, { origin: 'https://x.test', timeZone: 'UTC' })), { rejectFormulas: true });
    expect(onboarding[1].filter(Boolean)).toEqual(['=1+1', 'S', '-x', 'Temporary password', '-pw+', 'Sign in at https://x.test with School Code + Student Code + this password, then set a new password.', 'Created']);
    expect(readImportTable('x.xlsx', Buffer.from(buildTemplateXlsx('students')), { rejectFormulas: true })).toBeTruthy();
  });
});
