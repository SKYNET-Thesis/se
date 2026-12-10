import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// PR-W5: Student = Web only. A source-level guard on the student-facing pages: no robot readiness/station panel, no Desktop launcher or deep link, and the only
// robot component a student page may import is the read-only result list. Instructor/Operator screens are not scanned and keep their controls.
const root = join(__dirname, '..');
const STUDENT_FILES = ['pages/ActivityReader.tsx', 'pages/Practice.tsx', 'pages/PythonLab.tsx', 'pages/BlocklyLab.tsx', 'pages/StudentAssignmentDetail.tsx', 'pages/StudentAssignments.tsx', 'pages/MyLearning.tsx', 'pages/LessonViewer.tsx', 'pages/CourseDetail.tsx'];
const read = (file: string) => { try { return readFileSync(join(root, file), 'utf8'); } catch { return null; } };
const present = STUDENT_FILES.map((f) => [f, read(f)] as const).filter((x): x is readonly [string, string] => x[1] !== null);

describe('Student Web has no robot hardware surface (W5)', () => {
  it('scans the student pages that exist', () => { expect(present.length).toBeGreaterThanOrEqual(5); });
  it.each(present)('%s has no readiness panel, Desktop launcher or deep link', (_file, source) => {
    for (const forbidden of ['RobotReadinessPanel', 'DesktopLabLauncher', 'vista-lab://', 'Authoritative Server Gates']) expect(source).not.toContain(forbidden);
  });
  it.each(present)('%s imports no instructor robot control or lab session panel', (_file, source) => {
    expect(source).not.toMatch(/import\s*\{[^}]*\b(RobotExecutionPanel|LabSessionPanel)\b[^}]*\}\s*from/);
  });
  it('the student pages that start a legacy robot run do so only behind the off-by-default rehearsal switch', () => {
    for (const [file, source] of present) {
      if (/\.(execute|startPhysical)\(/.test(source)) expect(source, file).toContain('STUDENT_PHYSICAL_RUN_UI');
    }
    expect(readFileSync(join(root, 'lib/studentPhysical.ts'), 'utf8')).toContain("VITE_LEGACY_STUDENT_PHYSICAL === 'true'");
  });
});
