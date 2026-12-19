import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpenIcon,
  DownloadIcon,
  FolderOpenIcon, LibraryIcon,
  PlusIcon,
  UploadIcon,
} from 'lucide-react';
import { Button, CLEAR_GHOST } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { catalogApi, type ApiCourse } from '../../lib/api';
import { ArchiveCourseDialog } from '../../components/authoring/ArchiveCourseDialog';
import { CourseManagementList } from '../../components/authoring/CourseManagementList';
import { MediaAssetLibraryModal } from '../../components/authoring/MediaAssetLibraryModal';
import { publishNotice } from '../../lib/publishNotice';
import { PUBLISH_DENIED_MESSAGE, useCanPublishCourses } from '../../lib/coursePublishing';
import { EXPORT_DENIED_MESSAGE, useCanExportCourses, useCourseExport } from '../../lib/courseExport';
import { ImportCourseDialog } from '../../components/authoring/ImportCourseDialog';
import { importTargets, useCourseTemplateDownload } from '../../lib/courseImport';
import { ActionMenu } from '../../components/ui/ActionMenu';
import { useOptionalRole } from '../../contexts/RoleContext';

const message = (e: unknown) => (e instanceof Error ? e.message : 'Could not update course.');

export function AdminCourses() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const qc = useQueryClient();

  const [selected, setSelected] = useState<ApiCourse | null>(null);
  const [courseToArchive, setCourseToArchive] = useState<ApiCourse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const navigate = useNavigate();
  const canPublish = useCanPublishCourses();
  const canExport = useCanExportCourses();
  const roleCtx = useOptionalRole();
  const targets = roleCtx ? importTargets(roleCtx.role, roleCtx.memberships) : { global: true, schools: [] as string[] };
  const canImport = targets.global || targets.schools.length > 0;
  const [importOpen, setImportOpen] = useState(false);
  const downloadTemplate = useCourseTemplateDownload({ onSuccess: (name) => { setError(null); setNotice(`${name} downloaded. Fill it in, then use Import Course.`); }, onError: (message) => { setNotice(null); setError(message); } });
  // Export is read-only: it downloads the saved course as a file and changes nothing.
  const exportCourse = useCourseExport({
    onSuccess: (fileName) => { setError(null); setNotice(`Exported ${fileName}. The course was not changed.`); },
    onError: (message) => { setNotice(null); setError(message); },
  });
  // Create / edit / curriculum all live in the full-page Course Builder; this page only lists and navigates.
  const openBuilder = (courseId: string | 'new', tab?: 'details' | 'curriculum') =>
    navigate(courseId === 'new' ? '/admin/courses/new' : `/admin/courses/${courseId}?tab=${tab ?? 'curriculum'}`);
  const [mediaLibraryOpen, setMediaLibraryOpen] = useState(false);
  // Learning Media is stored per course in private object storage, so the library opens for the selected course only.
  const openMediaLibrary = () => {
    if (!selected) { setError('Select a course first to manage its learning media.'); return; }
    setError(null);
    setMediaLibraryOpen(true);
  };

  const coursesQuery = useQuery({
    queryKey: ['admin', 'courses'],
    queryFn: () => catalogApi.courses(token, 1, 100),
    enabled: Boolean(token),
  });

  const allCourses = coursesQuery.data?.items ?? [];

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'courses'] });

  const publish = useMutation({
    mutationFn: (id: string) => catalogApi.publishGlobalCourse(id, token),
    onSuccess: async (updated) => {
      await refresh();
      setSelected(updated);
      setError(null);
      setNotice(publishNotice(updated));
    },
    onError: (e) => setError(message(e)),
  });

  const choose = (course: ApiCourse) => {
    setSelected(course);
    setError(null);
    setNotice(null);
  };

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8 md:py-9">
      <PageHeader
        eyebrow="Global course catalog"
        title="Course Management"
        description="Manage courses and curriculum across the VISTA platform."
        actions={
          <div className="flex flex-wrap gap-2">
            {canImport && <Button variant="secondary" icon={<UploadIcon className="h-4 w-4" />} onClick={() => { setError(null); setNotice(null); setImportOpen(true); }}>Import Course</Button>}
            {canImport && <ActionMenu label="More course actions" items={[{ kind: 'button', label: 'Download Course Template', icon: <DownloadIcon className="h-4 w-4" />, disabled: downloadTemplate.isPending, onSelect: () => { setError(null); setNotice(null); downloadTemplate.mutate(); } }]} />}
            <Button
              variant="primary"
              icon={<PlusIcon className="h-4 w-4" />}
              onClick={() => openBuilder('new')}
            >
              Create Course
            </Button>
          </div>
        }
      />

      {error && (
        <p role="alert" className="mt-5 rounded-lg border border-danger/20 bg-danger-soft p-3 text-sm text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-5 rounded-lg border border-accent/20 bg-accent-soft p-3 text-sm text-ink">
          {notice}
        </p>
      )}

      <CourseManagementList
        courses={allCourses}
        loading={coursesQuery.isLoading}
        emptyDescription="Create your first canonical global course to begin authoring curriculum."
        selectedCourseId={selected?.id}
        onSelect={choose}
        renderResources={(firstVisibleCourse) => (
          <section aria-label="Course builder resources" className="mt-3 flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              variant="ghost" className={CLEAR_GHOST}
              icon={<BookOpenIcon className="h-4 w-4" aria-hidden />}
              disabled={!firstVisibleCourse}
              onClick={() => {
                const target = selected ?? firstVisibleCourse;
                if (target) openBuilder(target.id);
              }}
            >
              Open Course Builder
            </Button>
            <Button size="sm" variant="ghost" className={CLEAR_GHOST} icon={<FolderOpenIcon className="h-4 w-4" aria-hidden />} onClick={openMediaLibrary}>
              Open File Library
            </Button>
            <Button size="sm" variant="ghost" className={CLEAR_GHOST} icon={<LibraryIcon className="h-4 w-4" aria-hidden />} onClick={openMediaLibrary}>
              Open Asset Library
            </Button>
          </section>
        )}
        renderActions={(course) => (
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => openBuilder(course.id, 'curriculum')}
            >
              Manage curriculum
            </Button>
            <Button
              size="sm"
              variant="ghost" className={CLEAR_GHOST}
              onClick={() => openBuilder(course.id, 'details')}
            >
              Edit details
            </Button>
            <Button
              size="sm"
              variant="ghost" className={CLEAR_GHOST}
              icon={<DownloadIcon className="h-4 w-4" aria-hidden />}
              aria-label={`Export ${course.title}`}
              onClick={() => { setError(null); setNotice(null); exportCourse.mutate(course.id); }}
              disabled={!canExport(course.organizationId) || exportCourse.isPending}
              title={!canExport(course.organizationId) ? EXPORT_DENIED_MESSAGE : 'Download this course as a package file'}
              loading={exportCourse.isPending && exportCourse.variables === course.id}
            >
              Export
            </Button>
            {course.status === 'draft' && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => publish.mutate(course.id)}
                disabled={!canPublish}
                title={!canPublish ? PUBLISH_DENIED_MESSAGE : undefined}
                loading={publish.isPending && selected?.id === course.id}
              >
                Publish
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost" className={CLEAR_GHOST}
              onClick={() => setCourseToArchive(course)}
              disabled={course.status === 'archived'}
            >
              Archive
            </Button>
          </>
        )}
      />

      <ArchiveCourseDialog
        course={courseToArchive}
        token={token}
        onClose={() => setCourseToArchive(null)}
        onArchived={async (updated) => {
          await refresh();
          setSelected(updated);
          setError(null);
          setNotice('Course archived successfully.');
        }}
        onOpenAuthoring={(id) => { void refresh(); openBuilder(id); }}
      />

      {selected && (
        <MediaAssetLibraryModal
          readOnly={Boolean(selected.curriculum_locked) || selected.status === 'archived'}
          open={mediaLibraryOpen}
          onClose={() => setMediaLibraryOpen(false)}
          courseId={selected.id}
          token={token}
        />
      )}

      <ImportCourseDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        token={token}
        schools={targets.schools}
        isGlobal={targets.global}
        onImported={(result) => {
          setImportOpen(false);
          void qc.invalidateQueries({ queryKey: ['admin', 'courses'] });
          navigate(`/admin/courses/${result.courseId}?tab=curriculum`);
        }}
      />
    </main>
  );
}
