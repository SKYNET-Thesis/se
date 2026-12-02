// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '../types/user';
import { RequireRole } from '../components/auth/RequireRole';
import { AccessDenied } from './AccessDenied';
import { classroomRoleLabel, classroomStatusLabel, roleLabel } from '../lib/displayLabels';

const state = vi.hoisted(() => ({ role: 'student' as Role | null }));
vi.mock('../contexts/RoleContext', () => ({ useRole: () => ({ role: state.role, loading: false, error: null }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const render = async (path: string) => {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/school/roles" element={<RequireRole roles={['school_admin']}><h1>School roles content</h1></RequireRole>} />
          <Route path="/access-denied" element={<AccessDenied />} />
          <Route path="/" element={<h1>Dashboard</h1>} />
        </Routes>
      </MemoryRouter>,
    );
  });
};

describe('Access denied (F17)', () => {
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('keeps blocking a signed-in user with another role and explains why, without rendering the page', async () => {
    state.role = 'student';
    await render('/school/roles');
    expect(container.textContent).not.toContain('School roles content');
    expect(container.textContent).toContain("You don't have access to this page");
    expect(container.textContent).toContain('Your Student account can\'t open /school/roles');
    expect(container.textContent).toContain('You are still signed in');
    expect(container.textContent).not.toMatch(/school_admin|student\b account/);
  });

  it('offers a safe way back to the dashboard', async () => {
    state.role = 'teacher';
    await render('/school/roles');
    const link = Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'Go to dashboard');
    expect(link?.getAttribute('href')).toBe('/');
    await act(async () => { link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
    expect(container.textContent).toContain('Dashboard');
  });

  it('still lets an authorized role open the page', async () => {
    state.role = 'school_admin';
    await render('/school/roles');
    expect(container.textContent).toContain('School roles content');
  });
});

describe('display labels (F17)', () => {
  it('shows readable labels and keeps F08 terminology, without changing the stored codes', () => {
    expect(['admin', 'school_admin', 'teacher', 'teaching_assistant', 'student'].map((role) => roleLabel(role))).toEqual(['System Administrator', 'School Administrator', 'Instructor', 'Teaching assistant', 'Student']);
    expect(classroomRoleLabel('teaching_assistant')).toBe('Teaching assistant');
    expect(classroomRoleLabel('teacher')).toBe('Instructor');
    expect(classroomStatusLabel('archived')).toBe('Archived');
    expect(classroomStatusLabel('some_new_state')).toBe('Some new state');   // unknown values stay visible, just readable
    expect(roleLabel(null)).toBe('');
  });
});
