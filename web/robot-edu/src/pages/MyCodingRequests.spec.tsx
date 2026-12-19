// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ mine: vi.fn(), mineOne: vi.fn() }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't' } }) }));
vi.mock('../lib/codingStudioApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/codingStudioApi')>()), codingStudioApi: { mine: mocks.mine, mineOne: mocks.mineOne } }));
import { MyCodingRequests } from './MyCodingRequests';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const row = (o: Record<string, unknown> = {}) => ({ id: 'r1', title: 'Wave the arm', language: 'python', classroomId: 'c', classroomName: 'Robotics 1', instructorName: 'Ms Lan', revisionGroupId: 'g', revisionNumber: 1, superseded: false,
  submittedAt: '2026-12-19T01:00:00Z', simulation: { ok: true, engine: 'mujoco' }, reviewStatus: 'REVIEWED', score: 90, scoreMax: 100, execution: { status: 'QUEUED' }, ...o });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

describe('My Requests', () => {
  let host: HTMLElement; let root: Root;
  beforeEach(() => { vi.useRealTimers(); host = document.createElement('div'); document.body.append(host); root = createRoot(host); mocks.mine.mockReset(); mocks.mineOne.mockReset(); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const show = async () => { await act(async () => { root.render(<MemoryRouter><MyCodingRequests /></MemoryRouter>); }); await flush(); };

  it('lists the Student’s Coding Studio requests with review, score and robot execution', async () => {
    mocks.mine.mockResolvedValue({ total: 2, requests: [row(), row({ id: 'r2', title: 'Pick', language: 'blockly', reviewStatus: 'CHANGES_REQUESTED', score: null, execution: { status: 'NOT_REQUESTED' } })] });
    await show();
    expect(host.querySelectorAll('[data-testid="request-row"]')).toHaveLength(2);
    const text = host.textContent ?? '';
    for (const expected of ['Wave the arm', 'Reviewed', '90 / 100', 'Queued', 'Changes requested', 'Not requested']) expect(text).toContain(expected);
    const links = [...host.querySelectorAll('a')].filter((a) => a.textContent === 'Edit as new revision');
    expect(links[0]?.getAttribute('href')).toBe('/python-lab?request=r1');
    expect(links[1]?.getAttribute('href')).toBe('/blockly-lab?request=r2');
  });
  it('shows feedback and the execution history when a request is opened', async () => {
    mocks.mine.mockResolvedValue({ total: 1, requests: [row()] });
    mocks.mineOne.mockResolvedValue({ ...row(), description: '', sourceSha256: 'a'.repeat(64), source: 'robot.home()', blocklyWorkspace: null, feedback: 'Nice and clean.', reviewedAt: null, previousRequestId: null,
      execution: { status: 'COMPLETED', history: [{ id: 'e1', state: 'COMPLETED', status: 'COMPLETED', physical: false, stepsDone: 4, createdAt: '2026-12-19T02:00:00Z', finishedAt: null }] } });
    await show();
    const details = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Details');
    await act(async () => { details?.click(); }); await flush();
    expect(host.textContent).toContain('Nice and clean.');
    expect(host.textContent).toContain('practice run (no real robot)');
  });
  it('says so when there is nothing yet', async () => {
    mocks.mine.mockResolvedValue({ total: 0, requests: [] });
    await show();
    expect(host.textContent).toContain('No requests yet');
  });
  it('a notification link /coding-requests/:id opens that request’s details at once', async () => {
    mocks.mine.mockResolvedValue({ total: 1, requests: [row()] });
    mocks.mineOne.mockResolvedValue({ ...row(), description: '', sourceSha256: 'a'.repeat(64), source: 'robot.home()', blocklyWorkspace: null, feedback: 'Opened from the bell.', reviewedAt: null, previousRequestId: null, execution: { status: 'NOT_REQUESTED', history: [] } });
    await act(async () => { root.render(<MemoryRouter initialEntries={['/coding-requests/r-linked']}><Routes><Route path="/coding-requests/:requestId" element={<MyCodingRequests />} /></Routes></MemoryRouter>); }); await flush();
    expect(mocks.mineOne).toHaveBeenCalledWith('t', 'r-linked');
    expect(host.textContent).toContain('Opened from the bell.');
  });
  it('says so when the linked request cannot be opened', async () => {
    mocks.mine.mockResolvedValue({ total: 0, requests: [] });
    mocks.mineOne.mockRejectedValue(new Error('404'));
    await act(async () => { root.render(<MemoryRouter initialEntries={['/coding-requests/nope']}><Routes><Route path="/coding-requests/:requestId" element={<MyCodingRequests />} /></Routes></MemoryRouter>); }); await flush();
    expect(host.textContent).toContain('could not be opened');
  });
});
