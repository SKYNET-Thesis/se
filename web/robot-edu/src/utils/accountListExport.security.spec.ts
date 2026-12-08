// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
// The REAL server-side xlsx reader (a compatible third-party-free reader that rejects formulas): the exported file must read back verbatim through it.
import { parseXlsx } from '../../../../services/education-api/src/modules/learning/question-import';
import { buildResultsXlsx, studentResultRows } from './studentImportExport';

// Synthetic fixture only: no real account, no real credential.
const result = {
  processed: 6, created: 3, unchanged: 1, failed: 2, schoolCode: 'VISTA01',
  results: [
    { row: 2, status: 'created', name: 'Nguyễn Thị Ánh', studentCode: '00123', temporaryPassword: 'Aa1_synthetic', temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
    { row: 3, status: 'created', name: '=HYPERLINK("http://x.invalid","click")', studentCode: '@SUM(1+1)', temporaryPassword: '-dash+pw', temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
    { row: 4, status: 'created', name: '+cmd|calc', studentCode: '-0042', temporaryPassword: '=1+1', temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
    // An existing account must never carry a password into the file, even if a value were present in memory.
    { row: 5, status: 'unchanged', name: 'Trần Cũ', studentCode: '00001', temporaryPassword: 'OLD-PASSWORD-MUST-NOT-LEAK' },
    { row: 6, status: 'failed', name: 'Lê Lỗi', studentCode: '00002', temporaryPassword: 'FAILED-PASSWORD-MUST-NOT-LEAK', message: 'Student code already exists.' },
    { row: 7, status: 'failed', name: '\t=1', studentCode: '0003', code: 'VALIDATION_ERROR' },
  ],
} as never;
const emails = new Map([[2, 'anh.nguyen@example.invalid'], [3, '=evil@example.invalid'], [4, '+x@example.invalid']]);

describe('Account List .xlsx security and fidelity', () => {
  const bytes = buildResultsXlsx(result, emails);
  const table = parseXlsx(Buffer.from(bytes), { rejectFormulas: true });
  const files = unzipSync(bytes); const xml = strFromU8(files['xl/worksheets/sheet1.xml']!);

  it('reads back verbatim through the real reader: UTF-8 Vietnamese, leading zeros, e-mail and password', () => {
    expect(table[0]).toEqual(['No.', 'Full Name', 'School Code', 'Student Code (Username)', 'Email', 'Temporary Password', 'Import Status', 'Note']);
    expect(table[1]).toEqual(['1', 'Nguyễn Thị Ánh', 'VISTA01', '00123', 'anh.nguyen@example.invalid', 'Aa1_synthetic', 'Created', '']);
    expect(table[1]![3]).toBe('00123'); // not 123
  });
  it('values that start with = + - @ stay text, unchanged, with no formula anywhere', () => {
    expect(table[2]).toEqual(['2', '=HYPERLINK("http://x.invalid","click")', 'VISTA01', '@SUM(1+1)', '=evil@example.invalid', '-dash+pw', 'Created', '']);
    expect(table[3]![1]).toBe('+cmd|calc'); expect(table[3]![3]).toBe('-0042'); expect(table[3]![5]).toBe('=1+1');
    expect(xml).not.toMatch(/<f[ >]/); expect(xml).not.toContain('t="str"');
    const cells = [...xml.matchAll(/<c r="([A-Z]+\d+)" t="inlineStr" s="(\d)"><is><t[^>]*>([^<]*)<\/t>/g)];
    expect(cells.length).toBe(8 * 7);
    for (const [, , style, text] of cells) if (/^[=+\-@\t\r]/.test(text!.replace(/&[a-z]+;/g, '&'))) expect(style).toBe('1'); // text style with quotePrefix
  });
  it('EXISTING rows have no password, FAILED rows have no password, and no old or failed password appears anywhere in the file', () => {
    expect(table[4]![5]).toBe(''); expect(table[4]![6]).toBe('Already existed (no change)'); expect(table[4]![7]).toMatch(/Reissue temporary password/);
    expect(table[5]![5]).toBe(''); expect(table[5]![6]).toBe('Failed'); expect(table[5]![7]).toBe('Student code already exists.');
    expect(table[6]![5]).toBe('');
    const everything = Object.values(files).map((f) => strFromU8(f)).join('\n');
    expect(everything).not.toContain('OLD-PASSWORD-MUST-NOT-LEAK'); expect(everything).not.toContain('FAILED-PASSWORD-MUST-NOT-LEAK');
  });
  it('is only the current import: no more rows than results, numbered 1..n, and no metadata with credentials', () => {
    expect(table).toHaveLength(7); expect(table.slice(1).map((r) => r[0])).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(studentResultRows(result).flat().filter((v) => /MUST-NOT-LEAK/.test(v))).toEqual([]);
    expect(strFromU8(files['docProps/core.xml'] ?? new Uint8Array())).not.toMatch(/Aa1_synthetic|-dash\+pw/);
  });
});
