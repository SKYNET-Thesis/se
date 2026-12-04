import { useMutation } from '@tanstack/react-query';
import { ApiError, catalogApi, type ApiCourse } from '../../lib/api';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface Props {
  course: ApiCourse | null;
  token: string;
  onClose: () => void;
  onArchived: (course: ApiCourse) => void | Promise<void>;
  onOpenAssessment: (courseId: string) => void;
}

export function ArchiveCourseDialog({ course, token, onClose, onArchived, onOpenAssessment }: Props) {
  const archive = useMutation({
    mutationFn: (id: string) => catalogApi.archiveGlobalCourse(id, token),
    onSuccess: (updated) => { close(); void onArchived(updated); },
  });
  const replacement = useMutation({
    mutationFn: (id: string) => catalogApi.preparePrerequisiteAssessment(id, token),
    onSuccess: ({ id }) => { close(); onOpenAssessment(id); },
  });
  const pending = archive.isPending || replacement.isPending;
  const prerequisiteBlocked = archive.error instanceof ApiError && archive.error.code === 'COURSE_ARCHIVE_PREREQUISITE';

  function close() {
    archive.reset();
    replacement.reset();
    onClose();
  }

  return <ConfirmDialog
    open={course !== null}
    title="Archive this course?"
    description={<>
      <p>Archiving {course?.title} removes it from the catalog and freezes curriculum changes.</p>
      {archive.error && <p role="alert" className="mt-3 text-danger">{archive.error.message}</p>}
      {prerequisiteBlocked && course && (
        <div className="mt-4 space-y-2">
          <p>Publish the replacement quiz, then open enrollment and publish its classroom delivery at each affected school before retrying the archive.</p>
          <Button size="sm" disabled={archive.isPending} loading={replacement.isPending} onClick={() => replacement.mutate(course.id)}>
            Create replacement assessment
          </Button>
          {replacement.error && <p role="alert" className="text-danger">{replacement.error.message}</p>}
        </div>
      )}
    </>}
    confirmLabel="Archive course"
    loading={pending}
    onCancel={close}
    onConfirm={() => { if (course) archive.mutate(course.id); }}
  />;
}
