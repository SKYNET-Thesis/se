// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { HintsSettings } from './HintsSettings';

const mocks = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('../../lib/api', () => ({ assignmentApi: { update: mocks.update } }));

describe('HintsSettings', () => {
  it('lets the instructor switch hints off and save their text', async () => {
    mocks.update.mockResolvedValue({});
    const onSaved = vi.fn();
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<HintsSettings classroomId="c" assignmentId="a" token="t" initialHints={['one', 'two']} initialEnabled onSaved={onSaved} />); });
    const toggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => { toggle.click(); });
    expect(mocks.update).toHaveBeenLastCalledWith('c', 'a', 't', { hintsEnabled: false });
    expect(toggle.checked).toBe(false);
    await act(async () => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Save hints')!.click(); });
    expect(mocks.update).toHaveBeenLastCalledWith('c', 'a', 't', { hints: ['one', 'two'] });
    expect(onSaved).toHaveBeenCalledTimes(2);
    act(() => root.unmount()); container.remove();
  });
});
