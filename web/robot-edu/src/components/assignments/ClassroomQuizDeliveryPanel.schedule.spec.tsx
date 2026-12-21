// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClassroomQuizDeliveryPanel } from './ClassroomQuizDeliveryPanel';
import { toLocalInput } from '../../queries/quizDeliveryModel';

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, writable: true });

const api = vi.hoisted(() => ({ list: vi.fn(), publishedQuizzes: vi.fn(), createQuizDelivery: vi.fn(), publish: vi.fn(), updateSchedule: vi.fn() }));
vi.mock('../../lib/api', () => ({ assignmentApi: api }));

const delivery = (status: string, over: Record<string, unknown> = {}) => ({
  id: `d-${status}`, assignment_id: `a-${status}`, classroom_id: 'class-1', title: `Quiz ${status}`, lesson_title: 'Safety', status, constraints: { kind: 'knowledge_check' },
  available_from: '2026-12-01T01:00:00.000Z', due_at: '2026-12-10T01:00:00.000Z', close_at: null, max_attempts: 2, ...over,
});

describe('ClassroomQuizDeliveryPanel: editing the schedule', () => {
  let root: Root | undefined;
  afterEach(() => { act(() => root?.unmount()); root = undefined; vi.clearAllMocks(); document.body.innerHTML = ''; });
  const tick = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); }); };
  const render = async (rows: unknown[]) => {
    api.publishedQuizzes.mockResolvedValue([]); api.list.mockResolvedValue(rows);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => { root?.render(createElement(QueryClientProvider, { client }, createElement(ClassroomQuizDeliveryPanel, { classroomId: 'class-1', token: 'token' }))); });
    await tick();
    return host;
  };
  const editButtons = () => [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Edit schedule');
  const field = (name: string) => document.querySelector(`[role="dialog"] input[name="${name}"]`) as HTMLInputElement;
  const type = async (name: string, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), value);
      field(name).dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const save = async () => { await act(async () => { ([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Save schedule') as HTMLButtonElement).click(); }); await tick(); };

  it('offers Edit schedule for draft and published deliveries only', async () => {
    await render([delivery('draft'), delivery('published'), delivery('closed'), delivery('archived')]);
    expect(editButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Edit schedule for Quiz draft', 'Edit schedule for Quiz published']);
  });

  it('opens with the stored values in local time and saves them as ISO instants', async () => {
    api.updateSchedule.mockResolvedValue({});
    const host = await render([delivery('published')]);
    await act(async () => { editButtons()[0].click(); });
    expect(field('availableFrom').value).toBe(toLocalInput('2026-12-01T01:00:00.000Z'));
    expect(field('dueAt').value).toBe(toLocalInput('2026-12-10T01:00:00.000Z'));
    expect(field('closeAt').value).toBe('');
    expect(field('maxAttempts').value).toBe('2');

    await type('dueAt', '2026-12-20T09:30');
    await type('maxAttempts', '');
    await save();
    expect(api.updateSchedule).toHaveBeenCalledWith('class-1', 'a-published', 'token', {
      availableFrom: '2026-12-01T01:00:00.000Z', dueAt: new Date('2026-12-20T09:30').toISOString(), closeAt: null, maxAttempts: null,
    });
    expect(api.list.mock.calls.length).toBeGreaterThan(1);
    expect(host.textContent).toContain('Schedule saved for “Quiz published”.');
  });

  it('shows the API message and keeps the dialog open', async () => {
    api.updateSchedule.mockRejectedValue(new Error('A closed or archived delivery cannot be rescheduled.'));
    await render([delivery('published')]);
    await act(async () => { editButtons()[0].click(); });
    await save();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('A closed or archived delivery cannot be rescheduled.');
  });

  it('does not send an impossible schedule', async () => {
    await render([delivery('draft')]);
    await act(async () => { editButtons()[0].click(); });
    await tick(); // the dialog has taken its initial focus
    await type('closeAt', '2026-11-01T09:00');
    await save();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('The quiz must close after it opens.');
    expect(api.updateSchedule).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field('closeAt'));
  });
});
