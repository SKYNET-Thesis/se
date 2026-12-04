import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, catalogApi, type ApiCourse } from '../../lib/api';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface Props {
  course: ApiCourse | null;
  token: string;
  onClose: () => void;
  onArchived: (course: ApiCourse) => void | Promise<void>;
  onOpenAuthoring: (courseId: string) => void;
}

type RetirementMode = 'remove' | 'replace';

export function ArchiveCourseDialog({ course, token, onClose, onArchived, onOpenAuthoring }: Props) {
  const [prerequisiteBlocked, setPrerequisiteBlocked] = useState(false);
  const [mode, setMode] = useState<RetirementMode>();
  const courseId = course?.id;
  const options = useQuery({
    queryKey: ['admin', 'courses', 'archive-options', courseId],
    queryFn: () => catalogApi.courseArchiveOptions(courseId ?? '', token),
    enabled: Boolean(courseId && token),
    retry: false,
  });
  const archive = useMutation({
    mutationFn: (id: string) => mode ? catalogApi.archiveGlobalCourse(id, token, mode) : catalogApi.archiveGlobalCourse(id, token),
    onSuccess: (updated) => { close(); void onArchived(updated); },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'COURSE_ARCHIVE_PREREQUISITE') setPrerequisiteBlocked(true);
    },
  });
  const replacement = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: 'assessment' | 'course' }) => kind === 'assessment'
      ? catalogApi.preparePrerequisiteAssessment(id, token) : catalogApi.createCourseVersion(id, token),
    onSuccess: ({ id }) => { close(); onOpenAuthoring(id); },
  });
  const pending = archive.isPending || replacement.isPending;
  const showPrerequisiteOptions = prerequisiteBlocked || options.data?.hasReferences;

  function chooseMode(next: RetirementMode) {
    archive.reset();
    setMode(next);
  }

  function close() {
    archive.reset();
    replacement.reset();
    setMode(undefined);
    setPrerequisiteBlocked(false);
    onClose();
  }

  return <ConfirmDialog
    open={course !== null}
    title="Archive this course?"
    description={<>
      <p>Archiving {course?.title} removes it from the catalog and freezes curriculum changes.</p>
      {options.isLoading && <p className="mt-3">Checking prerequisite references…</p>}
      {archive.error && <p role="alert" className="mt-3 text-danger">{archive.error.message}</p>}
      {showPrerequisiteOptions && course && (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending} aria-pressed={mode === 'remove'} onClick={() => chooseMode('remove')}>
              Remove from prerequisites
            </Button>
            {course.status === 'published' && <>
              <Button size="sm" disabled={pending} aria-pressed={mode === 'replace'} onClick={() => chooseMode('replace')}>
                Use latest published replacement
              </Button>
              <Button size="sm" disabled={pending} loading={replacement.isPending && replacement.variables?.kind === 'course'} onClick={() => replacement.mutate({ id: course.id, kind: 'course' })}>
                Create replacement course
              </Button>
              <Button size="sm" disabled={pending} loading={replacement.isPending && replacement.variables?.kind === 'assessment'} onClick={() => replacement.mutate({ id: course.id, kind: 'assessment' })}>
                Create replacement assessment
              </Button>
            </>}
          </div>
          {mode === 'remove' && <p>Confirm to remove this prerequisite from every affected draft and published course. You need authoring permission for all of them.</p>}
          {mode === 'replace' && <p>Confirm to use the latest published version. Schools delivering dependent courses need an active offering of that version.</p>}
          {!mode && course.status === 'published' && <p>Publish and offer a replacement course, or publish a replacement quiz and open its classroom enrollment, then return to archive.</p>}
          {replacement.error && <p role="alert" className="text-danger">{replacement.error.message}</p>}
        </div>
      )}
    </>}
    confirmLabel={mode === 'remove' ? 'Remove and archive' : mode === 'replace' ? 'Replace and archive' : 'Archive course'}
    loading={pending}
    confirmDisabled={options.isLoading}
    onCancel={close}
    onConfirm={() => { if (course) archive.mutate(course.id); }}
  />;
}
