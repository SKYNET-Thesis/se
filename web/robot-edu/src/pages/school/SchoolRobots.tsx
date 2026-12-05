import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field, inputClasses } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useConfirmAction } from '../../hooks/useConfirmAction';
import { educationAdminApi, schoolRobotApi, type ApiSchoolRobot } from '../../lib/api';

const ADMIN = { available: ['Available', 'ok'], disabled: ['Disabled', 'warn'], retired: ['Retired', 'neutral'] } as const;
const CONNECTIVITY = { online: ['Online', 'ok'], offline: ['Offline', 'warn'], unknown: ['Unknown', 'neutral'] } as const;
const USAGE = { idle: 'Idle', allocated: 'Allocated', in_lab_session: 'In Lab Session', executing: 'Executing' } as const;
const OWNERSHIP_NOTICE: Partial<Record<ApiSchoolRobot['ownership'], string>> = {
  unconfirmed: 'Your school’s ownership has not been recorded yet. Ask a System Administrator to record it before changing this robot’s status.',
  conflict: 'Ownership conflict: more than one school is linked to this robot. A System Administrator must reconcile it first.',
};
const message = (error: unknown) => (error instanceof Error ? error.message : 'The request failed.');
const lastSeen = (value: string | null) => (value ? `last seen ${new Date(value).toLocaleString()}` : 'never seen');

type Pending = { kind: 'disable' | 'reactivate' | 'retire'; robot: ApiSchoolRobot } | { kind: 'release'; robot: ApiSchoolRobot; classroomId: string; classroomName: string };

/**
 * School Admin: the robots of THEIR school. Administrative status, connectivity and usage are three separate facts. Nothing on this page
 * commands, stops or powers off a robot; the STOP control at the robot is unrelated and unaffected.
 */
export function SchoolRobots() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const orgId = useMemo(() => memberships.find((m) => m.status === 'active' && m.roleCode === 'school_admin')?.organizationId ?? null, [memberships]);
  const queryClient = useQueryClient();
  const key = ['school-admin', 'robots', orgId] as const;
  const list = useQuery({ queryKey: key, queryFn: () => schoolRobotApi.list(orgId!, token), enabled: Boolean(token && orgId), refetchInterval: 15_000 });
  const [detailId, setDetailId] = useState('');
  const [serial, setSerial] = useState('');
  const confirm = useConfirmAction<Pending>(message);
  const run = useMutation({
    mutationFn: (item: Pending) => {
      if (item.kind === 'release') return educationAdminApi.removeRobotAllocation(item.classroomId, token, item.robot.id);
      if (item.kind === 'retire') return schoolRobotApi.retire(orgId!, item.robot.id, token, serial.trim());
      return schoolRobotApi[item.kind](orgId!, item.robot.id, token);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['school-admin'] }),
  });
  const detail = list.data?.find((robot) => robot.id === detailId);
  const open = (item: Pending) => { setSerial(''); run.reset(); setDetailId(''); confirm.open(item); };
  const target = confirm.target;
  const copy = target ? {
    disable: { title: `Disable ${target.robot.name}?`, body: 'New classroom allocations, Lab Sessions and physical executions are refused until you reactivate it. History is kept. This does not send any command to the robot and is not an emergency stop.', label: 'Disable robot' },
    reactivate: { title: `Reactivate ${target.robot.name}?`, body: 'Check that the robot is physically safe to use. It becomes available for allocation and Lab Sessions again; every run still needs Instructor approval and an Operator.', label: 'Reactivate robot' },
    retire: { title: `Retire ${target.robot.name}?`, body: 'Retiring is permanent. The robot can no longer be allocated, reserved or run. Submissions, execution records and audit logs are kept. No command is sent to the robot.', label: 'Retire robot' },
    release: { title: `Release ${target.robot.name}?`, body: target.kind === 'release' ? `${target.classroomName} will no longer be able to use this robot. You can allocate it again later.` : '', label: 'Release allocation' },
  }[target.kind] : null;

  if (!orgId) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="No school to manage" description="Your account has no active School Admin membership." /></div>;
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1240px] space-y-6 px-4 py-6 md:px-8 md:py-9">
      <PageHeader title="Robots" description="The physical robots of your school. Changing a status here is an administrative action: it never moves, stops or powers off a robot." />
      {list.isLoading ? <p role="status" className="text-sm text-ink-muted">Loading robots…</p> : null}
      {list.isError ? <p role="alert" className="text-sm text-danger">{message(list.error)}</p> : null}
      {list.isSuccess && list.data.length === 0 ? <EmptyState title="No robots yet" description="A System Administrator registers a robot and assigns it to your school." /> : null}
      <ul className="grid gap-4 lg:grid-cols-2">
        {(list.data ?? []).map((robot) => (
          <li key={robot.id} className="min-w-0 rounded-xl border border-line bg-surface p-5" aria-label={`${robot.name} ${robot.serialNo}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-ink">{robot.name}</h2>
                <p className="text-sm text-ink-muted">{robot.modelName} · <span className="font-mono">{robot.serialNo}</span></p>
              </div>
              <Button variant="secondary" onClick={() => setDetailId(robot.id)}>View details</Button>
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
              <div><dt className="text-ink-muted">Status</dt><dd className="mt-1"><Badge tone={ADMIN[robot.adminState][1]}>{ADMIN[robot.adminState][0]}</Badge></dd></div>
              <div><dt className="text-ink-muted">Connectivity</dt><dd className="mt-1"><Badge tone={CONNECTIVITY[robot.connectivity][1]}>{CONNECTIVITY[robot.connectivity][0]}</Badge></dd></div>
              <div><dt className="text-ink-muted">Usage</dt><dd className="mt-1 font-medium text-ink">{USAGE[robot.usage]}</dd></div>
            </dl>
            <p className="mt-3 text-sm text-ink-muted">Edge: {robot.edgeDevices.length ? robot.edgeDevices.map((d) => `${d.name} (${d.status})`).join(', ') : 'not paired'}</p>
            <p className="text-sm text-ink-muted">Classrooms: {robot.allocations.length ? robot.allocations.map((a) => a.classroomName).join(', ') : 'none'}</p>
            <p className="text-sm text-ink-muted">Lab Session: {robot.labSession ? `${robot.labSession.state} · ${robot.labSession.classroomName}` : 'none'}</p>
            {OWNERSHIP_NOTICE[robot.ownership] ? <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm text-ink">{OWNERSHIP_NOTICE[robot.ownership]}</p> : null}
            {robot.manageable && robot.adminState !== 'retired' ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {robot.adminState === 'available' ? <Button variant="secondary" onClick={() => open({ kind: 'disable', robot })}>Disable</Button> : null}
                {robot.adminState === 'disabled' ? <Button variant="secondary" onClick={() => open({ kind: 'reactivate', robot })}>Reactivate</Button> : null}
                <Button variant="secondary" onClick={() => open({ kind: 'retire', robot })}>Retire</Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {detail ? (
        <Dialog open onClose={() => setDetailId('')} title={`${detail.name} · ${detail.serialNo}`} size="lg">
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-ink-muted">Resource ID</dt><dd className="break-all font-mono text-ink">{detail.id}</dd>
              <dt className="text-ink-muted">Model</dt><dd className="text-ink">{detail.modelName}</dd>
              <dt className="text-ink-muted">Serial number</dt><dd className="font-mono text-ink">{detail.serialNo}</dd>
              <dt className="text-ink-muted">Firmware</dt><dd className="text-ink">{detail.firmwareVersion ?? 'not recorded'}</dd>
              <dt className="text-ink-muted">School</dt><dd className="text-ink">{detail.school.name}</dd>
            </dl>
            <section aria-label="Edge pairing">
              <h3 className="font-semibold text-ink">Edge pairing</h3>
              <ul className="mt-1 space-y-1 text-ink-muted">
                {detail.edgeDevices.length === 0 ? <li>No Edge device is paired with this robot.</li> : null}
                {detail.edgeDevices.map((device) => <li key={device.id}>{device.name} · {device.status} · {lastSeen(device.lastSeenAt)}</li>)}
              </ul>
              <Link className="mt-1 inline-block text-accent underline" to="/school/devices">Manage Edge devices</Link>
            </section>
            <section aria-label="Classroom allocations">
              <h3 className="font-semibold text-ink">Classroom allocations</h3>
              <ul className="mt-1 space-y-2">
                {detail.allocations.length === 0 ? <li className="text-ink-muted">Not allocated to any classroom.</li> : null}
                {detail.allocations.map((item) => (
                  <li key={item.classroomId} className="flex items-center justify-between gap-3">
                    <Link className="text-accent underline" to={`/school/classrooms/${item.classroomId}`}>{item.classroomName}</Link>
                    <Button variant="secondary" onClick={() => open({ kind: 'release', robot: detail, classroomId: item.classroomId, classroomName: item.classroomName })}>Release</Button>
                  </li>
                ))}
              </ul>
              <Link className="mt-2 inline-block text-accent underline" to="/school/classrooms">Allocate from a classroom</Link>
            </section>
          </div>
        </Dialog>
      ) : null}
      <ConfirmDialog open={confirm.isOpen} tone={target?.kind === 'reactivate' ? 'primary' : 'danger'} loading={confirm.pending} error={confirm.error} title={copy?.title ?? ''} description={copy?.body ?? ''} confirmLabel={copy?.label ?? 'Confirm'}
        onCancel={confirm.cancel}
        onConfirm={() => { if (target?.kind !== 'retire' || serial.trim() === target.robot.serialNo) void confirm.run((item) => run.mutateAsync(item)); }}>
        {target?.kind === 'retire' ? <Field label={`Type ${target.robot.serialNo} to confirm`}>{(p) => <input {...p} className={inputClasses} value={serial} onChange={(event) => setSerial(event.target.value)} autoComplete="off" />}</Field> : undefined}
      </ConfirmDialog>
    </div>
  );
}
