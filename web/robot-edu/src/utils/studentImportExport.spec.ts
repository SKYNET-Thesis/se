import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import type { ApiSchoolImportResult } from '../lib/api';
import { buildResultsXlsx, buildTemplateXlsx, studentResultRows, templateRows } from './studentImportExport';

const sheetOf = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']);
const mk = (results: any[]): ApiSchoolImportResult => ({ schoolCode: 'SCH1', results } as any);

describe('student import template xlsx', () => {
  it('is a valid workbook whose header matches the importer columns', () => {
    const files = unzipSync(buildTemplateXlsx('students'));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']));
    expect(templateRows('students')[0]).toEqual(['first_name', 'last_name', 'student_code', 'grade_level', 'email', 'guardian_email']);
    expect(sheetOf(buildTemplateXlsx('students'))).not.toContain('<f>');
  });
  it('is deterministic', () => { expect(buildTemplateXlsx('students')).toEqual(buildTemplateXlsx('students')); });
});

describe('student import results xlsx', () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ row: i + 2, name: `Student ${i}`, schoolCode: 'SCH1', studentCode: `S0${i}`, temporaryPassword: `Tmp-${i}xY`, status: 'created' }));
  it('has the six required columns and one row per student', () => {
    const rows = studentResultRows(mk(five));
    expect(rows[0]).toEqual(['Full Name', 'School Code', 'Student Code', 'Temporary Password', 'Creation Status', 'Error Reason']);
    expect(rows).toHaveLength(6);
    expect(rows[1]).toEqual(['Student 0', 'SCH1', 'S00', 'Tmp-0xY', 'Created', '']);
    expect(sheetOf(buildResultsXlsx(mk(five)))).toContain('Tmp-3xY');
  });
  it('reports partial failure and duplicates without passwords for them', () => {
    const rows = studentResultRows(mk([five[0], { row: 3, name: 'Bad', studentCode: 'X', status: 'failed', message: 'grade_level is required' }, { row: 4, name: 'Dup', studentCode: 'S00', status: 'unchanged' }]));
    expect(rows[2]).toEqual(['Bad', 'SCH1', 'X', '', 'Failed', 'grade_level is required']);
    expect(rows[3][3]).toBe('');
    expect(rows[3][4]).toMatch(/existed/);
  });
  it('never writes a formula; risky leading characters are text with quotePrefix and unchanged value', () => {
    const xml = sheetOf(buildResultsXlsx(mk([{ row: 2, name: '=HYPERLINK("http://x","a")', studentCode: '@SUM(1)', temporaryPassword: '-abc+1', status: 'created' }, { row: 3, name: '<&>', studentCode: '+1', status: 'failed', message: '\t=1' }])));
    expect(xml).not.toContain('<f>'); expect(xml).not.toContain('<f ');
    expect(xml).toContain('-abc+1');
    expect(xml).toContain('&lt;&amp;&gt;');
    expect((xml.match(/t="inlineStr" s="1"/g) || []).length).toBe(5);
  });
  it('after the page wipes passwords from state the export has none', () => {
    const wiped = mk(five.map(({ temporaryPassword, ...rest }) => rest));
    expect(studentResultRows(wiped).every((r, i) => i === 0 || r[3] === '')).toBe(true);
  });
});
