// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { AttachmentUploader } from './AttachmentUploader';
import { TeacherAttemptPanel } from './TeacherAttemptPanel';

const mocks = vi.hoisted(() => ({ attemptFiles: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/api')>()), learnerApi: { attemptFiles: mocks.attemptFiles }, instructorApi: { attemptFiles: mocks.attemptFiles } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('attachment list states (F16)', () => {
  let container: HTMLDivElement; let root: Root; let client: QueryClient;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.attemptFiles.mockReset(); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const flush = async () => { for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
  const render = async (readOnly = true) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => { root.render(<QueryClientProvider client={client}><AttachmentUploader attemptId="attempt-1" token="tok" readOnly={readOnly} /></QueryClientProvider>); });
    await flush();
  };
  const failReload = async (status: number) => {
    mocks.attemptFiles.mockRejectedValue(new ApiError(status, 'failed'));
    await act(async () => { await client.refetchQueries(); });
    await flush();
  };

  it('shows file names, and the empty state only for a loaded empty list', async () => {
    mocks.attemptFiles.mockResolvedValue([{ id: 'f1', original_filename: 'report.pdf', size_bytes: 2048, status: 'ready' }]);
    await render();
    expect(container.textContent).toContain('report.pdf');
    expect(container.textContent).not.toContain('No files were attached');
  });
  it('says there are no attachments', async () => {
    mocks.attemptFiles.mockResolvedValue([]);
    await render();
    expect(container.textContent).toContain('No files were attached to this attempt.');
  });
  it('offers retry after a loading failure without claiming there are no files', async () => {
    mocks.attemptFiles.mockRejectedValue(new ApiError(503, 'unavailable'));
    await render();
    expect(container.textContent).toContain('Attachments could not be loaded.');
    expect(container.textContent).toContain('Retry');
    expect(container.textContent).not.toContain('No files were attached');
    expect(container.textContent).not.toContain('0 of');
  });
  it.each([true, false])('replaces a cached empty list with the error when a reload fails (readOnly=%s)', async (readOnly) => {
    mocks.attemptFiles.mockResolvedValue([]);
    await render(readOnly);
    await failReload(503);
    expect(container.textContent).toContain('Attachments could not be loaded.');
    expect(container.textContent).not.toMatch(/No files (were )?attached|0 of/);
  });
  it('hides cached files once access is refused', async () => {
    mocks.attemptFiles.mockResolvedValue([{ id: 'f1', original_filename: 'report.pdf', size_bytes: 2048, status: 'ready' }]);
    await render();
    await failReload(403);
    expect(container.textContent).toContain('not available to you');
    expect(container.textContent).not.toContain('report.pdf');
    expect(container.textContent).not.toContain('1 of');
  });
  it('applies the same rule in the instructor attempt panel', async () => {
    mocks.attemptFiles.mockResolvedValue([]);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const item = { attempt: { id: 'attempt-1', attemptNumber: 1, gradingReleasedAt: null }, origin: 'original' } as never;
    await act(async () => { root.render(<QueryClientProvider client={client}><TeacherAttemptPanel item={item} submissionId="sub-1" token="tok" onReleased={() => undefined} /></QueryClientProvider>); });
    await flush();
    expect(container.textContent).toContain('No files were attached to this attempt.');
    await failReload(503);
    expect(container.textContent).toContain('Attachments could not be loaded.');
    expect(container.textContent).not.toContain('No files were attached');
  });
  it('distinguishes refused access', async () => {
    mocks.attemptFiles.mockRejectedValue(new ApiError(403, 'forbidden'));
    await render();
    expect(container.textContent).toContain('not available to you');
    expect(container.textContent).not.toContain('Retry');
  });
});
