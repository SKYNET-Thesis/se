// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClassroomTable } from './ClassroomTable';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT;
g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });

let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

const room = (id: string, name: string) => ({ id, name, code: id.toUpperCase(), status: 'active', organization_id: 'o', organization_name: 'VISTA Demo School', student_count: 12, assignment_count: 4 });
const rooms = [room('c1', 'Robotics A'), room('c2', 'Robotics B'), room('c3', 'Robotics C'), room('c4', 'Robotics D')];
const headers = () => [...container.querySelectorAll('th')].map((th) => th.textContent);
const cells = (row: number) => [...container.querySelectorAll('tbody tr')[row].querySelectorAll('td')].map((td) => td.textContent);

describe('ClassroomTable', () => {
  it('shows one row per classroom, with a waiting count only where there is one', async () => {
    await act(async () => { root.render(<MemoryRouter><ClassroomTable rooms={rooms} toReview={[2, 0, 'loading', 'error']} /></MemoryRouter>); });
    expect(headers()).toEqual(['Classroom', 'Students', 'Assignments', 'To review', 'Actions']);
    expect(cells(0)).toEqual(['Robotics AVISTA Demo School', '12', '4', '2', 'Open']);
    expect([cells(1)[3], cells(2)[3], cells(3)[3]]).toEqual(['—', '…', 'Unavailable']);
    const links = [...container.querySelectorAll('a')].map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')]);
    expect(links).toContainEqual(['2 to review in Robotics A', '/teacher/submissions?classroomId=c1&stage=awaiting']);
    expect(links).toContainEqual(['Open Robotics B', '/teacher/classes/c2']);
    expect(links).toHaveLength(5);
  });

  it('leaves the waiting column out when there are no counts, and can show the class code', async () => {
    await act(async () => { root.render(<MemoryRouter><ClassroomTable rooms={rooms.slice(0, 1)} showCode /></MemoryRouter>); });
    expect(headers()).toEqual(['Classroom', 'Students', 'Assignments', 'Actions']);
    expect(cells(0)).toEqual(['Robotics AVISTA Demo School · C1', '12', '4', 'Open']);
  });
});
