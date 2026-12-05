import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { ArchiveCourseDialog } from '../../components/authoring/ArchiveCourseDialog';
import { CourseManagementList } from '../../components/authoring/CourseManagementList';
import { Button, buttonClasses } from '../../components/ui/Button';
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
  const [courseToArchive, setCourseToArchive] = useState<ApiCourse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const courses = useQuery({
    queryKey: schoolAdminKeys.courses(organizationId),
    queryFn: () => educationAdminApi.courses(organizationId, token),
    enabled: Boolean(organizationId && token),
  });
  const builderUrl = (id: string, tab: 'details' | 'curriculum') =>
    `/school/courses/${id}?tab=${tab}`;
  const hasOtherActiveSchool = memberships.some(item => item.status === 'active' && item.organizationId !== organizationId);
  const createUrl = hasOtherActiveSchool
    ? `/school/courses/new?${new URLSearchParams({ organizationId })}`
    : '/school/courses/new';
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: schoolAdminKeys.courses(organizationId) }),
    queryClient.invalidateQueries({ queryKey: ['admin', 'courses'] }),
  ]);
  return <main className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8 md:py-9">
    <PageHeader eyebrow="School course catalog" title="Course Management" description="Manage the courses owned by your organization. An instructor publishes your drafts."
      actions={courses.isSuccess && <Link className={buttonClasses('primary')} to={createUrl}>
        <PlusIcon className="h-4 w-4" aria-hidden /> Create Course
      </Link>}
    />
    {courses.error && <p role="alert" className="mt-5 rounded-lg border border-danger/20 bg-danger-soft p-3 text-sm text-danger">{courses.error.message}</p>}
    {notice && <p role="status" className="mt-5 rounded-lg border border-accent/20 bg-accent-soft p-3 text-sm text-ink">{notice}</p>}
    {(courses.isLoading || courses.data) && (
      <CourseManagementList
        courses={courses.data ?? []}
        loading={courses.isLoading}
        totalDescription="Organization courses"
        emptyDescription="Create your first school course to begin authoring curriculum."
        renderActions={(course) => (
          <>
            <Link className={buttonClasses('secondary', 'sm')} to={builderUrl(course.id, 'curriculum')}>
              {course.status === 'archived' ? 'View curriculum' : 'Manage curriculum'}
            </Link>
            {course.status !== 'archived' && <>
              <Link className={buttonClasses('secondary', 'sm')} to={builderUrl(course.id, 'details')}>Edit details</Link>
              <Button size="sm" variant="danger" onClick={() => { setNotice(null); setCourseToArchive(course); }}>Archive</Button>
            </>}
          </>
        )}
      />
    )}
    <ArchiveCourseDialog course={courseToArchive} token={token} onClose={() => setCourseToArchive(null)}
      onArchived={async () => { await refresh(); setNotice('Course archived.'); }}
      onOpenAuthoring={(id) => { void refresh(); navigate(builderUrl(id, 'curriculum')); }} />
  </main>;
}
