// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolRoles } from './SchoolRoles';

const mocks = vi.hoisted(() => ({ schoolRoles: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/api')>()), educationAdminApi: { schoolRoles: mocks.schoolRoles } }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roles = [
  { code: 'developer', name: 'Developer', permissions: ['robot.control'], memberCount: 0 },
  { code: 'researcher', name: 'Researcher', permissions: ['model.use'], memberCount: 0 },
  { code: 'student', name: 'student', permissions: ['learning.work.write'], memberCount: 1 },
  { code: 'instructor', name: 'instructor', permissions: ['learning.course.author', 'learning.course.publish', 'learning.delivery.manage', 'learning.work.review', 'learning.assessment.assess', 'education.lab_session.manage'], memberCount: 3 },
  // School Admin: reviews but does not assess; manages classrooms and offerings; holds a permission the page does not know yet.
  { code: 'school_admin', name: 'school_admin', permissions: ['education.classroom.manage', 'education.classroom.members.manage', 'education.members.provision', 'education.classroom.resource.allocate', 'learning.delivery.manage', 'learning.work.review', 'education.future.permission'], memberCount: 2 },
];
let container: HTMLDivElement; let root: Root;
const render = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><SchoolRoles /></QueryClientProvider>); });
  for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const cards = () => Array.from(container.querySelectorAll<HTMLElement>('[data-testid="role-card"]'));
const card = (name: string) => { const found = cards().find((item) => item.querySelector('h2')?.textContent === name); if (!found) throw new Error(`Card ${name} not found`); return found; };
/** Text a sighted user sees by default: tooltips are `hidden` until hover/focus. */
const visibleText = (element: HTMLElement) => { const copy = element.cloneNode(true) as HTMLElement; copy.querySelectorAll('[role="tooltip"]').forEach((tip) => tip.remove()); return copy.textContent ?? ''; };
const compareRow = (task: string) => { const found = Array.from(container.querySelectorAll('tbody tr')).find((tr) => tr.querySelector('th')?.textContent === task); if (!found) throw new Error(`Row ${task} not found`); return Array.from(found.querySelectorAll('td')).map((td) => td.textContent); };

describe('SchoolRoles', () => {
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.schoolRoles.mockReset(); mocks.schoolRoles.mockResolvedValue(roles); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('shows only the three school roles, in order, without the platform-roles accordion', async () => {
    await render();
    expect(cards().map((item) => item.querySelector('h2')?.textContent)).toEqual(['School Administrator', 'Instructor', 'Student']);
    expect(container.querySelector('details')).toBeNull();
    expect(container.textContent).not.toMatch(/Developer|Researcher|Other platform roles/);
  });

  it('shows member counts, a description and capabilities in words with the scope the server enforces', async () => {
    await render();
    const admin = card('School Administrator');
    expect(admin.textContent).toContain('2 active members');
    expect(admin.textContent).toContain('Runs the school');
    for (const label of ['Create, edit, archive and reactivate classrooms', 'Create, edit and activate course offerings', 'Add or remove students and teaching staff', "Assign the school's entitled robots to classrooms", 'Create, schedule and publish assignments and quizzes in any classroom of the school']) expect(visibleText(admin)).toContain(label);
    expect(visibleText(card('Instructor'))).toContain('Create, schedule and publish assignments and quizzes in classrooms they teach');
    expect(visibleText(card('Student'))).toContain('Complete and submit assigned work in classrooms they are enrolled in');
    expect(card('Student').textContent).toContain('1 active member');
  });

  it('keeps review and grading separate so a role holding only one is not overstated', async () => {
    await render();
    const admin = visibleText(card('School Administrator'));
    expect(admin).toContain('Review student submissions and evidence');
    expect(admin).not.toContain('Grade with rubrics');
    const instructor = visibleText(card('Instructor'));
    expect(instructor).toContain('Review student submissions and evidence in classrooms they teach');
    expect(instructor).toContain('Grade with rubrics and release grades in classrooms they teach');
  });

  it('hides technical codes by default and exposes them as a hover/focus tooltip', async () => {
    await render();
    const instructor = card('Instructor');
    expect(visibleText(instructor)).not.toMatch(/learning\.(course|delivery|work|assessment)\./);
    const tips = Array.from(instructor.querySelectorAll('[data-testid="permission-code"]'));
    expect(tips.length).toBeGreaterThan(0);
    expect(tips.every((tip) => tip.classList.contains('hidden'))).toBe(true);
    expect(tips.map((tip) => tip.textContent)).toEqual(expect.arrayContaining(['learning.work.review', 'learning.assessment.assess']));
    const item = tips[0].closest('li');
    expect(item?.getAttribute('tabindex')).toBe('0');
    expect(item?.getAttribute('aria-describedby')).toBe(tips[0].id);
  });

  it('lists an unmapped permission of a school role under Other with its raw code', async () => {
    await render();
    const other = Array.from(card('School Administrator').querySelectorAll('h3')).find((h) => h.textContent === 'Other');
    expect(other?.parentElement?.textContent).toContain('education.future.permission');
  });

  it('derives the comparison from the permissions each role holds', async () => {
    await render();
    expect(compareRow('Manage course offerings')).toEqual(['Yes', 'No', 'No']);
    expect(compareRow('Publish courses')).toEqual(['No', 'Yes', 'No']);
    expect(compareRow('Review submissions')).toEqual(['Yes', 'Yes', 'No']);
    expect(compareRow('Grade and release grades')).toEqual(['No', 'Yes', 'No']);   // needs review AND assess
    expect(compareRow('Submit work')).toEqual(['No', 'No', 'Yes']);
  });

  it('shows an empty state when the school roles are missing, and a retryable error', async () => {
    mocks.schoolRoles.mockResolvedValueOnce(roles.filter((role) => role.code === 'developer'));
    await render();
    expect(container.textContent).toContain('School roles are not available');
    act(() => root.unmount()); root = createRoot(container);
    mocks.schoolRoles.mockRejectedValueOnce(new Error('Roles could not be loaded right now.'));
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Roles could not be loaded right now.');
    const retry = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Retry');
    expect(retry).toBeTruthy();
    await act(async () => { retry?.click(); });
    for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(cards()).toHaveLength(3);
  });
});
