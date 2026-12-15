// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StatusBadge } from './StatusBadge';
import { STATUS_TONE, assignmentStatusKey, notPassedStatus, type StatusKey } from './statusTones';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT;
g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });

let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

const tones = (...keys: StatusKey[]) => [...new Set(keys.map((key) => STATUS_TONE[key]))];

describe('status tones', () => {
  it('keeps one colour per meaning', () => {
    expect(tones('submitted', 'awaitingGrading', 'awaitingAssessment', 'awaitingReview', 'needsReview', 'notGraded')).toEqual(['info']);
    expect(tones('gradedUnreleased', 'partlyGraded', 'inProgress')).toEqual(['accent']);
    expect(tones('releasedIncomplete', 'dueSoon', 'pastDue', 'notPassed')).toEqual(['warn']);
    expect(tones('published', 'released', 'evaluated', 'passed')).toEqual(['ok']);
    expect(tones('closed', 'archived', 'notStarted', 'assigned')).toEqual(['neutral']);
    expect(STATUS_TONE.draft).toBe('outline');
    expect(STATUS_TONE.notPassedFinal).toBe('danger');
    expect(STATUS_TONE.submittedCheckFailed).toBe('danger');
  });

  it('turns a failed result red only when no retry is possible', () => {
    expect(notPassedStatus()).toBe('notPassed');
    expect(notPassedStatus(false)).toBe('notPassed');
    expect(notPassedStatus(true)).toBe('notPassedFinal');
  });

  it('reads the persisted classroom assignment status, unknown values staying neutral', () => {
    expect(assignmentStatusKey('draft')).toBe('draft');
    expect(assignmentStatusKey('published')).toBe('published');
    expect(assignmentStatusKey('something_else')).toBe('none');
  });
});

describe('StatusBadge', () => {
  const show = async (status: StatusKey, words: string) => {
    await act(async () => { root.render(<StatusBadge status={status}>{words}</StatusBadge>); });
    return container.querySelector('span');
  };

  it('is a hidden dot plus the given words, with no fill, border or icon', async () => {
    const badge = await show('awaitingGrading', 'Awaiting grading');
    expect(badge?.textContent).toBe('Awaiting grading');
    expect(badge?.className).not.toMatch(/(^|\s)(bg-|ring|border)/);
    expect(badge?.querySelector('svg')).toBeNull();
    expect(badge?.querySelector('[aria-hidden]')?.className).toContain('h-1.5 w-1.5');
  });

  it('colours the words only for statuses that need action', async () => {
    const coloured: Array<[StatusKey, string]> = [['needsReview', 'text-info'], ['gradedUnreleased', 'text-accent-ink'], ['pastDue', 'text-warn'], ['notPassedFinal', 'text-danger']];
    for (const [status, colour] of coloured) {
      const badge = await show(status, status);
      expect(badge?.className).toContain(colour);
      expect(badge?.querySelector('[aria-hidden]')?.className).toContain(colour.replace('text-', 'bg-'));
    }
    for (const status of ['released', 'passed', 'published', 'completed'] as const) {
      const badge = await show(status, status);
      expect(badge?.className).toMatch(/(^|\s)text-ink(\s|$)/);
      expect(badge?.querySelector('[aria-hidden]')?.className).toContain('bg-ok');
    }
    for (const status of ['draft', 'closed', 'none'] as const) {
      const badge = await show(status, status);
      expect(badge?.className).toContain('text-ink-muted');
      expect(badge?.querySelector('[aria-hidden]')?.className).toContain('bg-ink-subtle');
    }
  });
});
