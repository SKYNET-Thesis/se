import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { navigationByRole } from './navigation';

describe('role-based course navigation', () => {
  it('routes System Admin to the administrative course catalogue', () => {
    const item = navigationByRole.admin.flatMap(section => section.items).find(entry => entry.label === 'Course catalogue');
    expect(item?.to).toBe('/admin/courses');
  });

  it('keeps the student catalogue on the learning route', () => {
    const item = navigationByRole.student.flatMap(section => section.items).find(entry => entry.label === 'Courses');
    expect(item?.to).toBe('/courses');
  });

  it('gives teachers separate Assignment and Quiz entries', () => {
    const items = navigationByRole.teacher.flatMap(section => section.items);
    expect(items.find(entry => entry.label === 'Assignments')?.to).toBe('/teacher/assignments');
    expect(items.find(entry => entry.label === 'Quizzes')?.to).toBe('/teacher/quizzes');
  });

  it('keeps the robot and registry pages out of the Student and Instructor menus, while their routes stay for existing links', () => {
    const targets = (role: keyof typeof navigationByRole) => navigationByRole[role].flatMap(section => section.items).map(entry => entry.to);
    for (const role of ['student', 'teacher', 'teaching_assistant'] as const) for (const to of ['/lab', '/ai-registry', '/teacher/vla-prompt']) expect(targets(role)).not.toContain(to);
    for (const route of ['/lab', '/ai-registry', '/teacher/vla-prompt']) expect(matchesRoute(route)).toBe(true);
    for (const role of ['admin', 'school_admin'] as const) expect(targets(role)).toContain('/lab');
  });

  it('gives the Instructor a read-only Model Catalogue named AI Models', () => {
    expect(navigationByRole.teacher.flatMap(section => section.items).find(entry => entry.label === 'AI Models')?.to).toBe('/teacher/ai-models');
    expect(matchesRoute('/teacher/ai-models')).toBe(true);
  });

  it('gives School Admins a Quizzes entry under Learning, so classroom quiz delivery is reachable without typing a URL', () => {
    const learning = navigationByRole.school_admin.find(section => section.title === 'Learning');
    expect(learning?.items.find(entry => entry.label === 'Quizzes')?.to).toBe('/school/quizzes');
  });
});

/** Routes declared in App.tsx, as path patterns. */
const appRoutes = [...readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').matchAll(/<Route [^>]*path="([^"]+)"/g)].map(match => `/${match[1]}`);
const matchesRoute = (target: string) => appRoutes.some(pattern => new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+').replace(/\*/g, '.*')}$`).test(target.split('?')[0]));

describe('navigation integrity', () => {
  it('every navigation entry of every role leads to a declared route (no dead links)', () => {
    const dead = Object.entries(navigationByRole).flatMap(([role, sections]) => sections.flatMap(section => section.items).filter(item => item.to !== '/' && !matchesRoute(item.to)).map(item => `${role}: ${item.label} -> ${item.to}`));
    expect(dead).toEqual([]);
  });

  it('the old /digital-twin address still lands on a page (the 3D twin lives in the Robot Lab)', () => {
    expect(matchesRoute('/digital-twin')).toBe(true);
    expect(Object.values(navigationByRole).flatMap(sections => sections.flatMap(section => section.items)).some(item => item.to === '/digital-twin')).toBe(false);
  });

  it.each(['/school/quizzes', '/school/offerings', '/teacher/quizzes', '/admin/organizations', '/my-learning'])('%s is a declared route', (route) => {
    expect(matchesRoute(route)).toBe(true);
  });

  it('offers the read-only AI models & data registry menu to the System Admin only', () => {
    const has = (role: keyof typeof navigationByRole) => navigationByRole[role].flatMap(section => section.items).some(item => item.to === '/ai-registry');
    expect(has('admin')).toBe(true);
    expect(['student', 'teacher', 'school_admin', 'teaching_assistant'].map(role => has(role as keyof typeof navigationByRole))).toEqual([false, false, false, false]);
    expect(matchesRoute('/ai-registry')).toBe(true);
  });
});
