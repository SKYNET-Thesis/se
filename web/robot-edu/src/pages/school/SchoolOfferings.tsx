import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarIcon, CheckCircle2Icon, PencilIcon, PlusIcon, RadioIcon, UsersIcon } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useConfirmAction } from '../../hooks/useConfirmAction';
import { ApiError, educationAdminApi, userErrorMessage, type ApiOffering } from '../../lib/api';
import { toast } from 'sonner';
import { schoolAdminKeys } from '../../queries/schoolAdminQueries';
import { activationBlocker, isOfferingEnded, offeringAssignmentNote, offeringStatusLabel } from '../../lib/offeringStatus';

const toDateInputValue = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');

const formatDate = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

/** F01/F04 apply to reactivation too: warn before deactivating an offering that could not be activated again as it is. */
const cannotReactivateNow = (offering: ApiOffering) => {
  const blocker = activationBlocker({ ...offering, status: 'draft' });
  return blocker ? `As it is now, this offering could not be activated again. ${blocker}` : null;
};

export function SchoolOfferings() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const organizationId = memberships.find(item => item.roleCode === 'school_admin' && item.status === 'active')?.organizationId ?? '';
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<ApiOffering | null>(null);
  const activateConfirm = useConfirmAction<ApiOffering>(reason => userErrorMessage(reason, 'Unable to activate the offering. Please try again.'));
  const deactivateConfirm = useConfirmAction<ApiOffering>(reason => userErrorMessage(reason, 'Unable to deactivate the offering. Please try again.'));
  const [error, setError] = useState<string | null>(null);

  const offerings = useQuery({
    queryKey: schoolAdminKeys.offerings(organizationId),
    queryFn: () => educationAdminApi.offerings(organizationId, token),
    enabled: Boolean(organizationId && token),
  });

  const publishedCourses = useQuery({
    queryKey: ['school-admin', organizationId, 'published-courses'],
    queryFn: () => educationAdminApi.publishedCourses(organizationId, token),
    enabled: createOpen && Boolean(organizationId && token),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: schoolAdminKeys.offerings(organizationId) });

  const createOffering = useMutation({
    mutationFn: (body: {
      courseId: string;
      code: string;
      title?: string;
      academicTerm?: string;
      academicYear?: number;
      startAt?: string;
      endAt?: string;
      enrollmentOpenAt?: string;
      enrollmentCloseAt?: string;
      maxStudents?: number;
    }) => educationAdminApi.createCourseOffering(organizationId, token, body),
    // F06: a failure stays inside the open dialog (rendered from the mutation error); success is confirmed after the server answers.
    onSuccess: async () => { toast.success('Offering created.'); setCreateOpen(false); setError(null); await refresh(); },
    // A newer release replaced the chosen course version: reload the choices so the current one can be picked.
    onError: reason => { if (reason instanceof ApiError && reason.code === 'COURSE_VERSION_SUPERSEDED') void publishedCourses.refetch(); },
  });

  const updateOffering = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof educationAdminApi.updateCourseOffering>[3] }) =>
      educationAdminApi.updateCourseOffering(organizationId, id, token, body),
    onSuccess: async () => { toast.success('Offering updated.'); setEditing(null); setError(null); await refresh(); },
  });

  const activateOffering = useMutation({
    mutationFn: (offeringId: string) => educationAdminApi.activateCourseOffering(organizationId, offeringId, token),
    onSuccess: async () => { toast.success('Offering activated.'); await refresh(); },
  });

  const deactivateOffering = useMutation({
    mutationFn: (offeringId: string) => educationAdminApi.deactivateCourseOffering(organizationId, offeringId, token),
    onSuccess: async () => { toast.success('Offering deactivated.'); await refresh(); },
  });

  const submitCreate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const courseId = String(form.get('courseId') ?? '');
    const code = String(form.get('code') ?? '').trim();
    if (!courseId || !code) { setError('Choose a published course and enter an offering code.'); return; }

    const title = String(form.get('title') ?? '').trim() || undefined;
    const academicTerm = String(form.get('academicTerm') ?? '').trim() || undefined;
    const academicYearRaw = form.get('academicYear');
    const academicYear = academicYearRaw ? Number(academicYearRaw) : undefined;
    const startAt = String(form.get('startAt') ?? '').trim() || undefined;
    const endAt = String(form.get('endAt') ?? '').trim() || undefined;
    const enrollmentOpenAt = String(form.get('enrollmentOpenAt') ?? '').trim() || undefined;
    const enrollmentCloseAt = String(form.get('enrollmentCloseAt') ?? '').trim() || undefined;
    const maxStudentsRaw = form.get('maxStudents');
    const maxStudents = maxStudentsRaw ? Number(maxStudentsRaw) : undefined;

    createOffering.mutate({
      courseId,
      code,
      title,
      academicTerm,
      academicYear,
      startAt,
      endAt,
      enrollmentOpenAt,
      enrollmentCloseAt,
      maxStudents,
    });
  };

  const submitEdit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing) return;
    setError(null);
    const form = new FormData(event.currentTarget);
    const code = String(form.get('code') ?? '').trim();
    if (!code) { setError('Offering code cannot be empty.'); return; }

    const title = String(form.get('title') ?? '').trim();
    const academicTerm = String(form.get('academicTerm') ?? '').trim();
    const academicYear = form.get('academicYear') ? Number(form.get('academicYear')) : null;
    const maxStudents = form.get('maxStudents') ? Number(form.get('maxStudents')) : null;
    const changedDate = (name: string, current?: string | null) => {
      const value = String(form.get(name) ?? '');
      return value === toDateInputValue(current) ? undefined : value || null;
    };
    updateOffering.mutate({
      id: editing.id,
      body: {
        code: code === editing.code ? undefined : code,
        title: title === editing.title ? undefined : title,
        academicTerm: academicTerm === (editing.academicTerm ?? '') ? undefined : academicTerm,
        academicYear: academicYear === (editing.academicYear ?? null) ? undefined : academicYear,
        startAt: changedDate('startAt', editing.startAt),
        endAt: changedDate('endAt', editing.endAt),
        enrollmentOpenAt: changedDate('enrollmentOpenAt', editing.enrollmentOpenAt),
        enrollmentCloseAt: changedDate('enrollmentCloseAt', editing.enrollmentCloseAt),
        maxStudents: maxStudents === (editing.maxStudents ?? null) ? undefined : maxStudents,
      },
    });
  };

  return (
    <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10">
      <PageHeader title="Offerings" description="Prepare and activate organization-specific delivery instances for published courses." />
      <section className="mt-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-[-.04em] text-ink">Delivery offerings</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {offerings.isPending ? 'Loading offerings…' : `${offerings.data?.length ?? 0} offering${offerings.data?.length === 1 ? '' : 's'}`}
            </p>
          </div>
          <Button onClick={() => { setError(null); createOffering.reset(); setCreateOpen(true); }} icon={<PlusIcon className="h-4 w-4" />}>
            New offering
          </Button>
        </header>
        {offerings.error instanceof Error && <p role="alert" className="mt-5 rounded-md bg-danger-soft p-3 text-sm text-danger">{offerings.error.message}</p>}
        {offerings.isPending ? (
          <div className="mt-6 grid gap-3">
            {Array.from({ length: 3 }, (_, index) => <div key={index} className="h-20 animate-pulse rounded-lg border border-line bg-sunken/60" />)}
          </div>
        ) : offerings.data?.length === 0 ? (
          <div className="mt-7">
            <EmptyState
              icon={<RadioIcon />}
              title="No offerings yet"
              description="Create an offering from a published course owned by your school or available globally, then activate it before assigning classrooms."
            />
          </div>
        ) : (
          <div className="mt-6 overflow-hidden rounded-xl border border-line bg-surface">
            <div className="divide-y divide-line">
              {offerings.data?.map(offering => (
                <OfferingRow
                  key={offering.id}
                  offering={offering}
                  actionsPending={activateConfirm.pending || deactivateConfirm.pending}
                  onEdit={() => { setError(null); updateOffering.reset(); setEditing(offering); }}
                  onActivate={() => activateConfirm.open(offering)}
                  onDeactivate={() => deactivateConfirm.open(offering)}
                />
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Create Offering Dialog */}
      <Dialog
        open={createOpen}
        onClose={() => { setCreateOpen(false); setError(null); }}
        title="New course offering"
        description="Configure an academic delivery instance for a published course. Offerings start in draft status until activated."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setCreateOpen(false); setError(null); }}>Cancel</Button>
            <Button type="submit" form="create-offering" loading={createOffering.isPending}>Create draft</Button>
          </>
        }
      >
        <form id="create-offering" onSubmit={submitCreate} className="space-y-4">
          <label className="block text-sm font-medium text-ink">
            Published course <span className="text-danger">*</span>
            <select required name="courseId" disabled={publishedCourses.isPending} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm">
              <option value="">{publishedCourses.isPending ? 'Loading published courses…' : 'Select a published course'}</option>
              {publishedCourses.data?.map(course => <option key={course.id} value={course.id}>{course.title} (version {course.version_number ?? 1})</option>)}
            </select>
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">
              Offering code <span className="text-danger">*</span>
              <input required maxLength={80} name="code" placeholder="e.g. SO100-2026-FA" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Title <span className="font-normal text-ink-muted">(optional, defaults to course title)</span>
              <input maxLength={200} name="title" placeholder="e.g. SO-100 Robotics — Fall 2026" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">
              Academic term <span className="font-normal text-ink-muted">(optional)</span>
              <input maxLength={80} name="academicTerm" placeholder="e.g. Fall, Spring, Semester 1" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Academic year <span className="font-normal text-ink-muted">(optional)</span>
              <input type="number" min="2000" max="9999" name="academicYear" placeholder={`e.g. ${new Date().getFullYear()}`} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">
              Course start date <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="startAt" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Course end date <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="endAt" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-sm font-medium text-ink">
              Enrollment open <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="enrollmentOpenAt" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Enrollment close <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="enrollmentCloseAt" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Max students <span className="font-normal text-ink-muted">(optional)</span>
              <input type="number" min="1" max="10000" name="maxStudents" placeholder="e.g. 100" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>
          {(error || createOffering.error) && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error ?? userErrorMessage(createOffering.error, 'Unable to create the offering. Please try again.')}</p>}
        </form>
      </Dialog>

      {/* Edit Offering Dialog */}
      <Dialog
        open={Boolean(editing)}
        onClose={() => { if (!updateOffering.isPending) { setEditing(null); setError(null); } }}
        title="Edit offering"
        size="lg"
        footer={
          <>
            <Button variant="secondary" disabled={updateOffering.isPending} onClick={() => { setEditing(null); setError(null); }}>Cancel</Button>
            <Button type="submit" form="edit-offering" loading={updateOffering.isPending}>Save changes</Button>
          </>
        }
      >
        <form key={editing?.id} id="edit-offering" onSubmit={submitEdit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">
              Offering code <span className="text-danger">*</span>
              <input required maxLength={80} name="code" defaultValue={editing?.code ?? ''} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Title <span className="font-normal text-ink-muted">(optional)</span>
              <input maxLength={200} name="title" defaultValue={editing?.title ?? ''} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">
              Academic term <span className="font-normal text-ink-muted">(optional)</span>
              <input maxLength={80} name="academicTerm" defaultValue={editing?.academicTerm ?? ''} placeholder="e.g. Fall, Spring, Semester 1" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Academic year <span className="font-normal text-ink-muted">(optional)</span>
              <input type="number" min="2000" max="9999" name="academicYear" defaultValue={editing?.academicYear ?? ''} placeholder="e.g. 2026" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">
              Course start date <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="startAt" defaultValue={toDateInputValue(editing?.startAt)} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Course end date <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="endAt" defaultValue={toDateInputValue(editing?.endAt)} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-sm font-medium text-ink">
              Enrollment open <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="enrollmentOpenAt" defaultValue={toDateInputValue(editing?.enrollmentOpenAt)} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Enrollment close <span className="font-normal text-ink-muted">(optional)</span>
              <input type="date" name="enrollmentCloseAt" defaultValue={toDateInputValue(editing?.enrollmentCloseAt)} className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium text-ink">
              Max students <span className="font-normal text-ink-muted">(optional)</span>
              <input type="number" min="1" max="10000" name="maxStudents" defaultValue={editing?.maxStudents ?? ''} placeholder="e.g. 100" className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm" />
            </label>
          </div>
          {(error || updateOffering.error) && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error ?? userErrorMessage(updateOffering.error, 'Unable to save changes. Please try again.')}</p>}
        </form>
      </Dialog>

      <ConfirmDialog
        open={activateConfirm.isOpen}
        tone="primary"
        confirmLabel="Activate"
        title="Activate offering"
        description={`Activate ${activateConfirm.target?.title ?? 'this offering'}? Classrooms can then be assigned to it, and students in those classrooms get access to the course.`}
        loading={activateConfirm.pending}
        error={activateConfirm.error}
        onCancel={activateConfirm.cancel}
        onConfirm={() => { void activateConfirm.run(offering => activateOffering.mutateAsync(offering.id)); }}
      />

      <ConfirmDialog
        open={deactivateConfirm.isOpen}
        confirmLabel="Deactivate"
        title="Deactivate offering"
        description={`Return ${deactivateConfirm.target?.title ?? 'this offering'} to draft? Students will lose course access through its classrooms until it is activated again. Classroom rosters and learning history are kept.`}
        loading={deactivateConfirm.pending}
        error={deactivateConfirm.error}
        onCancel={deactivateConfirm.cancel}
        onConfirm={() => { void deactivateConfirm.run(offering => deactivateOffering.mutateAsync(offering.id)); }}
      >
        {deactivateConfirm.target && cannotReactivateNow(deactivateConfirm.target) && <p className="text-sm text-warn">{cannotReactivateNow(deactivateConfirm.target)}</p>}
      </ConfirmDialog>
    </main>
  );
}

function OfferingRow({ offering, actionsPending, onEdit, onActivate, onDeactivate }: {
  offering: ApiOffering;
  actionsPending: boolean;
  onEdit: () => void;
  onActivate: () => void;
  onDeactivate: () => void;
}) {
  const active = offering.status === 'active';
  const ended = isOfferingEnded(offering);
  const draft = offering.status === 'draft';
  const blocker = activationBlocker(offering);
  const blockerId = `offering-${offering.id}-activation`;
  const note = offeringAssignmentNote(offering);   // same rules as the classroom selector
  const termAndYear = [offering.academicTerm, offering.academicYear].filter(Boolean).join(' ');
  const startDate = formatDate(offering.startAt);
  const endDate = formatDate(offering.endAt);
  const dateRange = startDate && endDate ? `${startDate} – ${endDate}` : startDate ? `Starts ${startDate}` : endDate ? `Ends ${endDate}` : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-ink">{offering.title}</h3>
          {offering.courseVersion !== undefined && <p className="text-xs text-ink-muted">Course version {offering.courseVersion}</p>}
          <span data-testid="offering-status" className={ended ? 'rounded-full bg-sunken px-2.5 py-1 text-xs font-semibold text-ink-muted' : active ? 'rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent-strong' : 'rounded-full bg-warn-soft px-2.5 py-1 text-xs font-semibold text-ink-muted'}>
            {offeringStatusLabel(offering)}
          </span>
          {termAndYear && (
            <span className="rounded-md border border-line bg-sunken px-2 py-0.5 text-xs font-medium text-ink-muted">
              {termAndYear}
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
          {offering.courseTitle && <p>Course <span className="font-medium text-ink">{offering.courseTitle}</span></p>}
          <p>Code <span className="font-medium text-ink">{offering.code}</span></p>
          {dateRange && (
            <p className="flex items-center gap-1">
              <CalendarIcon className="h-3.5 w-3.5 text-ink-subtle" />
              <span>{dateRange}</span>
            </p>
          )}
          {(offering.maxStudents || (offering.enrolledStudents ?? 0) > 0) && (
            <p className="flex items-center gap-1">
              <UsersIcon className="h-3.5 w-3.5 text-ink-subtle" />
              <span>{offering.maxStudents ? `${offering.enrolledStudents ?? 0} of ${offering.maxStudents} places taken` : `${offering.enrolledStudents} students enrolled`}</span>
            </p>
          )}
          {note && <span id={note.blocked ? blockerId : undefined} data-testid="offering-assignment-note">· {note.text}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {(active || draft) && (
          <Button size="sm" variant="secondary" icon={<PencilIcon className="h-3.5 w-3.5" />} disabled={actionsPending} onClick={onEdit}>
            Edit
          </Button>
        )}
        {draft && (
          <Button size="sm" icon={<CheckCircle2Icon className="h-3.5 w-3.5" />} disabled={actionsPending || blocker !== null} aria-describedby={blocker ? blockerId : undefined} onClick={onActivate}>
            Activate
          </Button>
        )}
        {active && (
          <Button size="sm" variant="secondary" disabled={actionsPending} onClick={onDeactivate}>
            Deactivate
          </Button>
        )}
      </div>
    </div>
  );
}
