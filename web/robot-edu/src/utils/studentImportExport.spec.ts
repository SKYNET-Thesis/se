import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { buildResultsXlsx, studentResultRows, buildStudentOnboardingXlsx, buildTeacherOnboardingXlsx, buildTemplateXlsx, onboardingSummary, studentOnboardingFilename, studentOnboardingRows, teacherOnboardingFilename, teacherOnboardingRows, templateRows } from './studentImportExport';

const sheetOf = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']);
const mk = (results: any[]) => ({ schoolCode: 'SCH1', results } as any);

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
  it('has the account-list columns and one row per student', () => {
    const rows = studentResultRows(mk(five));
    expect(rows[0]).toEqual(['No.', 'Full Name', 'School Code', 'Student Code (Username)', 'Email', 'Temporary Password', 'Import Status', 'Note']);
    expect(rows).toHaveLength(6);
    expect(rows[1]).toEqual(['1', 'Student 0', 'SCH1', 'S00', '', 'Tmp-0xY', 'Created', '']);
    expect(sheetOf(buildResultsXlsx(mk(five)))).toContain('Tmp-3xY');
  });
  it('reports partial failure and duplicates without passwords for them', () => {
    const rows = studentResultRows(mk([five[0], { row: 3, name: 'Bad', studentCode: 'X', status: 'failed', message: 'grade_level is required' }, { row: 4, name: 'Dup', studentCode: 'S00', status: 'unchanged' }]));
    expect(rows[2]).toEqual(['2', 'Bad', 'SCH1', 'X', '', '', 'Failed', 'grade_level is required']);
    expect(rows[3][5]).toBe('');
    expect(rows[3][6]).toMatch(/existed/); expect(rows[3][7]).toMatch(/Reissue temporary password/);
  });
});

const options = { origin: 'https://skynex.best', timeZone: 'Asia/Ho_Chi_Minh' };
const HEADERS = ['Full Name', 'School Code', 'Student Code', 'Class', 'Login Method', 'Temporary Password', 'Setup Code', 'Expires At', 'First Login Instructions', 'Creation Status', 'Error Reason'];
const temporary = { row: 2, status: 'created', name: 'An Tran', studentCode: 'S01', temporaryPassword: 'Tmp-1xY', temporaryPasswordExpiresAt: '2030-01-01T02:30:00Z' };
const setup = { row: 3, status: 'unchanged', name: 'Binh Le', studentCode: 'S02', setupCode: 'SETUP-abc' };

describe('student onboarding file', () => {
  it('has the agreed columns in order', () => { expect(studentOnboardingRows(mk([]), options)).toEqual([HEADERS]); });

  it('writes a temporary-password row with its local expiry and sign-in instruction', () => {
    expect(studentOnboardingRows(mk([temporary]), options)[1]).toEqual(['An Tran', 'SCH1', 'S01', '', 'Temporary password', 'Tmp-1xY', '', '2030-01-01T09:30:00+07:00 (Asia/Ho_Chi_Minh)',
      'Sign in at https://skynex.best with School Code + Student Code + this password, then set a new password.', 'Created', '']);
  });

  it('writes a setup-code row and leaves the expiry empty because the API does not return one', () => {
    expect(studentOnboardingRows(mk([setup]), options)[1]).toEqual(['Binh Le', 'SCH1', 'S02', '', 'Setup code', '', 'SETUP-abc', '',
      'At https://skynex.best, choose "First time here? Set up your account", then enter School Code, Student Code and this setup code to create your password.', 'Existing student (new setup code issued)', '']);
  });

  it('keeps a failed row with its reason and never a secret', () => {
    const row = studentOnboardingRows(mk([{ row: 4, status: 'failed', name: 'Chi', studentCode: 'S03', message: 'Grade level is required.', temporaryPassword: 'LEAK', setupCode: 'LEAK' }]), options)[1];
    expect(row).toEqual(['Chi', 'SCH1', 'S03', '', '', '', '', '', '', 'Failed', 'Grade level is required.']);
  });

  it.each(['unchanged', 'existing_added'])('marks an %s student without a new credential', (status) => {
    expect(studentOnboardingRows(mk([{ row: 5, status, name: 'Dung', studentCode: 'S04' }]), options)[1]).toEqual(['Dung', 'SCH1', 'S04', '', '', '', '', '', '', 'Existing student (no new credential)', '']);
  });

  it('says when provisioning is still in progress', () => {
    const row = studentOnboardingRows(mk([{ row: 6, status: 'unchanged', name: 'E', studentCode: 'S05', credentialProvisioningPending: true }]), options)[1];
    expect(row.slice(9)).toEqual(['Provisioning in progress (no credential)', 'Retry this row shortly.']);
  });

  it('fills the class column only for a class import', () => {
    const added = { ...temporary, status: 'created_and_added' };
    expect(studentOnboardingRows(mk([added]), { ...options, className: 'Robotics 6A' })[1][3]).toBe('Robotics 6A');
    expect(studentOnboardingRows(mk([added]), { ...options, className: 'Robotics 6A' })[1][9]).toBe('Created and added');
    expect(studentOnboardingRows(mk([temporary]), options)[1][3]).toBe('');
  });

  it('keeps formula-like values as text', () => {
    const xml = sheetOf(buildStudentOnboardingXlsx(mk([{ row: 2, status: 'created', name: '=1+1', studentCode: '+x', temporaryPassword: '-x' }]), { ...options, className: '@x' }));
    expect(xml).not.toContain('<f>'); expect(xml).not.toContain('<f ');
    expect((xml.match(/t="inlineStr" s="1"/g) || []).length).toBe(4);
  });

  it('after the page wipes secrets from state the rows have none', () => {
    const rows = studentOnboardingRows(mk([{ row: 2, status: 'created', name: 'A', studentCode: 'S' }]), options);
    expect(rows[1].slice(4, 8)).toEqual(['', '', '', '']);
  });

  it('is named after the school code and time only', () => {
    expect(studentOnboardingFilename('SCH1', new Date(2030, 0, 5, 7, 4))).toBe('vista-student-onboarding-SCH1-20300105-0704.xlsx');
    expect(studentOnboardingFilename('../a b', new Date(2030, 0, 5, 7, 4))).toBe('vista-student-onboarding-ab-20300105-0704.xlsx');
    expect(studentOnboardingFilename(undefined, new Date(2030, 0, 5, 7, 4))).toBe('vista-student-onboarding-school-20300105-0704.xlsx');
  });

  it('summarises created, existing, failed and rows with login details', () => {
    expect(onboardingSummary(mk([temporary, setup, { row: 4, status: 'failed' }, { row: 5, status: 'existing_added' }]))).toEqual({ created: 1, existing: 2, failed: 1, withLogin: 2 });
  });
});

describe('student import results xlsx (account list, continued)', () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ row: i + 2, name: `Student ${i}`, schoolCode: 'SCH1', studentCode: `S0${i}`, temporaryPassword: `Tmp-${i}xY`, status: 'created' }));
  it('keeps leading zeros and Vietnamese names, adds the e-mail of the row, and never exports a password for a failed row', () => {
    const rows = studentResultRows(mk([{ row: 2, name: 'Nguyễn Thị Ánh', studentCode: '00123', temporaryPassword: 'p', status: 'created' }, { row: 3, name: 'Lỗi', studentCode: '0042', temporaryPassword: 'leak', status: 'failed', message: 'bad' }]), new Map([[2, 'anh@example.invalid']]));
    expect(rows[1]).toEqual(['1', 'Nguyễn Thị Ánh', 'SCH1', '00123', 'anh@example.invalid', 'p', 'Created', '']);
    expect(rows[2]![5]).toBe('');
    expect(sheetOf(buildResultsXlsx(mk([{ row: 2, name: 'Nguyễn Thị Ánh', studentCode: '00123', status: 'created' }])))).toContain('Nguyễn Thị Ánh');
  });
  it('after the page wipes passwords from state the export has none', () => {
    const wiped = mk(five.map(({ temporaryPassword, ...rest }) => rest));
    expect(studentResultRows(wiped).every((r, i) => i === 0 || r[5] === '')).toBe(true);
  });
});

describe('teacher onboarding file', () => {
  const teacher = (extra: Record<string, unknown>) => ({ row: 2, status: 'created', name: 'An Tran', email: 'an@school.test', employeeCode: 'T01', ...extra });

  it('has the agreed columns', () => { expect(teacherOnboardingRows(mk([]))[0]).toEqual(['Full Name', 'Email', 'Employee Code', 'Onboarding Method', 'Delivery Status', 'Next Step', 'Creation Status', 'Error Reason']); });

  it.each([
    ['sent', 'Ask the teacher to open the invitation e-mail.'],
    ['failed', 'Resend the invitation from Users.'],
    ['not_configured', 'Resend the invitation from Users.'],
    ['skipped', 'No e-mail was sent: this address already has a VISTA sign-in. Ask the teacher to sign in. If they never set a password, resend the invitation from Users.'],
  ])('maps delivery status %s to the next step', (emailStatus, nextStep) => {
    expect(teacherOnboardingRows(mk([teacher({ emailStatus })]))[1]).toEqual(['An Tran', 'an@school.test', 'T01', 'Invitation e-mail', emailStatus === 'sent' ? 'Invitation requested' : emailStatus, nextStep, 'Created', '']);
  });

  it('does not claim an invitation for a teacher who already exists, and asks to re-import a failed row', () => {
    const rows = teacherOnboardingRows(mk([teacher({ status: 'unchanged', emailStatus: 'skipped' }), teacher({ status: 'failed', emailStatus: 'failed', message: 'Too many invitations.' }), teacher({ status: 'failed', emailStatus: 'skipped', message: 'Employee code is required.' })]));
    expect(rows[1].slice(3)).toEqual(['', 'skipped', 'Already in this school. Check the account in Users.', 'Already existed (no change)', '']);
    expect(rows[2].slice(3)).toEqual(['Invitation e-mail', 'failed', 'Fix the problem, then import this row again.', 'Failed', 'Too many invitations.']);
    expect(rows[3].slice(3)).toEqual(['', 'skipped', 'Fix the problem, then import this row again.', 'Failed', 'Employee code is required.']);
  });

  it('never contains a password, token, link or setup code, whatever the response carries', () => {
    const leaky = teacher({ emailStatus: 'sent', temporaryPassword: 'PW-LEAK', setupCode: 'CODE-LEAK', token: 'TOKEN-LEAK', invitationLink: 'https://x/verify?token=LINK-LEAK' });
    const cells = teacherOnboardingRows(mk([leaky])).slice(1).flat().join('|');
    expect(cells).not.toMatch(/LEAK|https?:/);
    expect(sheetOf(buildTeacherOnboardingXlsx(mk([leaky])))).not.toContain('LEAK');
  });

  it('is named without personal data', () => { expect(teacherOnboardingFilename(new Date(2030, 0, 5, 7, 4))).toBe('vista-teacher-onboarding-20300105-0704.xlsx'); });
});
