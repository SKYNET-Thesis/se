import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckIcon, MinusIcon, ShieldIcon } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { educationAdminApi, type ApiSchoolRole } from '../../lib/api';
import { capabilityGroups, hasTask, KEY_TASKS, SCHOOL_ROLES, type Capability } from '../../lib/permissionLabels';

const roleName = (role: ApiSchoolRole) => SCHOOL_ROLES.find((item) => item.code === role.code)?.name ?? role.code;
const memberCount = (count: number) => `${count} active ${count === 1 ? 'member' : 'members'}`;

/** Read-only overview of what each school role can do. Permissions are defined by the platform and enforced by the server. */
export function SchoolRoles() {
  const { session } = useSupabaseSession(); const { memberships } = useRole(); const token = session?.access_token ?? '';
  const organizationId = memberships.find((item) => item.roleCode === 'school_admin' && item.status === 'active')?.organizationId ?? '';
  const roles = useQuery({ queryKey: ['school-admin', organizationId, 'roles'], queryFn: () => educationAdminApi.schoolRoles(organizationId, token), enabled: Boolean(organizationId && token) });
  const all = roles.data ?? [];
  // Only the roles used inside a school. Platform roles (developer, researcher, …) exist on the server but are not part of school administration.
  const schoolRoles = SCHOOL_ROLES.map((item) => all.find((role) => role.code === item.code)).filter((role): role is ApiSchoolRole => Boolean(role));

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8 md:py-9">
      <PageHeader title="Roles & permissions" description="What each role can do in your school. Permissions are set by the platform and enforced by the server; they cannot be changed here." />
      {roles.isLoading ? <RolesSkeleton /> : null}
      {roles.isError ? (
        <div className="mt-6 rounded-lg border border-danger/30 bg-surface p-5">
          <p role="alert" className="text-sm text-danger">{roles.error instanceof Error ? roles.error.message : 'Roles could not be loaded.'}</p>
          <Button className="mt-3" size="sm" variant="secondary" onClick={() => void roles.refetch()}>Retry</Button>
        </div>
      ) : null}
      {roles.isSuccess && schoolRoles.length === 0 ? <EmptyState className="mt-6 rounded-lg border border-dashed border-line-strong" icon={<ShieldIcon />} title="School roles are not available" description="The School Administrator, Instructor and Student roles were not returned for this school. Roles are managed by the platform; contact VISTA support." /> : null}
      {schoolRoles.length > 0 ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          {schoolRoles.map((role) => <RoleCard key={role.code} role={role} />)}
        </div>
      ) : null}
      {schoolRoles.length > 1 ? <CompareRoles roles={schoolRoles} /> : null}
    </div>
  );
}

function RoleCard({ role }: { role: ApiSchoolRole }) {
  const headingId = useId();
  const description = SCHOOL_ROLES.find((item) => item.code === role.code)?.description;
  const groups = capabilityGroups(role.permissions, role.code);
  return (
    <section aria-labelledby={headingId} className="flex flex-col rounded-lg border border-line bg-surface p-5" data-testid="role-card">
      <h2 id={headingId} className="text-lg font-semibold text-ink">{roleName(role)}</h2>
      <p className="mt-0.5 text-sm text-ink-muted">{memberCount(role.memberCount)}</p>
      {description ? <p className="mt-3 text-sm leading-6 text-ink">{description}</p> : null}
      {groups.length === 0 ? <p className="mt-4 text-sm text-ink-muted">This role has no permissions in your school.</p> : (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          {groups.map((group) => (
            <div key={group.id}>
              <h3 className="text-sm font-semibold text-ink-muted">{group.label}</h3>
              <ul className="mt-1.5 space-y-1" aria-label={`${roleName(role)}: ${group.label}`}>
                {group.capabilities.map((capability) => <CapabilityItem key={`${capability.codes.join()}:${capability.label}`} capability={capability} raw={group.id === 'other'} />)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** One plain-language capability. The technical code appears only on hover or keyboard focus. */
function CapabilityItem({ capability, raw }: { capability: Capability; raw: boolean }) {
  const tooltipId = useId();
  const codes = capability.codes.join(', ');
  return (
    <li tabIndex={0} aria-describedby={raw ? undefined : tooltipId} className="group relative flex items-start gap-2 rounded-sm text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden />
      <span className={raw ? 'break-all font-mono text-[13px] text-ink-muted' : undefined}>{capability.label}</span>
      {raw ? null : (
        <span id={tooltipId} role="tooltip" data-testid="permission-code" className="pointer-events-none absolute left-6 top-full z-10 mt-1 hidden max-w-[min(18rem,80vw)] break-all rounded-md bg-ink px-2 py-1 font-mono text-[11px] text-canvas shadow-pop group-hover:block group-focus:block">
          {codes}
        </span>
      )}
    </li>
  );
}

function CompareRoles({ roles }: { roles: ApiSchoolRole[] }) {
  return (
    <section aria-labelledby="compare-roles" className="mt-8 rounded-lg border border-line bg-surface p-5">
      <h2 id="compare-roles" className="text-lg font-semibold text-ink">Compare roles</h2>
      <p className="mt-1 text-sm text-ink-muted">The main tasks in a school and which role can do them, from the permissions each role holds.</p>
      <div className="relative mt-4 overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead><tr className="border-b border-line text-ink-muted"><th scope="col" className="py-2 pr-3 font-medium">Task</th>{roles.map((role) => <th key={role.code} scope="col" className="px-3 py-2 text-center font-medium">{roleName(role)}</th>)}</tr></thead>
          <tbody>
            {KEY_TASKS.map((task) => (
              <tr key={task.label} className="border-b border-line last:border-0">
                <th scope="row" className="py-2 pr-3 font-normal text-ink">{task.label}</th>
                {roles.map((role) => {
                  const allowed = hasTask(role.permissions, task);
                  return (
                    <td key={role.code} className="px-3 py-2 text-center">
                      {allowed ? <CheckIcon className="mx-auto h-4 w-4 text-ok" aria-hidden /> : <MinusIcon className="mx-auto h-4 w-4 text-ink-subtle" aria-hidden />}
                      <span className="sr-only">{allowed ? 'Yes' : 'No'}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function RolesSkeleton() {
  return <div role="status" aria-label="Loading roles" className="mt-6 grid animate-pulse gap-4 lg:grid-cols-3">{[1, 2, 3].map((item) => <div key={item} className="h-64 rounded-lg bg-sunken" />)}</div>;
}
