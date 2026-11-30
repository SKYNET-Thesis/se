// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaAssetLibraryModal } from './MediaAssetLibraryModal';
import { ApiError } from '../../lib/api';

const api = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, learningMediaApi: { ...actual.learningMediaApi, list: api.list } };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Learning Media library when it cannot be listed', () => {
  let root: Root;
  let container: HTMLDivElement;
  const render = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MediaAssetLibraryModal inline open onClose={() => undefined} courseId="course-1" token="token" />
        </QueryClientProvider>,
      );
    });
  };
  const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text);
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); api.list.mockReset(); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('explains that this account has no access and offers no upload when the API answers 404', async () => {
    api.list.mockRejectedValue(new ApiError(404, 'Course was not found.'));
    await render();
    await vi.waitFor(() => expect(container.textContent).toContain('not available to your account'), { timeout: 4000 });
    expect(container.textContent).toContain('authors of that school');
    expect(button('Choose file')).toBeUndefined();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(container.textContent).not.toContain('No learning media is available');
  });

  it('reports other failures with the server message and a retry, keeping upload available', async () => {
    api.list.mockRejectedValueOnce(new ApiError(503, 'Storage is unavailable.')).mockResolvedValue([]);
    await render();
    await vi.waitFor(() => expect(container.textContent).toContain('Storage is unavailable.'), { timeout: 4000 });
    expect(button('Choose file')).toBeDefined();
    await act(async () => { (button('Retry') as HTMLButtonElement).click(); });
    await vi.waitFor(() => expect(container.textContent).toContain('No learning media'), { timeout: 4000 });
  });
});
