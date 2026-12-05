// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LabSessionPanel } from '../../components/robot/LabSessionPanel';
import { ClassroomRobotAllocation } from './ClassroomRobotAllocation';

const { educationAdminApi, labSessionApi } = vi.hoisted(() => ({
  educationAdminApi: { eligibleRobots: vi.fn(), allocateRobot: vi.fn() },
  labSessionApi: { robots: vi.fn(), sessions: vi.fn() },
}));
vi.mock('../../lib/api', () => ({ educationAdminApi, labSessionApi }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const resource = { id: 'robot', name: 'Robot A', modelName: 'SO-101', serialNo: 'SN-1' };
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  educationAdminApi.eligibleRobots.mockResolvedValue([resource]);
  labSessionApi.robots.mockResolvedValue([]);
  labSessionApi.sessions.mockResolvedValue([]);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
});

const button = (scope: ParentNode, text: string) => {
  const match = [...scope.querySelectorAll('button')].find(item => item.textContent?.trim() === text);
  assert(match, `Missing button: ${text}`);
  return match;
};
const dialog = () => {
  const match = document.querySelector('[role="dialog"]');
  assert(match, 'The allocation dialog is closed');
  return match;
};
const waitFor = (check: () => void) => vi.waitFor(async () => { await act(() => Promise.resolve()); check(); });

async function openAllocation() {
  await act(async () => {
    root.render(<QueryClientProvider client={client}>
      <ClassroomRobotAllocation organizationId="school" classroomId="classroom" token="token" />
      <LabSessionPanel classroomId="classroom" token="token" role="school_admin" />
    </QueryClientProvider>);
  });
  await act(async () => { button(host, 'Allocate robot').click(); });
}

async function selectAndAllocate() {
  await waitFor(() => expect(dialog().querySelector('option[value="robot"]')).toBeTruthy());
  await act(async () => {
    const select = dialog().querySelector('select');
    assert(select);
    select.value = resource.id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => { button(dialog(), 'Allocate robot').click(); });
}

it('shows a candidate lookup failure in the dialog and lets the admin retry', async () => {
  educationAdminApi.eligibleRobots.mockRejectedValueOnce(new Error('Eligibility lookup failed'));
  await openAllocation();
  await waitFor(() => expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Eligibility lookup failed'));
  expect(button(dialog(), 'Allocate robot').disabled).toBe(true);
  await act(async () => { button(dialog(), 'Retry').click(); });
  await waitFor(() => expect(dialog().querySelector('option[value="robot"]')).toBeTruthy());
});

it('shows a rejected allocation in the dialog and refreshes the eligible choices', async () => {
  educationAdminApi.allocateRobot.mockImplementation(async () => {
    educationAdminApi.eligibleRobots.mockResolvedValue([]);
    throw new Error('Robot was not eligible for this classroom.');
  });
  await openAllocation();
  await selectAndAllocate();
  await waitFor(() => expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Robot was not eligible'));
  await waitFor(() => expect(dialog().textContent).toContain('No further eligible robot'));
  expect(button(dialog(), 'Allocate robot').disabled).toBe(true);
});

it('updates the Lab Session panel immediately after allocation', async () => {
  educationAdminApi.allocateRobot.mockImplementation(async () => {
    labSessionApi.robots.mockResolvedValue([{ robotId: resource.id, name: resource.name, status: 'available' }]);
  });
  await openAllocation();
  await selectAndAllocate();
  await waitFor(() => expect(host.querySelector('[data-testid="robot-status-robot"]')?.textContent).toBe('Available'));
});
