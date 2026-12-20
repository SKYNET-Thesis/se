// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ classrooms: vi.fn(), submit: vi.fn() }));
vi.mock('../../lib/codingStudioApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/codingStudioApi')>()), codingStudioApi: { classrooms: mocks.classrooms, submit: mocks.submit } }));
import { SubmitForReviewDialog } from './SubmitForReviewDialog';
import type { PythonJob } from '../../lib/pythonLabModel';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SRC = 'robot.home()\n';
const job = { id: 'job-1', state: 'COMPLETED', source: SRC, sourceSha256: 'b'.repeat(64), result: { simulation: { engine: 'mujoco', ok: true, duration_s: 6 }, evaluation: { verdict: 'PASS', checks: [] } }, submission: null } as unknown as PythonJob;
const room = (instructors: Array<{ userId: string; name: string }>) => ({ classroomId: 'c1', name: 'Robotics 1', organizationId: 'o', instructors, contactSchoolAdmin: instructors.length ? null : 'Contact your School Admin to add an Instructor.' });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };

describe('Submit for Review dialog', () => {
  let host: HTMLElement; let root: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); mocks.classrooms.mockReset(); mocks.submit.mockReset(); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const show = async (props: Partial<Parameters<typeof SubmitForReviewDialog>[0]> = {}) => {
    await act(async () => { root.render(<MemoryRouter><SubmitForReviewDialog open onClose={() => undefined} token="t" job={job} currentSource={SRC} language="python" {...props} /></MemoryRouter>); });
    await flush();
  };
  const dialog = () => document.body.querySelector('[data-testid="submit-review-dialog"]') as HTMLElement;
  const send = () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Send for review') as HTMLButtonElement;
  const type = async (input: HTMLInputElement, value: string) => { await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); }); };

  it('sends the server-held run (job id and hash), the class, a title, and ONE idempotency key even when pressed twice', async () => {
    mocks.classrooms.mockResolvedValue([room([{ userId: 'i1', name: 'Ms Lan' }])]);
    mocks.submit.mockImplementation(() => new Promise(() => undefined));
    await show();
    await type(dialog().querySelector('input') as HTMLInputElement, 'Wave the arm');
    expect(send().disabled).toBe(false);
    await act(async () => { send().click(); send().click(); });
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(mocks.submit.mock.calls[0]![1]).toMatchObject({ jobId: 'job-1', sourceSha256: 'b'.repeat(64), classroomId: 'c1', instructorUserId: 'i1', title: 'Wave the arm', idempotencyKey: expect.any(String) });
  });
  it('is blocked, in words, when the code changed after the simulation', async () => {
    mocks.classrooms.mockResolvedValue([room([{ userId: 'i1', name: 'Ms Lan' }])]);
    await show({ currentSource: SRC + 'robot.wait(2)\n' });
    expect(dialog().textContent).toContain('changed after this simulation');
    expect(send().disabled).toBe(true);
  });
  it('tells a Student whose class has no Instructor to contact the School Admin, and cannot send', async () => {
    mocks.classrooms.mockResolvedValue([room([])]);
    await show();
    expect(dialog().textContent).toContain('School Admin');
    expect(send().disabled).toBe(true);
  });
  it('chooses the only Instructor of the class for the Student and never offers "Any instructor"', async () => {
    mocks.classrooms.mockResolvedValue([room([{ userId: 'i1', name: 'Ms Lan' }])]);
    await show();
    expect(dialog().textContent).not.toContain('Any instructor');
    const instructor = [...dialog().querySelectorAll('input')].find((i) => (i as HTMLInputElement).value === 'Ms Lan') as HTMLInputElement | undefined;
    expect(instructor?.readOnly).toBe(true);
  });
  it('needs a deliberate choice when the class has several Instructors, and lists only them', async () => {
    mocks.classrooms.mockResolvedValue([room([{ userId: 'i1', name: 'Ms Lan' }, { userId: 'i2', name: 'Mr Binh' }])]);
    await show();
    await type(dialog().querySelector('input') as HTMLInputElement, 'Wave the arm');
    expect(dialog().textContent).not.toContain('Any instructor');
    expect(send().disabled).toBe(true);   // nobody chosen yet
    const select = [...dialog().querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent === 'Mr Binh')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Choose an Instructor', 'Ms Lan', 'Mr Binh']);
    await act(async () => { select.value = 'i2'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(send().disabled).toBe(false);
    mocks.submit.mockImplementation(() => new Promise(() => undefined));
    await act(async () => { send().click(); });
    expect(mocks.submit.mock.calls[0]![1]).toMatchObject({ instructorUserId: 'i2' });
  });
});
