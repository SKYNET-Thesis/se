import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** PR-S2 guard: no student-facing source can send a learner to VISTA Desktop (deep link, launcher, download call-to-action inside a lesson or assignment). */
const root = join(__dirname, '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const sources = walk(root).filter((p) => /\.(ts|tsx)$/.test(p) && !/\.spec\./.test(p));

describe('Student Web has no VISTA Desktop hand-off', () => {
  it('no source anywhere builds or follows a vista-lab:// deep link', () => {
    const offenders = sources.filter((p) => /vista-lab:\/\//.test(readFileSync(p, 'utf8')));
    expect(offenders.map((p) => p.replace(root, ''))).toEqual([]);
  });
  it('the Desktop launcher and its link helpers are gone', () => {
    const offenders = sources.filter((p) => /DesktopLabLauncher|desktopLabUri|requiresDesktopLab|desktopLabReturnPath/.test(readFileSync(p, 'utf8')));
    expect(offenders.map((p) => p.replace(root, ''))).toEqual([]);
  });
  it('lesson, assignment and lab pages never link to the download page', () => {
    const student = sources.filter((p) => /\/pages\/(ActivityReader|LessonViewer|Practice|PythonLab|BlocklyLab|StudentAssignmentDetail|StudentAssignments|MyLearning)\.tsx$/.test(p) || /components\/learning\//.test(p));
    expect(student.length).toBeGreaterThan(5);
    const offenders = student.filter((p) => /["'`]\/download["'`?]/.test(readFileSync(p, 'utf8')));
    expect(offenders.map((p) => p.replace(root, ''))).toEqual([]);
  });
});
