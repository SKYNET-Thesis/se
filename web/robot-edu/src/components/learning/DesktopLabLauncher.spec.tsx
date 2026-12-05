// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopLabLauncher } from './DesktopLabLauncher';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const id = '7fef64a0-04be-44fb-9fa2-c42cf949f865';

describe('DesktopLabLauncher', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps assignment context on Download and gates Open before compatible release', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<MemoryRouter><DesktopLabLauncher classroomAssignmentId={id} /></MemoryRouter>));
    expect(container.textContent).toContain('Cần cài hoặc cập nhật VISTA Desktop để mở bài từ Web.');
    expect(container.querySelector('a')?.getAttribute('href')).toBe(`/download?returnTo=%2Fmy-learning%2F${id}`);
    expect(container.querySelector('button')?.disabled).toBe(true);
    act(() => root.unmount());
  });

  it('does not show a launcher for a malformed assignment identifier', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<MemoryRouter><DesktopLabLauncher classroomAssignmentId="../wrong" /></MemoryRouter>));
    expect(container.textContent).toBe('');
    act(() => root.unmount());
  });

  it('enables Open only when the compatible release flag is set', () => {
    vi.stubEnv('VITE_VISTA_LAB_DEEP_LINK_ENABLED', 'true');
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<MemoryRouter><DesktopLabLauncher classroomAssignmentId={id} /></MemoryRouter>));
    expect(container.querySelector('button')?.disabled).toBe(false);
    act(() => root.unmount());
  });
});
