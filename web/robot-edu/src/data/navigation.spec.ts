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

  it('removes non-learning Student and Instructor destinations while retaining the read-only model catalogue', () => {
    const targets = (role: keyof typeof navigationByRole) => navigationByRole[role].flatMap(section => section.items).map(entry => entry.to);
    expect(targets('student')).not.toContain('/catalog');
    for (const role of ['student', 'teacher', 'teaching_assistant'] as const) for (const to of ['/lab', '/ai-registry', '/teacher/vla-prompt']) expect(targets(role)).not.toContain(to);
    for (const role of ['admin', 'school_admin'] as const) expect(targets(role)).not.toContain('/lab');
    expect(targets('teacher')).toContain('/teacher/ai-models');
    for (const route of ['/lab', '/ai-registry', '/teacher/vla-prompt', '/teacher/ai-models']) expect(matchesRoute(route)).toBe(true);
  });

  it('keeps School Admin Learning to Courses and Offerings, while Instructors keep Quizzes', () => {
    const learning = navigationByRole.school_admin.find(section => section.title === 'Learning');
    expect(learning?.items.map(entry => entry.to)).toEqual(['/school/courses', '/school/offerings']);
    expect(navigationByRole.teacher.flatMap(section => section.items.map(entry => entry.to))).toContain('/teacher/quizzes');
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

  it('does not expose the legacy AI registry in role menus', () => {
    const has = (role: keyof typeof navigationByRole) => navigationByRole[role].flatMap(section => section.items).some(item => item.to === '/ai-registry');
    expect([has('admin'), has('student'), has('teacher'), has('school_admin'), has('teaching_assistant')]).toEqual([false, false, false, false, false]);
    expect(matchesRoute('/ai-registry')).toBe(true);
  });
});
