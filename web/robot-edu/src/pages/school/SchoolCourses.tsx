import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenIcon, PlusIcon, SearchIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { ArchiveCourseDialog } from '../../components/authoring/ArchiveCourseDialog';
import { Button, buttonClasses } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { educationAdminApi, type ApiCourse } from '../../lib/api';
import { schoolAdminKeys } from '../../queries/schoolAdminQueries';

export function SchoolCourses() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const organizationId = memberships.find(item => item.roleCode === 'school_admin' && item.status === 'active')?.organizationId ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [courseToArchive, setCourseToArchive] = useState<ApiCourse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const courses = useQuery({
    queryKey: schoolAdminKeys.courses(organizationId),
    queryFn: () => educationAdminApi.courses(organizationId, token),
    enabled: Boolean(organizationId && token),
  });
  const builderUrl = (id: string, tab: 'details' | 'curriculum') =>
    `/admin/courses/${id}?${new URLSearchParams({ organizationId, tab })}`;
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: schoolAdminKeys.courses(organizationId) }),
    queryClient.invalidateQueries({ queryKey: ['admin', 'courses'] }),
  ]);
  const visibleCourses = (courses.data ?? []).filter(course => {
    const term = search.trim().toLowerCase();
    return !term || `${course.title} ${course.description ?? ''}`.toLowerCase().includes(term);
  });

  return <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10">
    <PageHeader title="Courses" description="Manage the courses owned by your organization. An instructor publishes your drafts."
      actions={courses.isSuccess && <Link className={buttonClasses('primary')} to={builderUrl('new', 'details')}>
        <PlusIcon className="h-4 w-4" aria-hidden /> Create Course
      </Link>}
    />
    {courses.error && <p role="alert" className="mt-5 rounded-md bg-danger-soft p-3 text-sm text-danger">{courses.error.message}</p>}
    {notice && <p role="status" className="mt-5 rounded-md bg-accent-soft p-3 text-sm text-ink">{notice}</p>}
    <section className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h2 className="text-2xl font-semibold tracking-[-.04em] text-ink">Organization courses</h2><p className="mt-1 text-sm text-ink-muted">{courses.isPending ? 'Loading courses…' : `${visibleCourses.length} course${visibleCourses.length === 1 ? '' : 's'} shown`}</p></div>
        <label className="flex h-10 w-full items-center gap-2 rounded-md border border-line-input bg-surface px-3 text-sm text-ink-muted sm:w-72"><SearchIcon className="h-4 w-4" /><span className="sr-only">Search courses</span><input value={search} onChange={event => setSearch(event.target.value)} className="w-full bg-transparent outline-none" placeholder="Search courses" /></label>
      </div>
      {courses.isLoading && <CourseListSkeleton />}
      {courses.isSuccess && (visibleCourses.length === 0
        ? <div className="mt-7"><EmptyState icon={<BookOpenIcon />} title={courses.data.length ? 'No matching courses' : 'No organization courses'} description={courses.data.length ? 'Try a different search.' : 'Courses created for your organization will appear here.'} /></div>
        : <div className="mt-6 grid gap-4 md:grid-cols-2">{visibleCourses.map((course) => (
          <CourseCard key={course.id} course={course} curriculumUrl={builderUrl(course.id, 'curriculum')} detailsUrl={builderUrl(course.id, 'details')}
            onArchive={() => { setNotice(null); setCourseToArchive(course); }} />
        ))}</div>)}
    </section>
    <ArchiveCourseDialog course={courseToArchive} token={token} onClose={() => setCourseToArchive(null)}
      onArchived={async () => { await refresh(); setNotice('Course archived.'); }}
      onOpenAuthoring={(id) => { void refresh(); navigate(builderUrl(id, 'curriculum')); }} />
  </main>;
}

function CourseCard({ course, curriculumUrl, detailsUrl, onArchive }: { course: ApiCourse; curriculumUrl: string; detailsUrl: string; onArchive: () => void }) {
  return <article className="rounded-xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
    <div className="flex items-start justify-between gap-4">
      <div>
        <h3 className="text-xl font-semibold tracking-[-.02em] text-ink">{course.title}</h3>
        {course.version_number !== undefined && <p className="mt-1 text-xs text-ink-subtle">Version {course.version_number}</p>}
      </div>
      <span className="rounded-full bg-sunken px-2.5 py-1 text-xs font-semibold capitalize text-ink-muted">{course.status}</span>
    </div>
    <p className="mt-3 min-h-12 text-sm leading-6 text-ink-muted">{course.description || 'No description provided.'}</p>
    <div className="mt-5 flex flex-wrap gap-2">
      <Link className={buttonClasses('secondary', 'sm')} to={curriculumUrl}>{course.status === 'archived' ? 'View curriculum' : 'Manage curriculum'}</Link>
      {course.status !== 'archived' && <>
        <Link className={buttonClasses('secondary', 'sm')} to={detailsUrl}>Edit details</Link>
        <Button size="sm" variant="danger" onClick={onArchive}>Archive</Button>
      </>}
    </div>
  </article>;
}

function CourseListSkeleton() {
  return <div className="mt-6 grid gap-4 md:grid-cols-2">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-48 animate-pulse rounded-xl border border-line bg-sunken/60" />)}</div>;
}
