import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BotIcon, CircleCheckIcon, PlusIcon } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { useConfirmAction } from '../../hooks/useConfirmAction';
import { educationAdminApi, type ApiRobotResource } from '../../lib/api';
import { eligibleRobotsEnabled, robotInvalidations, schoolAdminKeys } from '../../queries/schoolAdminQueries';

const message = (reason: unknown, fallback: string) => (reason instanceof Error ? reason.message : fallback);

/**
 * School Admin robot allocation for one classroom. Allocation is many-to-many (a classroom may hold several robots, a robot may serve several
 * classrooms) and grants eligibility only; exclusive use comes from an Instructor's Lab Session. A robot with an open Lab Session cannot be removed.
 */
export function ClassroomRobotAllocation({ organizationId, classroomId, token, currentRobot, currentRobots }: { organizationId: string; classroomId: string; token: string; currentRobot?: ApiRobotResource | null; currentRobots?: ApiRobotResource[] }) {
  const [robotId, setRobotId] = useState('');
  const [open, setOpen] = useState(false);
  const removeConfirm = useConfirmAction<ApiRobotResource>((reason) => message(reason, 'Unable to remove the allocation.'));
  const queryClient = useQueryClient();
  const allocated = currentRobots ?? (currentRobot ? [currentRobot] : []);
  const robots = useQuery({ queryKey: schoolAdminKeys.eligibleRobots(organizationId, classroomId), queryFn: () => educationAdminApi.eligibleRobots(classroomId, token), enabled: eligibleRobotsEnabled(open, classroomId) });
  const refresh = () => Promise.all(robotInvalidations(organizationId, classroomId).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const allocate = useMutation({
    mutationFn: (next: string) => educationAdminApi.allocateRobot(classroomId, token, next),
    onSuccess: async () => { setOpen(false); await refresh(); },
    onError: () => { setRobotId(''); void robots.refetch(); },
  });
  const remove = useMutation({ mutationFn: (id: string) => educationAdminApi.removeRobotAllocation(classroomId, token, id), onSuccess: refresh });
  const candidates = (robots.data ?? []).filter((robot) => robot.allocated !== true && !allocated.some((item) => item.id === robot.id));
  const selected = candidates.find((robot) => robot.id === robotId);
  const canAllocate = Boolean(selected) && !robots.isFetching && !robots.isError;
  const close = () => { if (!allocate.isPending) setOpen(false); };

  return (
    <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="text-lg font-semibold text-ink">Robot Resource</h3><p className="mt-1 text-sm leading-5 text-ink-muted">Robot resources authorized for this classroom. An Instructor reserves one at a time with a Lab Session.</p></div>
        <BotIcon className="mt-1 h-5 w-5 text-accent" />
      </div>
      {allocated.length > 0 ? (
        <ul className="mt-6 space-y-3">
          {allocated.map((robot) => (
            <li key={robot.id} className="rounded-lg border border-line bg-canvas p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Robot resource</p>
              <p className="mt-2 font-semibold text-ink">{robot.name}</p>
              <p className="mt-1 text-sm text-ink-muted">{robot.modelName} · {robot.serialNo}</p>
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-1 text-xs font-semibold text-ok"><CircleCheckIcon className="h-3.5 w-3.5" />Allocated</p>
                <Button variant="secondary" disabled={remove.isPending} onClick={() => removeConfirm.open(robot)}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-6 rounded-lg border border-dashed border-line-strong bg-canvas px-4 py-8 text-center"><BotIcon className="mx-auto h-6 w-6 text-ink-subtle" /><p className="mt-3 font-medium text-ink">No robot resource assigned</p><p className="mx-auto mt-1 max-w-xs text-sm leading-5 text-ink-muted">Open allocation to check resources currently entitled to this school.</p></div>
      )}
      <Button className="mt-5 w-full" variant={allocated.length ? 'secondary' : 'primary'} disabled={allocate.isPending || remove.isPending} onClick={() => { setRobotId(''); allocate.reset(); setOpen(true); }} icon={<PlusIcon className="h-4 w-4" />}>Allocate robot</Button>
      <Dialog open={open} onClose={close} title="Allocate robot resource" description="Select an eligible robot resource for this classroom."
        footer={<><Button variant="secondary" disabled={allocate.isPending} onClick={close}>Cancel</Button><Button onClick={() => { if (canAllocate) allocate.mutate(robotId); }} loading={allocate.isPending} disabled={!canAllocate}>Allocate robot</Button></>}>
        {allocate.isError ? <p role="alert" className="mb-3 text-sm text-danger">{message(allocate.error, 'Unable to allocate robot resource.')}</p> : null}
        {robots.isError ? <div className="mb-3">
          <p role="alert" className="text-sm text-danger">{message(robots.error, 'Eligible robots could not be loaded.')}</p>
          <Button className="mt-2" variant="secondary" disabled={robots.isFetching} onClick={() => void robots.refetch()}>Retry</Button>
        </div> : null}
        <label className="block text-sm font-medium text-ink">Eligible robot
          <select value={selected?.id ?? ''} onChange={(event) => { allocate.reset(); setRobotId(event.target.value); }} disabled={robots.isFetching || robots.isError || allocate.isPending} className="mt-2 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm">
            <option value="">{robots.isFetching ? 'Loading eligible robots…' : 'Select a robot resource'}</option>
            {!robots.isError && candidates.map((robot) => <option key={robot.id} value={robot.id}>{robot.name} · {robot.modelName} · {robot.serialNo}</option>)}
          </select>
        </label>
        {robots.isSuccess && candidates.length === 0 ? <p className="mt-3 text-sm text-ink-muted">No further eligible robot resource is currently entitled to this school.</p> : null}
        {selected && !robots.isError ? <div className="mt-4 rounded-md bg-sunken p-3 text-sm"><p className="font-medium text-ink">{selected.name}</p><p className="mt-1 text-ink-muted">{selected.modelName} · {selected.serialNo}</p></div> : null}
      </Dialog>
      <ConfirmDialog open={removeConfirm.isOpen} tone="danger" confirmLabel="Remove robot" loading={removeConfirm.pending} error={removeConfirm.error}
        title={`Remove ${removeConfirm.target?.name ?? 'this robot'} from this classroom?`}
        description="Instructors of this classroom can no longer start Lab Sessions on this robot. The robot, its history and its allocations to other classrooms are kept. A robot with an open Lab Session cannot be removed."
        onCancel={removeConfirm.cancel}
        onConfirm={() => void removeConfirm.run((robot) => remove.mutateAsync(robot.id))} />
    </section>
  );
}
