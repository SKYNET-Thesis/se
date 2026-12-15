// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Blockly from 'blockly';
import { ApiError } from '../lib/api';
import { Practice } from './Practice';

const mocks = vi.hoisted(() => ({
  session: { access_token: 'token', user: { id: 'student' } },
  attempt: vi.fn(), assignment: vi.fn(), program: vi.fn(), createProgram: vi.fn(), updateProgram: vi.fn(),
  versions: vi.fn(), submissions: vi.fn(), experiments: vi.fn(), evaluations: vi.fn(),
  canvas: { onChange: undefined as undefined | (() => void), onBeforeDispose: undefined as undefined | ((ws: unknown) => void) },
}));

vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: mocks.session }) }));
vi.mock('../components/studio/BlocklyCanvas', () => ({
  BlocklyCanvas: ({ initialState, readOnly, onReady, onChange, onBeforeDispose }: { initialState: unknown; readOnly?: boolean; onReady?: (ws: unknown) => void; onChange?: (event?: unknown) => void; onBeforeDispose?: (ws: unknown) => void }) => {
    const workspace = { getTopBlocks: () => [] };
    const latest = React.useRef(onBeforeDispose); latest.current = onBeforeDispose;
    React.useEffect(() => { onReady?.(workspace); return () => latest.current?.(workspace); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    mocks.canvas.onChange = () => onChange?.({});
    mocks.canvas.onBeforeDispose = onBeforeDispose;
    return <div data-testid="blockly" data-readonly={String(Boolean(readOnly))}>{JSON.stringify(initialState)}</div>;
  },
}));
vi.mock('../components/studio/So101Viewer3D', () => ({ So101Viewer3D: () => <div /> }));
vi.mock('../lib/robotExecution', () => ({ createRobotExecutionClient: () => ({ getRobotStatus: vi.fn(), restoreExecution: vi.fn() }) }));
vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    learnerApi: { ...actual.learnerApi, attempt: mocks.attempt, program: mocks.program, createProgram: mocks.createProgram, updateProgram: mocks.updateProgram, versions: mocks.versions, submissions: mocks.submissions, experiments: mocks.experiments, symbolicEvaluations: mocks.evaluations },
    assignmentApi: { ...actual.assignmentApi, detail: mocks.assignment },
    catalogApi: { ...actual.catalogApi, lessonDetail: vi.fn(), challengeObjects: vi.fn().mockResolvedValue([]) },
  };
});

describe('Practice workspace integrity (F13)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    vi.clearAllMocks();
    vi.spyOn(Blockly.serialization.workspaces, 'save').mockReturnValue({ blocks: { marker: 'edited' } });
    mocks.assignment.mockResolvedValue({ id: 'ca-1', assignment_id: 'a-1', title: 'Patrol', instructions: 'Move.', challenge_id: null, challenge_title: null, allowed_blocks: ['wait'], constraints: { kind: 'symbolic_program' }, status: 'published' });
    mocks.program.mockResolvedValue({ id: 'program-1', title: 'p', workspace_json: { blocks: { marker: 'draft' } }, robot_program: { kind: 'robot_program', schemaVersion: 1, steps: [] } });
    mocks.versions.mockResolvedValue([]); mocks.submissions.mockResolvedValue([]); mocks.experiments.mockResolvedValue([]); mocks.evaluations.mockResolvedValue([]);
    mocks.updateProgram.mockResolvedValue({});
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

  const attempt = (over: Record<string, unknown>) => mocks.attempt.mockResolvedValue({ id: 'attempt-1', classroom_assignment_id: 'ca-1', attempt_number: 2, status: 'in_progress', workspace_snapshot: null, ...over });
  const render = async () => {
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/practice/attempt-1']}><Routes><Route path="/practice/:attemptId" element={<Practice mode="learning" />} /></Routes></MemoryRouter></QueryClientProvider>); });
    for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  const change = async () => { await act(async () => { mocks.canvas.onChange?.(); await new Promise((resolve) => setTimeout(resolve, 800)); }); };
  const canvas = () => container.querySelector('[data-testid="blockly"]') as HTMLElement;
  const buttons = () => Array.from(container.querySelectorAll('button')).map((button) => button.textContent?.trim());

  it('autosaves an open attempt', async () => {
    attempt({}); await render();
    expect(canvas().getAttribute('data-readonly')).toBe('false');
    await change();
    expect(mocks.updateProgram).toHaveBeenCalled();
  });

  it('opens a submitted attempt read-only on the frozen snapshot, with no save, version or submit action', async () => {
    attempt({ status: 'submitted', submitted_at: '2026-12-01T10:00:00Z', workspace_snapshot: { blocks: { marker: 'frozen' } } });
    await render();
    expect(canvas().getAttribute('data-readonly')).toBe('true');
    expect(canvas().textContent).toContain('frozen');
    expect(container.textContent).toContain('This attempt is final and can no longer be edited');
    expect(container.textContent).toContain('Attempt 2');
    expect(buttons()).not.toContain('Save version');
    expect(buttons()).not.toContain('Submit assignment');
    await change();
    await act(async () => { mocks.canvas.onBeforeDispose?.({}); });
    expect(mocks.updateProgram).not.toHaveBeenCalled();
  });

  it.each([
    ['abandoned', { status: 'abandoned' }, {}, 'Abandoned'],
    ['closed', {}, { close_at: '2020-01-01T00:00:00Z' }, 'Assignment closed'],
  ])('is read-only for a %s attempt', async (_name, attemptOver, assignmentOver, title) => {
    attempt(attemptOver);
    mocks.assignment.mockResolvedValue({ id: 'ca-1', title: 'Patrol', challenge_id: null, allowed_blocks: ['wait'], constraints: { kind: 'symbolic_program' }, status: 'published', ...assignmentOver });
    await render();
    expect(canvas().getAttribute('data-readonly')).toBe('true');
    expect(container.textContent).toContain(title);
    await change();
    expect(mocks.updateProgram).not.toHaveBeenCalled();
  });

  it('never tries to create a program for a final attempt that has none', async () => {
    attempt({ status: 'submitted' });
    mocks.program.mockRejectedValue(new ApiError(404, 'Program was not found.'));
    await render();
    expect(mocks.createProgram).not.toHaveBeenCalled();
    expect(canvas().getAttribute('data-readonly')).toBe('true');
  });

  it('switches to read-only when an autosave reports the attempt was submitted elsewhere', async () => {
    attempt({}); await render();
    mocks.updateProgram.mockRejectedValue(new ApiError(409, 'This attempt is no longer open for changes.', 'ATTEMPT_NOT_IN_PROGRESS'));
    attempt({ status: 'submitted' });
    await change();
    for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(canvas().getAttribute('data-readonly')).toBe('true');
  });
  describe('moving to another attempt (key = attempt id)', () => {
    const setup = async (first: Record<string, unknown>) => {
      mocks.attempt.mockImplementation(async (id: string) => ({ id, classroom_assignment_id: 'ca-1', attempt_number: id === 'attempt-1' ? 2 : 3, status: 'in_progress', workspace_snapshot: null, ...(id === 'attempt-1' ? first : {}) }));
      mocks.program.mockImplementation(async (id: string) => ({ id: id === 'attempt-1' ? 'program-1' : 'program-2', title: 'p', workspace_json: { blocks: { marker: 'draft' } }, robot_program: { kind: 'robot_program', schemaVersion: 1, steps: [] } }));
      mocks.versions.mockImplementation(async (programId: string) => (programId === 'program-1' ? [{ id: 'version-of-attempt-1', version_number: 1, robot_program: {} }] : []));
      await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/practice/attempt-1']}><Link to="/practice/attempt-2">next attempt</Link><Routes><Route path="/practice/:attemptId" element={<Practice mode="learning" />} /></Routes></MemoryRouter></QueryClientProvider>); });
      for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    const goNext = async () => {
      await act(async () => { (Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'next attempt') as HTMLElement).click(); });
      for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };

    it('saves the old attempt to its own program on the way out, never to the new one, and starts the new attempt clean', async () => {
      await setup({});
      expect(container.textContent).toContain('version-of-attempt-1');
      await goNext();
      const targets = mocks.updateProgram.mock.calls.map((call) => call[0]);
      expect(targets).toContain('program-1');
      expect(targets).not.toContain('program-2');
      expect(container.textContent).toContain('Attempt 3');
      expect(container.textContent).not.toContain('version-of-attempt-1');
    });

    it('writes nothing for an old attempt that was already final', async () => {
      await setup({ status: 'submitted', submitted_at: '2026-12-01T10:00:00Z' });
      await goNext();
      expect(mocks.updateProgram).not.toHaveBeenCalled();
    });
  });
});
