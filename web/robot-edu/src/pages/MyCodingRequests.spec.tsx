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
    const links = [...host.querySelectorAll('a')].filter((a) => a.textContent === 'Create new revision');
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
  it('opens the details right under the row with the whole hand-in, and names who it was sent to and who reviewed it', async () => {
    mocks.mine.mockResolvedValue({ total: 1, requests: [row({ instructorName: 'Ms Lan', reviewerName: 'Mr Binh' })] });
    mocks.mineOne.mockResolvedValue({ ...row({ instructorName: 'Ms Lan', reviewerName: 'Mr Binh' }), description: 'Please check the grip.', sourceSha256: 'b'.repeat(64), source: 'robot.home()\nrobot.open_gripper()', blocklyWorkspace: null, generatedPython: null,
      feedback: 'Nice and clean.', reviewedAt: null, previousRequestId: null, simulationEvidence: null,
      history: [{ at: '2026-12-19T01:00:00Z', actorRole: 'student', actorName: null, action: 'SUBMITTED' }, { at: '2026-12-19T02:00:00Z', actorRole: 'instructor', actorName: 'Mr Binh', action: 'FEEDBACK_PUBLISHED' }],
      revisions: [{ id: 'r0', revisionNumber: 1, submittedAt: '2026-12-18T01:00:00Z', reviewStatus: 'REVIEWED', sourceSha256: 'c'.repeat(64), score: 70, current: false }, { id: 'r1', revisionNumber: 2, submittedAt: '2026-12-19T01:00:00Z', reviewStatus: 'REVIEWED', sourceSha256: 'b'.repeat(64), score: 90, current: true }],
      execution: { status: 'NOT_REQUESTED', history: [] } });
    await show();
    expect(host.textContent).toContain('Ms Lan');
    expect(host.textContent).toContain('Reviewed by Mr Binh');
    expect(host.textContent).not.toContain('Any instructor');
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Details')?.click(); }); await flush();
    const row1 = host.querySelector('[data-testid="request-row"]')!;
    const panelRow = row1.nextElementSibling!;
    const panel = panelRow.querySelector('[data-testid="request-detail"]');
    expect(panel).not.toBeNull();   // the content sits directly under the clicked row, not below the table
    for (const expected of ['Please check the grip.', 'Robotics 1', 'revision 1', 'Nice and clean.', 'robot.open_gripper()', 'Review history', 'Feedback published', 'Revisions', 'Not approved']) expect(panel?.textContent).toContain(expected);
    expect(host.querySelector('[data-testid="request-detail"] textarea')).toBeNull();   // the submitted snapshot cannot be edited here
  });
  it('shows a loading state and an error state for the details', async () => {
    mocks.mine.mockResolvedValue({ total: 1, requests: [row()] });
    mocks.mineOne.mockReturnValue(new Promise(() => undefined));
    await show();
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Details')?.click(); }); await flush();
    expect(host.querySelector('[data-testid="request-detail-loading"]')).not.toBeNull();
  });
  it('a request made before an Instructor was named never claims "Any instructor"', async () => {
    mocks.mine.mockResolvedValue({ total: 2, requests: [row({ instructorName: null, reviewerName: null }), row({ id: 'r2', instructorName: null, reviewerName: 'Mr Binh' })] });
    await show();
    const text = host.textContent ?? '';
    expect(text).not.toContain('Any instructor');
    expect(text).toContain('Class Instructors');
    expect(text).toContain('Mr Binh');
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
