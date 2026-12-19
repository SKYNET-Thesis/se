import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button, CLEAR_GHOST } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError } from '../../lib/api';
import { edgeDevicesApi, type SchoolRobotOption } from '../../lib/edgeDevicesApi';
import { CONNECTIVITY_LABEL, STATUS_LABEL, absoluteApiBase, actionsFor, codeExpired, connectivity, enrollCommand, lastSeenText, validName, type Connectivity, type EdgeDevice } from '../../lib/edgeDevicesModel';

const TONE: Record<Connectivity, 'ok' | 'neutral' | 'warn' | 'danger'> = { online: 'ok', offline: 'warn', waiting: 'neutral', blocked: 'danger' };
type Issued = { deviceName: string; code: string; expiresAt: string; robotName: string | null; done?: string };
const apiBase = () => absoluteApiBase(((import.meta as unknown as { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL) ?? '/api/v1', window.location.origin);

/** School Admin: manage the Edge devices of THEIR school. The enrolment code is shown once, kept only in memory, and never written to storage. */
export function EdgeDevices() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const orgId = useMemo(() => memberships.find((m) => m.status === 'active' && m.roleCode === 'school_admin')?.organizationId ?? null, [memberships]);
  const [devices, setDevices] = useState<EdgeDevice[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [robots, setRobots] = useState<SchoolRobotOption[]>([]);
  const [robotId, setRobotId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [confirming, setConfirming] = useState<{ id: string; reason: string } | null>(null);
  const [copied, setCopied] = useState(false);
  // "Change robot": one request does the whole job, so there is one real loading state and one result; the ref stops a double click from sending it twice.
  const [changing, setChanging] = useState<{ id: string; robotId: string; name: string; error: string | null } | null>(null);
  const changeInFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (!token || !orgId) return;
    try { setDevices(await edgeDevicesApi.list(token, orgId)); setNow(Date.now()); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load the devices.'); }
  }, [token, orgId]);
  useEffect(() => { void refresh(); const id = window.setInterval(() => { void refresh(); }, 10_000); return () => window.clearInterval(id); }, [refresh]);

  useEffect(() => {
    if (!token || !orgId) return;
    // Without the list only a simulation device can be added; the rest of the page does not depend on it.
    edgeDevicesApi.robots(token, orgId).then((rows) => setRobots(rows.filter((r) => r.adminState !== 'retired'))).catch(() => setRobots([]));
  }, [token, orgId]);
  const robotName = (id: string | null) => (id ? robots.find((r) => r.id === id)?.name ?? 'Assigned robot' : null);

  const act = async (key: string, fn: () => Promise<unknown>) => { setBusy(key); setError(null); try { await fn(); await refresh(); } catch (e) { setError(e instanceof ApiError ? e.message : 'The action failed.'); } finally { setBusy(null); } };
  const add = async () => {
    if (!orgId || !validName(name)) return;
    setBusy('add'); setError(null);
    try { const r = await edgeDevicesApi.register(token, orgId, name, robotId || undefined); setIssued({ deviceName: r.device.name, code: r.enrollmentCode, expiresAt: r.enrollmentExpiresAt, robotName: robotName(robotId) }); setName(''); setRobotId(''); setCopied(false); await refresh(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not add the device.'); }
    finally { setBusy(null); }
  };
  const changeRobot = async () => {
    if (!orgId || !changing || changeInFlight.current || !changing.robotId || !validName(changing.name)) return;
    changeInFlight.current = true; setBusy(`c${changing.id}`); setError(null); setChanging({ ...changing, error: null });
    try {
      const r = await edgeDevicesApi.replaceRobot(token, orgId, changing.id, changing.robotId, changing.name);
      setIssued({ deviceName: r.device.name, code: r.enrollmentCode, expiresAt: r.enrollmentExpiresAt, robotName: robotName(changing.robotId), done: `Done. The robot was changed: “${r.replaced.name}” is revoked and “${r.device.name}” is ready for ${robotName(changing.robotId)}.` });
      setChanging(null); setCopied(false); await refresh();
    } catch (e) {
      // Nothing is half-done: the server either replaced the device or changed nothing. Keep the form so the user can fix the cause and try again.
      setChanging((current) => (current ? { ...current, error: e instanceof ApiError ? e.message : 'The robot could not be changed. Nothing was changed; try again.' } : current));
    } finally { changeInFlight.current = false; setBusy(null); }
  };
  // A station for a real robot is set up inside VISTA Lab Station, which takes the code itself; a simulation computer runs the agent command.
  const command = issued ? (issued.robotName ? issued.code : enrollCommand(apiBase(), issued.code)) : '';

  if (!orgId) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="No school to manage" description="Your account has no active School Admin membership." /></div>;
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <PageHeader title="Edge devices" eyebrow={<><Badge tone="accent">SIMULATION ONLY</Badge><Badge tone="outline">No robot is controlled</Badge></>}
        description="Ubuntu computers of your school that run students' Python programs in a sandbox with the MuJoCo simulator. Add a device, enter the one-time code on that computer, and it appears here as Online." />
      {error && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}

      <section aria-label="Add an Edge device" className="space-y-3 rounded-lg border border-line p-4">
        <h2 className="text-sm font-semibold">Add an Edge device</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">Device name<input className="mt-1 block h-9 w-64 rounded-md border border-line bg-surface px-2 text-sm" value={name} maxLength={120} placeholder="e.g. Lab room 1 PC" onChange={(e) => setName(e.target.value)} aria-label="Device name" /></label>
          <label className="text-sm">Robot
            <select className="mt-1 block h-9 w-64 rounded-md border border-line bg-surface px-2 text-sm" value={robotId} onChange={(e) => setRobotId(e.target.value)} aria-label="Robot served by this device">
              <option value="">None (simulation computer)</option>
              {robots.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.serialNo}</option>)}
            </select>
          </label>
          <Button variant="primary" onClick={add} loading={busy === 'add'} disabled={busy !== null || !validName(name)}>Generate enrollment code</Button>
        </div>
        {issued && (
          <div className="space-y-2 rounded-md border border-warn/40 bg-warn-soft p-3" role="status" data-testid="enrollment-panel">
            {issued.done && <p className="text-sm font-semibold text-success" data-testid="change-done">{issued.done}</p>}
            <p className="text-sm font-medium">Enrollment code for “{issued.deviceName}” — shown once, valid until {new Date(issued.expiresAt).toLocaleString()}{codeExpired(issued.expiresAt) ? ' (expired)' : ''}.</p>
            <p className="text-sm text-ink-muted">{issued.robotName ? `For the station of ${issued.robotName}: open VISTA Lab Station → Robot Setup and paste this code.` : 'On the Ubuntu computer, run:'}</p>
            <pre className="overflow-x-auto rounded bg-surface p-2 text-xs" data-testid="enroll-command">{command}</pre>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={async () => { try { await navigator.clipboard.writeText(command); setCopied(true); } catch { setCopied(false); } }}>{copied ? 'Copied' : issued.robotName ? 'Copy code' : 'Copy command'}</Button>
              <Button variant="ghost" size="sm" onClick={() => setIssued(null)}>I have copied it — hide</Button>
            </div>
            <p className="text-xs text-ink-muted">The code works once. If it is lost or expires, use “Re-enroll” on the device to get a new one. Never share it outside your school.</p>
          </div>)}
      </section>

      <section aria-label="Devices of your school">
        <h2 className="mb-2 text-sm font-semibold">Your devices</h2>
        {devices === null ? <div className="h-24 animate-pulse rounded-md bg-sunken" aria-busy="true" /> : devices.length === 0 ? <EmptyState title="No Edge devices yet" description="Add a device above, then enter its code on the Ubuntu computer." /> : (
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full text-left text-sm">
              <thead className="bg-sunken text-sm text-ink-muted [&_th]:font-medium"><tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Connection</th><th className="px-3 py-2">Last heartbeat</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Can run</th><th className="px-3 py-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-line">{devices.map((d) => {
                const c = connectivity(d, now);
                return (
                  <tr key={d.id} data-testid={`device-${d.name}`}>
                    <td className="px-3 py-2 font-medium">{d.name}</td>
                    <td className="px-3 py-2"><Badge tone={TONE[c]} dot>{CONNECTIVITY_LABEL[c]}</Badge></td>
                    <td className="px-3 py-2 text-ink-muted">{lastSeenText(d, now)}</td>
                    <td className="px-3 py-2">{STATUS_LABEL[d.status]}{d.status === 'revoked' && d.revokeReason ? <span className="block text-xs text-ink-muted">{d.revokeReason}</span> : null}</td>
                    <td className="px-3 py-2 text-xs">{c === 'online' ? 'Python + MuJoCo simulation' : '—'}<span className="block text-ink-muted">{d.robotId ? `Robot: ${robotName(d.robotId)}` : 'Physical robot: never'}</span></td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {actionsFor(d.status).includes('suspend') && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act(`s${d.id}`, () => edgeDevicesApi.suspend(token, orgId, d.id))}>Suspend</Button>}
                        {actionsFor(d.status).includes('resume') && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act(`r${d.id}`, () => edgeDevicesApi.resume(token, orgId, d.id))}>Resume</Button>}
                        {actionsFor(d.status).includes('reenroll') && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act(`e${d.id}`, async () => { const r = await edgeDevicesApi.reenroll(token, orgId, d.id); setIssued({ deviceName: d.name, code: r.enrollmentCode, expiresAt: r.enrollmentExpiresAt, robotName: robotName(d.robotId) }); setCopied(false); })}>Re-enroll</Button>}
                        {d.robotId && d.status !== 'revoked' && robots.some((r) => r.id !== d.robotId) && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => { const next = robots.find((r) => r.id !== d.robotId); setChanging({ id: d.id, robotId: next?.id ?? '', name: next ? `${next.name} station` : '', error: null }); }}>Change robot</Button>}
                        {actionsFor(d.status).includes('revoke') && <Button size="sm" variant="ghost" className={CLEAR_GHOST} disabled={busy !== null} onClick={() => setConfirming({ id: d.id, reason: '' })}>Revoke</Button>}
                      </div>
                      {changing?.id === d.id && (
                        <div className="mt-2 w-72 max-w-full space-y-2 rounded border border-line p-2" role="group" aria-label={`Change the robot of ${d.name}`}>
                          <p className="text-xs">Now serving <strong>{robotName(d.robotId)}</strong>. Choose the robot this station should serve instead.</p>
                          <label className="block text-xs">New robot
                            <select className="mt-1 block h-8 w-full rounded border border-line bg-surface px-2 text-xs" value={changing.robotId} aria-label="New robot" onChange={(e) => { const next = robots.find((r) => r.id === e.target.value); setChanging({ ...changing, robotId: e.target.value, name: next ? `${next.name} station` : changing.name, error: null }); }}>
                              {robots.filter((r) => r.id !== d.robotId).map((r) => <option key={r.id} value={r.id}>{r.name} · {r.serialNo}</option>)}
                            </select>
                          </label>
                          <label className="block text-xs">Name of the new device
                            <input className="mt-1 block h-8 w-full rounded border border-line px-2 text-xs" value={changing.name} maxLength={120} aria-label="Name of the new device" onChange={(e) => setChanging({ ...changing, name: e.target.value, error: null })} />
                          </label>
                          <p className="text-xs text-ink-muted">This device is revoked (it keeps its record) and a new device for the chosen robot is created with a one-time code. It is refused, and nothing changes, while the current robot has an open Lab Session or an approved or running program. Calibration, limits and ownership are not touched.</p>
                          {busy === `c${d.id}` && <p role="status" className="text-xs text-ink-muted" data-testid="change-progress">Changing the robot and creating the new code… please wait.</p>}
                          {changing.error && <p role="alert" className="text-xs text-danger">{changing.error}</p>}
                          <div className="flex flex-wrap gap-1">
                            <Button size="sm" variant="danger" loading={busy === `c${d.id}`} disabled={busy !== null || !changing.robotId || !validName(changing.name)} onClick={() => void changeRobot()}>Change robot and generate code</Button>
                            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setChanging(null)}>Cancel</Button>
                          </div>
                        </div>)}
                      {confirming?.id === d.id && (
                        <div className="mt-2 space-y-1 rounded border border-danger/30 p-2" role="group" aria-label={`Revoke ${d.name}`}>
                          <p className="text-xs">Revoking permanently stops this device from receiving jobs. This cannot be undone (register a new device instead).</p>
                          <input className="h-8 w-full rounded border border-line px-2 text-xs" placeholder="Reason (optional)" aria-label="Reason" value={confirming.reason} onChange={(e) => setConfirming({ id: d.id, reason: e.target.value })} />
                          <div className="flex gap-1"><Button size="sm" variant="danger" onClick={() => { const reason = confirming.reason; setConfirming(null); void act(`x${d.id}`, () => edgeDevicesApi.revoke(token, orgId, d.id, reason || undefined)); }}>Confirm revoke</Button><Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button></div>
                        </div>)}
                    </td>
                  </tr>);
              })}</tbody>
            </table>
          </div>)}
      </section>
    </div>);
}
