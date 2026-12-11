import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildResultsXlsx, buildStudentOnboardingXlsx, buildTeacherOnboardingXlsx, issuedCredentials, studentOnboardingRows, studentResultRows, teacherOnboardingRows } from './studentImportExport';
import { mergeRetry } from './importResult';

// ACC1 credential policy: a password is exported only for an account the server created in THIS operation.
const sheet = (bytes: Uint8Array) => Object.entries(unzipSync(bytes)).map(([, v]) => strFromU8(v)).join('\n');
const mk = (results: any[]) => ({ schoolCode: 'SCH1', processed: results.length, created: 0, unchanged: 0, failed: 0, results } as any);
const opts = { origin: 'https://x.test', timeZone: 'UTC' };
const PW = 5; // "Temporary Password" column of the account list
const created = { row: 2, name: 'New', studentCode: 'S1', status: 'created', temporaryPassword: 'Fresh-Pw1' };

describe('credential export policy (#344 x ACC1)', () => {
  it('exports the server-issued password of a newly created student', () => {
    expect(issuedCredentials(created).password).toBe('Fresh-Pw1');
    expect(studentResultRows(mk([created]))[1][PW]).toBe('Fresh-Pw1');
    expect(studentOnboardingRows(mk([created]), opts)[1]).toContain('Fresh-Pw1');
  });
  it.each(['unchanged', 'existing_added', 'failed', 'duplicate', 'skipped', 'whatever'])('never exports a password for a %s row, even if one is present in the payload', (status) => {
    const row = { row: 2, name: 'X', studentCode: 'S2', status, temporaryPassword: 'LEAK-PW' };
    expect(issuedCredentials(row).password).toBe('');
    expect(studentResultRows(mk([row]))[1][PW]).toBe('');
    expect(studentOnboardingRows(mk([row]), opts)[1].join('|')).not.toContain('LEAK-PW');
    expect(sheet(buildResultsXlsx(mk([row])))).not.toContain('LEAK-PW');
  });
  it('a created_and_added classroom row keeps its password', () => {
    expect(issuedCredentials({ status: 'created_and_added', temporaryPassword: 'Cls-Pw' }).password).toBe('Cls-Pw');
  });
  it('a failed row never exports a setup code either', () => {
    expect(issuedCredentials({ status: 'failed', temporaryPassword: 'a', setupCode: 'b' })).toEqual({ password: '', setupCode: '' });
  });
  it('a retry that creates the student keeps the earlier credential and adds the new one', () => {
    const first = mk([{ ...created, row: 2 }, { row: 3, status: 'failed', name: 'F', studentCode: 'S3' }]);
    const merged = mergeRetry(first, mk([{ row: 3, status: 'created', name: 'F', studentCode: 'S3', temporaryPassword: 'Retry-Pw' }]));
    const rows = studentResultRows(merged);
    expect([rows[1][PW], rows[2][PW]]).toEqual(['Fresh-Pw1', 'Retry-Pw']);
  });
  it('a retry that finds the student already existing exports no password', () => {
    const first = mk([{ row: 3, status: 'failed', name: 'F', studentCode: 'S3' }]);
    const merged = mergeRetry(first, mk([{ row: 3, status: 'unchanged', name: 'F', studentCode: 'S3', temporaryPassword: 'LEAK-PW' }]));
    expect(studentResultRows(merged)[1][PW]).toBe('');
  });
  it('a new teacher gets an invitation, never a password; an existing teacher gets no instruction to sign in with one', () => {
    const rows = teacherOnboardingRows(mk([{ row: 2, status: 'created', name: 'T', email: 't@s.test', employeeCode: 'E1', emailStatus: 'sent', temporaryPassword: 'LEAK-PW', setupCode: 'LEAK-CODE' }, { row: 3, status: 'unchanged', name: 'U', email: 'u@s.test', employeeCode: 'E2', emailStatus: 'skipped', temporaryPassword: 'LEAK-PW' }]));
    expect(rows.flat().join('|')).not.toMatch(/LEAK/);
    expect(rows[2][3]).toBe('');
  });
  it('no XLSX carries a token, secret or link', () => {
    const leaky = { ...created, token: 'TOKEN-LEAK', secret: 'SECRET-LEAK', accessToken: 'ACCESS-LEAK', invitationLink: 'https://x/verify?token=LINK-LEAK' };
    for (const bytes of [buildResultsXlsx(mk([leaky])), buildStudentOnboardingXlsx(mk([leaky]), opts), buildTeacherOnboardingXlsx(mk([leaky]))]) expect(sheet(bytes)).not.toMatch(/TOKEN-LEAK|SECRET-LEAK|ACCESS-LEAK|LINK-LEAK/);
  });
  it('when the one-time credential is gone from state the file has an empty cell and never invents one', () => {
    const { temporaryPassword: _gone, ...wiped } = created;
    expect(studentResultRows(mk([wiped]))[1][PW]).toBe('');
    expect(studentOnboardingRows(mk([wiped]), opts)[1].join('|')).not.toContain('Fresh-Pw1');
  });
});
