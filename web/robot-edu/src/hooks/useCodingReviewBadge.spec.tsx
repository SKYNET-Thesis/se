// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { useCodingReviewBadge, useRefreshCodingReviewBadge } from './useCodingReviewBadge';

const mocks = vi.hoisted(() => ({ count: vi.fn() }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } } }) }));
vi.mock('../lib/codingStudioApi', () => ({ codingStudioApi: { pendingReviewCount: mocks.count } }));

let refresh: () => void = () => undefined;
function Probe() { const n = useCodingReviewBadge(); refresh = useRefreshCodingReviewBadge(); return <span data-testid="n">{n}</span>; }

describe('useCodingReviewBadge', () => {
  let host: HTMLDivElement; let root: Root; let client: QueryClient;
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
  beforeEach(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); mocks.count.mockReset(); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const show = async () => { await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); }); await flush(); };

  it('shows the server count and updates at once when a review action asks for a refresh', async () => {
    mocks.count.mockResolvedValue({ pending: 2 });
    await show(); expect(host.textContent).toBe('2'); expect(mocks.count).toHaveBeenCalledWith('t');
    mocks.count.mockResolvedValue({ pending: 1 });          // the Instructor just published one
    await act(async () => { refresh(); }); await flush();
    expect(host.textContent).toBe('1');
    mocks.count.mockResolvedValue({ pending: 0 }); await act(async () => { refresh(); }); await flush();
    expect(host.textContent).toBe('0');
  });
  it('shows nothing (zero) when the server has no Coding Studio or refuses the person', async () => {
    mocks.count.mockRejectedValue(new ApiError(503, 'Not enabled', 'CODING_STUDIO_NOT_AVAILABLE'));
    await show(); expect(host.textContent).toBe('0');
  });
});
