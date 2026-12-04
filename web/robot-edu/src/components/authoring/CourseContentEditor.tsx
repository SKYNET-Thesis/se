import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangleIcon,
  ChevronRightIcon,
  EyeIcon,
  LayersIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  RocketIcon,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Dialog } from '../ui/Dialog';
import {
  catalogApi,
  curriculumApi,
  type ApiCourse,
} from '../../lib/api';
import type { Lesson, Section, Activity } from '../../pages/admin/CanonicalCurriculumEditor';
import { CourseOutlinePanel } from './CourseOutlinePanel';
import { ReadingDocumentEditor } from './ReadingDocumentEditor';
import { VideoLessonEditor } from './VideoLessonEditor';
import { ProgrammingAssignmentPanel } from './ProgrammingAssignmentPanel';
import { QuizAuthoringPanel } from './QuizAuthoringPanel';
import { MediaAssetLibraryModal } from './MediaAssetLibraryModal';
import { CurriculumItemEditor } from './CurriculumItemEditor';

/** What Preview and the readiness checklist need to know about the curriculum currently open in the editor. */
export interface CurriculumSnapshot {
  lessons: Lesson[];
  sections: Section[];
  selectedLessonId?: string;
}

export interface CourseContentEditorProps {
  course: ApiCourse;
  token: string;
  onDirtyChange?: (dirty: boolean) => void;
  onAuthoringError?: (error: unknown) => void;
  /** Preview and Publish are owned by the parent so there is exactly one publish flow; the buttons render only when provided. */
  onOpenPreview?: (snapshot: CurriculumSnapshot) => void;
  onOpenPublish?: (snapshot: CurriculumSnapshot) => void;
  /** Reports the curriculum currently open so a host that owns Preview/Publish always has an up-to-date snapshot. */
  onSnapshotChange?: (snapshot: CurriculumSnapshot) => void;
  isArchived?: boolean;
}

type NamePrompt =
  | { kind: 'module' }
  | { kind: 'lesson'; lessonId: string }
  | { kind: 'activity'; sectionId: string; type: string };

/** Activity types whose content reference must be an assignment UUID (or none while the activity is still being set up). */
const EVALUATED_TYPES = new Set(['knowledge_check', 'guided_practice', 'simulation', 'challenge', 'physical_lab']);
/** Types whose authored content is `{ version: 1, instructions, learningOutcome?, estimatedMinutes? }` (see activity-content.schema.ts). */
const INSTRUCTION_TYPES = new Set(['demonstration', 'guided_practice', 'simulation', 'challenge', 'physical_lab', 'reflection', 'result']);
/**
 * The API validates any `content` it receives against a per-type schema (and rejects `{}` or unversioned objects), so
 * only send content the type's schema accepts. A Quiz keeps its questions in the canonical assignment, never in `content`.
 */
export function activityContentForSave(type: string, content: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!content) return undefined;
  if (type === 'reading' || type === 'video') return content;
  if (INSTRUCTION_TYPES.has(type) && typeof content.instructions === 'string') {
    const { instructions, learningOutcome, estimatedMinutes } = content;
    return { version: 1, instructions, ...(learningOutcome === undefined ? {} : { learningOutcome }), ...(estimatedMinutes === undefined ? {} : { estimatedMinutes }) };
  }
  return undefined;
}
const nextOrdinal = (items: Array<{ ordinal: number }> | undefined) => Math.max(0, ...(items ?? []).map((item) => item.ordinal)) + 1;
const apiErrorMessage = (error: unknown) => (error instanceof Error && error.message ? error.message : 'The request failed. Please try again.');

type ActivityDraft = {
  title: string;
  type: string;
  required: boolean;
  contentRef: { kind: 'lesson_content'; key: string } | { kind: 'assignment'; id: string } | { kind: 'none' };
  content: Record<string, unknown>;
};

export function CourseContentEditor({
  course,
  token,
  onDirtyChange,
  onAuthoringError,
  onOpenPreview,
  onOpenPublish,
  onSnapshotChange,
  isArchived = false,
}: CourseContentEditorProps) {
  const qc = useQueryClient();

  // Selection states
  const [selectedLessonId, setSelectedLessonId] = useState<string>();
  const [selectedSectionId, setSelectedSectionId] = useState<string>();
  const [selectedActivityId, setSelectedActivityId] = useState<string>();

  // Activity Draft State
  const [activityDraft, setActivityDraft] = useState<ActivityDraft | null>(null);
  /** The activity the current draft was loaded from. The draft reloads one effect after the selection changes; until then it still belongs to the previous activity and must never reach an editor. */
  const [draftOwnerId, setDraftOwnerId] = useState<string | null>(null);
  const [isActivityDirty, setIsActivityDirty] = useState(false);
  const lastLoadedActivityIdRef = useRef<string | null>(null);

  // Unsaved Changes Navigation Modal
  const [pendingNavigation, setPendingNavigation] = useState<{
    lessonId: string;
    sectionId?: string;
    activityId?: string;
  } | null>(null);

  // Module / Lesson information editors keep their own draft; this flag feeds the shared unsaved-changes guard.
  const [isInfoDirty, setIsInfoDirty] = useState(false);
  const [isAssignmentDirty, setIsAssignmentDirty] = useState(false);
  // Naming dialog for Add Module / Add Lesson / Add Activity (replaces window.prompt)
  const [namePrompt, setNamePrompt] = useState<NamePrompt | null>(null);
  const [nameValue, setNameValue] = useState('');
  const initialSelectionDone = useRef(false);
  const hasUnsavedChanges = isActivityDirty || isInfoDirty || isAssignmentDirty;

  // Responsive Outline Toggle (Tablet & Mobile)
  const [outlineVisible, setOutlineVisible] = useState(true);

  // Global Modals (Preview and the publish checklist live in the parent editor)
  const [mediaLibraryOpen, setMediaLibraryOpen] = useState(false);

  // Failure of a curriculum action (add lesson/section/activity); save failures are shown next to the save controls.
  const [actionError, setActionError] = useState<string | null>(null);

  // Query Lessons for Course
  const lessonsQuery = useQuery({
    queryKey: ['curriculum', course.id, 'lessons'],
    queryFn: () => catalogApi.lessons(course.id, token) as Promise<Lesson[]>,
    enabled: Boolean(course.id && token),
  });

  const lessons = lessonsQuery.data ?? [];

  // Query Sections for ALL lessons to build full Course Outline tree
  const sectionsQueries = useQueries({
    queries: lessons.map((l) => ({
      queryKey: ['curriculum', l.id, 'sections'],
      queryFn: () => curriculumApi.sections(l.id, token) as Promise<Section[]>,
      enabled: Boolean(l.id && token),
      staleTime: 30_000,
    })),
  });

  const sectionsByLesson = useMemo(() => {
    const map: Record<string, Section[]> = {};
    lessons.forEach((l, index) => {
      map[l.id] = (sectionsQueries[index]?.data as Section[]) ?? [];
    });
    return map;
  }, [lessons, sectionsQueries]);

  // A failed request is not an empty module: the outline reports it and offers a retry.
  const sectionErrors: Record<string, { message: string; retry: () => void }> = {};
  lessons.forEach((l, index) => {
    const query = sectionsQueries[index];
    if (query?.isError && !query.data) {
      sectionErrors[l.id] = { message: query.error instanceof Error ? query.error.message : 'Request failed.', retry: () => void query.refetch() };
    }
  });

  // Find currently active lesson, section, and activity
  const activeLesson = lessons.find((l) => l.id === selectedLessonId);
  const activeSections = selectedLessonId ? sectionsByLesson[selectedLessonId] ?? [] : [];
  const activeSection = activeSections.find((s) => s.id === selectedSectionId);

  // Find active activity across all sections of active lesson (or current section)
  const activeActivity = useMemo(() => {
    if (!selectedActivityId) return null;
    for (const sec of activeSections) {
      const found = (sec.learning_activities ?? []).find((a) => a.id === selectedActivityId);
      if (found) return found;
    }
    // Search across all lessons if not in active lesson
    for (const l of lessons) {
      const secs = sectionsByLesson[l.id] ?? [];
      for (const s of secs) {
        const found = (s.learning_activities ?? []).find((a) => a.id === selectedActivityId);
        if (found) return found;
      }
    }
    return null;
  }, [activeSections, lessons, sectionsByLesson, selectedActivityId]);

  // Open the first activity once, when the whole outline has loaded. Later selections (a Module or Lesson row,
  // for instance) must never be overridden by this, so it runs a single time per course.
  const outlineLoaded = lessonsQuery.isSuccess && sectionsQueries.every((q) => !q.isLoading);
  useEffect(() => {
    if (initialSelectionDone.current || !outlineLoaded) return;
    initialSelectionDone.current = true;
    for (const l of lessons) {
      for (const s of sectionsByLesson[l.id] ?? []) {
        const acts = s.learning_activities ?? [];
        if (acts.length > 0) {
          setSelectedLessonId(l.id);
          setSelectedSectionId(s.id);
          setSelectedActivityId(acts[0].id);
          return;
        }
      }
    }
  }, [outlineLoaded, lessons, sectionsByLesson]);

  // Initialize draft when active activity changes, protecting unsaved edits
  useEffect(() => {
    if (activeActivity) {
      if (activeActivity.id !== lastLoadedActivityIdRef.current) {
        // Switched activity: load baseline draft
        setActivityDraft({
          title: activeActivity.title,
          type: activeActivity.type,
          required: activeActivity.required,
          contentRef: activeActivity.content_ref ?? { kind: 'none' },
          content: activeActivity.content ?? {},
        });
        setDraftOwnerId(activeActivity.id);
        setIsActivityDirty(false);
        saveActivityMutation.reset(); // a failure of the previous activity must not follow the selection
        lastLoadedActivityIdRef.current = activeActivity.id;
      } else if (!isActivityDirty) {
        // Re-synced clean activity from cache/server
        setActivityDraft({
          title: activeActivity.title,
          type: activeActivity.type,
          required: activeActivity.required,
          contentRef: activeActivity.content_ref ?? { kind: 'none' },
          content: activeActivity.content ?? {},
        });
      }
      // If activeActivity.id matches and isActivityDirty is true, keep draft intact!
    } else {
      setActivityDraft(null);
      setDraftOwnerId(null);
      setIsActivityDirty(false);
      lastLoadedActivityIdRef.current = null;
    }
  }, [activeActivity, isActivityDirty]);

  // Notify parent on dirty change
  useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
  }, [hasUnsavedChanges, onDirtyChange]);

  // Window beforeunload guard to prevent losing unsaved draft
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Invalidate queries helper
  const invalidateLessons = () =>
    qc.invalidateQueries({ queryKey: ['curriculum', course.id, 'lessons'] });
  // Return the promise: callers `await` it so the cache holds the saved activity before the dirty flag is cleared
  // (otherwise the draft re-syncs from stale data and the editor reports "Unsaved changes" after a successful save).
  const invalidateSections = (lessonId?: string) =>
    lessonId ? qc.invalidateQueries({ queryKey: ['curriculum', lessonId, 'sections'] }) : qc.invalidateQueries({ queryKey: ['curriculum'] });

  // Mutation: Save Activity
  const saveActivityMutation = useMutation({
    mutationFn: async ({ activityId, draft }: { activityId: string; draft: ActivityDraft }) => {
      return curriculumApi.updateActivity(activityId, token, {
        title: draft.title.trim(),
        type: draft.type,
        required: draft.required,
        contentRef: draft.contentRef,
        content: activityContentForSave(draft.type, draft.content),
      });
    },
    onSuccess: async () => {
      await invalidateSections(selectedLessonId);
      setIsActivityDirty(false);
      // If there was a pending navigation waiting for save, execute it now
      if (pendingNavigation) {
        setSelectedLessonId(pendingNavigation.lessonId);
        setSelectedSectionId(pendingNavigation.sectionId);
        setSelectedActivityId(pendingNavigation.activityId);
        setPendingNavigation(null);
      }
    },
    onError: (error) => {
      onAuthoringError?.(error);
      // Preserve draft and dirty state on failure!
      // Cancel pending navigation so user stays on current editor to review error and retry
      setPendingNavigation(null);
    },
  });

  // Navigation Guard Handler
  const requestNavigation = (lessonId: string, sectionId?: string, activityId?: string) => {
    // An explicit selection always wins over the one-time "open the first activity" effect above: that effect runs after the outline's DOM is committed, so a fast click in
    // between would otherwise be overridden by it (seen as the opened quiz panel disappearing).
    initialSelectionDone.current = true;
    if (hasUnsavedChanges) {
      setPendingNavigation({ lessonId, sectionId, activityId });
    } else {
      setSelectedLessonId(lessonId);
      setSelectedSectionId(sectionId);
      setSelectedActivityId(activityId);
    }
  };

  const handleDiscardAndNavigate = () => {
    if (pendingNavigation) {
      setIsActivityDirty(false);
      setIsInfoDirty(false);
      setSelectedLessonId(pendingNavigation.lessonId);
      setSelectedSectionId(pendingNavigation.sectionId);
      setSelectedActivityId(pendingNavigation.activityId);
      setPendingNavigation(null);
    }
  };

  const handleSaveAndNavigate = () => {
    if (selectedActivityId && activityDraft) {
      saveActivityMutation.mutate({ activityId: selectedActivityId, draft: activityDraft });
    }
  };

  const handleCancelNavigation = () => {
    setPendingNavigation(null);
  };

  // Content Draft Updates
  const handleDraftChange = (patch: {
    title: string;
    required: boolean;
    content: Record<string, unknown>;
  }) => {
    if (!activityDraft) return;
    setActivityDraft({
      ...activityDraft,
      title: patch.title,
      required: patch.required,
      content: patch.content,
    });
    setIsActivityDirty(true);
  };

  // Add Curriculum items mutations
  const showActionError = (error: unknown) => {
    onAuthoringError?.(error);
    setActionError(apiErrorMessage(error));
  };
  const addLessonMutation = useMutation({
    mutationFn: (title: string) =>
      catalogApi.createLesson(course.id, token, { title, content: { summary: '' } }),
    onSuccess: async (created) => {
      setActionError(null);
      await invalidateLessons();
      setSelectedLessonId((created as Lesson).id);
      setSelectedSectionId(undefined);
      setSelectedActivityId(undefined);
    },
    onError: showActionError,
  });

  const addSectionMutation = useMutation({
    mutationFn: ({ lessonId, title }: { lessonId: string; title: string }) =>
      curriculumApi.createSection(lessonId, token, {
        title,
        ordinal: nextOrdinal(sectionsByLesson[lessonId]),
      }),
    onSuccess: async (created, { lessonId }) => {
      setActionError(null);
      await invalidateSections(lessonId);
      setSelectedLessonId(lessonId);
      setSelectedSectionId((created as Section).id);
      setSelectedActivityId(undefined);
    },
    onError: showActionError,
  });

  const addActivityMutation = useMutation({
    mutationFn: ({ sectionId, type, title }: { sectionId: string; type: string; title: string }) => {
      const siblings = Object.values(sectionsByLesson).flat().find((section) => section.id === sectionId)?.learning_activities;
      return curriculumApi.createActivity(sectionId, token, {
        title,
        type,
        ordinal: nextOrdinal(siblings),
        required: true,
        // The backend only accepts an assignment UUID or `none` for evaluated activities. A new Quiz starts as `none`;
        // the Quiz Authoring panel then creates the canonical assignment and links its UUID when the activity is saved.
        contentRef: EVALUATED_TYPES.has(type) ? { kind: 'none' } : { kind: 'lesson_content', key: 'summary' },
        content:
          type === 'reading'
            ? { version: 1, blocks: [], mediaIds: [] }
            : type === 'video'
            ? { version: 1, videoMediaId: '', description: '' }
            : undefined,
      });
    },
    onSuccess: async (created, { sectionId }) => {
      setActionError(null);
      const owner = lessons.find((l) => (sectionsByLesson[l.id] ?? []).some((sec) => sec.id === sectionId));
      await invalidateSections(owner?.id);
      if (owner) setSelectedLessonId(owner.id);
      setSelectedSectionId(sectionId);
      setSelectedActivityId((created as Activity).id);
    },
    onError: showActionError,
  });

  // Reorder mutations
  const handleMoveLesson = async (index: number, direction: -1 | 1) => {
    if (isArchived) return;
    const target = index + direction;
    if (target < 0 || target >= lessons.length) return;
    const reordered = [...lessons];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    try {
      await catalogApi.reorderLessons(
        course.id,
        token,
        reordered.map((l) => l.id),
      );
      await invalidateLessons();
    } catch (error) {
      showActionError(error);
    }
  };

  const handleMoveSection = async (lessonId: string, index: number, direction: -1 | 1) => {
    if (isArchived) return;
    const secs = sectionsByLesson[lessonId] ?? [];
    const target = index + direction;
    if (target < 0 || target >= secs.length) return;
    const reordered = [...secs];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    try {
      await curriculumApi.reorderSections(
        lessonId,
        token,
        reordered.map((s) => s.id),
      );
      await invalidateSections(lessonId);
    } catch (error) {
      showActionError(error);
    }
  };

  const handleMoveActivity = async (sectionId: string, index: number, direction: -1 | 1) => {
    if (isArchived) return;
    const ownerLesson = lessons.find((l) => (sectionsByLesson[l.id] ?? []).some((sec) => sec.id === sectionId));
    const sec = (ownerLesson ? sectionsByLesson[ownerLesson.id] ?? [] : []).find((s) => s.id === sectionId);
    const acts = sec?.learning_activities ?? [];
    const target = index + direction;
    if (target < 0 || target >= acts.length) return;
    const reordered = [...acts];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    try {
      await curriculumApi.reorderActivities(
        sectionId,
        token,
        reordered.map((a) => a.id),
      );
      await invalidateSections(ownerLesson?.id);
    } catch (error) {
      showActionError(error);
    }
  };

  const snapshot: CurriculumSnapshot = { lessons, sections: activeSections, selectedLessonId };
  const snapshotKey = JSON.stringify([lessons, activeSections, selectedLessonId]);
  useEffect(() => {
    onSnapshotChange?.(snapshot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotKey]);

  const submitName = () => {
    const title = nameValue.trim();
    if (!title || !namePrompt) return;
    if (addLessonMutation.isPending || addSectionMutation.isPending || addActivityMutation.isPending) return; // no double submit
    if (namePrompt.kind === 'module') addLessonMutation.mutate(title);
    else if (namePrompt.kind === 'lesson') addSectionMutation.mutate({ lessonId: namePrompt.lessonId, title });
    else addActivityMutation.mutate({ sectionId: namePrompt.sectionId, type: namePrompt.type, title });
    setNamePrompt(null);
  };
  const openNamePrompt = (prompt: NamePrompt, initial = '') => {
    setNameValue(initial);
    setNamePrompt(prompt);
  };
  const defaultActivityTitle = (type: string) =>
    type === 'reading' ? 'New Reading' : type === 'video' ? 'New Video Lesson' : type === 'knowledge_check' ? 'Knowledge Check' : 'Practice Assignment';
  const namePromptCopy =
    namePrompt?.kind === 'module'
      ? { title: 'Add module', label: 'Module title' }
      : namePrompt?.kind === 'lesson'
      ? { title: 'Add lesson', label: 'Lesson title' }
      : { title: 'Add activity', label: 'Activity title' };

  return (
    <div className="space-y-4" data-testid="course-content-editor">
      {actionError && (
        <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft p-3 text-sm text-danger">
          {actionError}
        </p>
      )}
      {/* Proposed Subnavigation Bar matching Image 4 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex items-center gap-1.5 text-xs text-ink-muted">
          <span className="font-semibold text-ink">{course.title}</span>
          {activeLesson && (
            <>
              <ChevronRightIcon className="h-3 w-3" />
              <span>{activeLesson.title}</span>
            </>
          )}
          {activeSection && (
            <>
              <ChevronRightIcon className="h-3 w-3" />
              <span>{activeSection.title}</span>
            </>
          )}
          {activeActivity && (
            <>
              <ChevronRightIcon className="h-3 w-3" />
              <span className="font-semibold text-accent-ink">{activeActivity.title}</span>
            </>
          )}
        </div>

        {/* Studio Actions */}
        <div className="flex items-center gap-2">
          {/* Tablet/Mobile Outline Toggle */}
          <button
            type="button"
            onClick={() => setOutlineVisible((prev) => !prev)}
            className="lg:hidden p-2 rounded-lg border border-line text-ink-muted hover:text-ink hover:bg-sunken flex items-center gap-1.5 text-xs font-medium"
            aria-label="Toggle Outline"
          >
            {outlineVisible ? <PanelLeftCloseIcon className="h-4 w-4" /> : <PanelLeftOpenIcon className="h-4 w-4" />}
            <span>{outlineVisible ? 'Hide Outline' : 'Show Outline'}</span>
          </button>

          {onOpenPreview && (
            <Button
              size="sm"
              variant="secondary"
              icon={<EyeIcon className="h-4 w-4" />}
              onClick={() => onOpenPreview(snapshot)}
            >
              Preview
            </Button>
          )}

          {onOpenPublish && (
            <Button
              size="sm"
              variant="secondary"
              icon={<RocketIcon className="h-4 w-4" />}
              disabled={isArchived || course.status !== 'draft' || isActivityDirty || isAssignmentDirty}
              title={isActivityDirty || isAssignmentDirty ? 'Save or discard your unsaved changes before publishing.' : undefined}
              onClick={() => onOpenPublish(snapshot)}
            >
              Publish
            </Button>
          )}
          {onOpenPublish && (isActivityDirty || isAssignmentDirty) && (
            <span role="status" className="text-xs text-warn-ink">Save or discard changes to publish</span>
          )}
        </div>
      </div>

      {/* Main Two-Panel Content Workspace (Image 4 Layout) */}
      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
        {/* Left Panel: Course Outline */}
        <div
          className={`${
            outlineVisible ? 'flex' : 'hidden lg:flex'
          } flex-col lg:sticky lg:top-2 lg:max-h-[calc(100dvh-8rem)] lg:min-h-[420px]`}
        >
          <CourseOutlinePanel
            courseTitle={course.title}
            lessons={lessons}
            sectionsByLesson={sectionsByLesson}
            sectionErrors={sectionErrors}
            selectedActivityId={selectedActivityId}
            selectedLessonId={selectedLessonId}
            selectedSectionId={selectedSectionId}
            onSelectActivity={(lId, sId, aId) => requestNavigation(lId, sId, aId)}
            onSelectLesson={(lId) => requestNavigation(lId)}
            onSelectSection={(lId, sId) => requestNavigation(lId, sId)}
            onAddLesson={() => openNamePrompt({ kind: 'module' })}
            onAddSection={(lId) => openNamePrompt({ kind: 'lesson', lessonId: lId })}
            onAddActivity={(sId, type) => openNamePrompt({ kind: 'activity', sectionId: sId, type }, defaultActivityTitle(type))}
            onMoveLesson={handleMoveLesson}
            onMoveSection={handleMoveSection}
            onMoveActivity={handleMoveActivity}
            isArchived={isArchived}
          />
        </div>

        {/* Right Panel: Content Workspace */}
        <main className="min-w-0" aria-label="Content workspace">
          {activeActivity && activityDraft && draftOwnerId !== activeActivity.id ? null : activeActivity && activityDraft ? (
            <div className="space-y-4">
              {/* Workspace Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-4 rounded-xl border border-line shadow-hairline">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl font-bold text-ink tracking-tight truncate">
                    {activityDraft.title || 'Untitled Activity'}
                  </h2>
                  <Badge tone="neutral" className="capitalize">
                    {activityDraft.type.replace('_', ' ')}
                  </Badge>
                  <Badge tone={activeActivity.status === 'published' ? 'ok' : 'neutral'}>
                    {activeActivity.status ?? 'draft'}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <span role="status" className="text-xs text-ink-muted">
                    {isActivityDirty ? 'Unsaved changes' : 'Saved'}
                  </span>
                </div>
              </div>

              {/* Dynamic Content Editor based on Activity Type */}
              {activityDraft.type === 'reading' && (
                <ReadingDocumentEditor
                  key={activeActivity.id}
                  activity={{
                    id: activeActivity.id,
                    title: activityDraft.title,
                    required: activityDraft.required,
                    status: activeActivity.status,
                    content: activityDraft.content,
                  }}
                  courseId={course.id}
                  token={token}
                  onChange={handleDraftChange}
                  onSave={() =>
                    saveActivityMutation.mutate({
                      activityId: activeActivity.id,
                      draft: activityDraft,
                    })
                  }
                  onCancel={() => {
                    if (activeActivity) {
                      setActivityDraft({
                        title: activeActivity.title,
                        type: activeActivity.type,
                        required: activeActivity.required,
                        contentRef: activeActivity.content_ref ?? { kind: 'none' },
                        content: activeActivity.content ?? {},
                      });
                      setIsActivityDirty(false);
                    }
                  }}
                  isSaving={saveActivityMutation.isPending}
                  isDirty={isActivityDirty}
                  disabled={isArchived}
                  error={saveActivityMutation.error ? (saveActivityMutation.error as Error).message : null}
                />
              )}

              {activityDraft.type === 'video' && (
                <VideoLessonEditor
                  key={activeActivity.id}
                  activity={{
                    id: activeActivity.id,
                    title: activityDraft.title,
                    required: activityDraft.required,
                    status: activeActivity.status,
                    content: activityDraft.content,
                  }}
                  courseId={course.id}
                  token={token}
                  onChange={handleDraftChange}
                  onSave={() =>
                    saveActivityMutation.mutate({
                      activityId: activeActivity.id,
                      draft: activityDraft,
                    })
                  }
                  onCancel={() => {
                    if (activeActivity) {
                      setActivityDraft({
                        title: activeActivity.title,
                        type: activeActivity.type,
                        required: activeActivity.required,
                        contentRef: activeActivity.content_ref ?? { kind: 'none' },
                        content: activeActivity.content ?? {},
                      });
                      setIsActivityDirty(false);
                    }
                  }}
                  isSaving={saveActivityMutation.isPending}
                  isDirty={isActivityDirty}
                  disabled={isArchived}
                  error={saveActivityMutation.error ? (saveActivityMutation.error as Error).message : null}
                />
              )}

              {activityDraft.type === 'knowledge_check' && selectedLessonId && (
                <div className="rounded-xl border border-line bg-surface p-6 shadow-sm space-y-4">
                  <header className="border-b border-line pb-3 flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-accent-ink">
                        Quiz / Knowledge Check
                      </span>
                      <h3 className="text-xl font-bold text-ink mt-0.5">{activityDraft.title}</h3>
                    </div>
                  </header>
                  <QuizAuthoringPanel
                    lessonId={selectedLessonId}
                    token={token}
                    title={activityDraft.title}
                    instructions={
                      typeof activityDraft.content.instructions === 'string'
                        ? activityDraft.content.instructions
                        : ''
                    }
                    assignmentId={
                      activityDraft.contentRef.kind === 'assignment'
                        ? activityDraft.contentRef.id
                        : undefined
                    }
                    readOnly={isArchived}
                    onChange={(patch) => {
                      const next = {
                        ...activityDraft,
                        ...(patch.title !== undefined ? { title: patch.title } : {}),
                        ...(patch.instructions !== undefined
                          ? { content: { ...activityDraft.content, instructions: patch.instructions } }
                          : {}),
                        ...(patch.contentRef ? { contentRef: patch.contentRef } : {}),
                      };
                      setActivityDraft(next);
                      setIsActivityDirty(true);
                    }}
                  />
                  {saveActivityMutation.error && (
                    <p role="alert" className="rounded-md bg-danger-soft p-3 text-sm text-danger">
                      {apiErrorMessage(saveActivityMutation.error)}
                    </p>
                  )}
                  <div className="flex justify-end gap-2 border-t border-line pt-3">
                    <Button
                      variant="primary"
                      onClick={() =>
                        saveActivityMutation.mutate({
                          activityId: activeActivity.id,
                          draft: activityDraft,
                        })
                      }
                      loading={saveActivityMutation.isPending}
                      disabled={isArchived || saveActivityMutation.isPending}
                    >
                      Save Quiz Activity
                    </Button>
                  </div>
                </div>
              )}

              {['guided_practice', 'simulation', 'challenge', 'physical_lab'].includes(
                activityDraft.type,
              ) && (
                <div className="rounded-xl border border-line bg-surface p-6 shadow-sm space-y-4">
                  <header className="border-b border-line pb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-purple-600">
                      Assignment Activity
                    </span>
                    <h3 className="text-xl font-bold text-ink mt-0.5">{activityDraft.title}</h3>
                  </header>

                  <div className="space-y-4">
                    <label className="block text-sm font-medium text-ink">
                      Activity Title
                      <input
                        type="text"
                        disabled={isArchived}
                        value={activityDraft.title}
                        onChange={(e) => {
                          setActivityDraft({ ...activityDraft, title: e.target.value });
                          setIsActivityDirty(true);
                        }}
                        className="mt-1 block w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                      />
                    </label>

                    {activityDraft.type === 'guided_practice' ? (
                      <ProgrammingAssignmentPanel
                        key={activeActivity.id}
                        activityId={activeActivity.id}
                        token={token}
                        activityTitle={activityDraft.title}
                        readOnly={isArchived}
                        onDirtyChange={setIsAssignmentDirty}
                        onLinked={(id) => setActivityDraft((current) => (current ? { ...current, contentRef: { kind: 'assignment', id } } : current))}
                      />
                    ) : (
                      <label className="block text-sm font-medium text-ink">
                      Existing Assignment UUID
                      <input
                        type="text"
                        disabled={isArchived}
                        value={
                          activityDraft.contentRef.kind === 'assignment'
                            ? activityDraft.contentRef.id
                            : ''
                        }
                        onChange={(e) => {
                          setActivityDraft({
                            ...activityDraft,
                            contentRef: { kind: 'assignment', id: e.target.value.trim() },
                          });
                          setIsActivityDirty(true);
                        }}
                        placeholder="e.g. 11111111-1111-4111-8111-111111111111"
                        className="mt-1 block w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                      />
                    </label>

                    )}

                    <label className="block text-sm font-medium text-ink">
                      Instructions
                      <textarea
                        rows={4}
                        disabled={isArchived}
                        value={
                          typeof activityDraft.content.instructions === 'string'
                            ? activityDraft.content.instructions
                            : ''
                        }
                        onChange={(e) => {
                          setActivityDraft({
                            ...activityDraft,
                            content: { ...activityDraft.content, instructions: e.target.value },
                          });
                          setIsActivityDirty(true);
                        }}
                        className="mt-1 block w-full rounded-md border border-line-strong bg-surface p-3 text-sm text-ink outline-none focus:border-accent"
                      />
                    </label>
                  </div>

                  {saveActivityMutation.error && (
                    <p role="alert" className="rounded-md bg-danger-soft p-3 text-sm text-danger">
                      {apiErrorMessage(saveActivityMutation.error)}
                    </p>
                  )}
                  <div className="flex justify-end gap-2 border-t border-line pt-3">
                    <Button
                      variant="primary"
                      onClick={() =>
                        saveActivityMutation.mutate({
                          activityId: activeActivity.id,
                          draft: activityDraft,
                        })
                      }
                      loading={saveActivityMutation.isPending}
                      disabled={isArchived || saveActivityMutation.isPending}
                    >
                      Save Assignment Activity
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : activeSection && activeLesson ? (
            <CurriculumItemEditor
              key={`lesson-${activeSection.id}`}
              kind="lesson"
              id={activeSection.id}
              title={activeSection.title}
              status={activeSection.status}
              activityCount={(activeSection.learning_activities ?? []).length}
              token={token}
              disabled={isArchived}
              onDirtyChange={setIsInfoDirty}
              onSaved={() => invalidateSections(activeLesson.id)}
              onAddActivity={(type) => openNamePrompt({ kind: 'activity', sectionId: activeSection.id, type }, defaultActivityTitle(type))}
            />
          ) : activeLesson ? (
            <CurriculumItemEditor
              key={`module-${activeLesson.id}`}
              kind="module"
              id={activeLesson.id}
              title={activeLesson.title}
              content={activeLesson.content}
              lessonCount={activeSections.length}
              earlierModules={lessons.filter((l) => l.ordinal < activeLesson.ordinal).map((l) => ({ id: l.id, title: l.title }))}
              prerequisiteLessonIds={(activeLesson as { prerequisiteLessonIds?: string[] }).prerequisiteLessonIds ?? []}
              token={token}
              disabled={isArchived}
              onDirtyChange={setIsInfoDirty}
              onSaved={invalidateLessons}
              onAddLesson={() => openNamePrompt({ kind: 'lesson', lessonId: activeLesson.id })}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-line bg-surface p-12 text-center space-y-3">
              <LayersIcon className="h-10 w-10 text-ink-subtle mx-auto" />
              <h3 className="text-base font-bold text-ink">
                {lessons.length === 0 ? 'Start building your course' : 'Select an item from the Course Outline'}
              </h3>
              <p className="text-xs text-ink-muted max-w-md mx-auto">
                {lessons.length === 0
                  ? 'Add your first module, then add lessons and activities such as readings, videos and quizzes.'
                  : 'Choose a module, lesson or activity on the left to edit it, or add new content to the outline.'}
              </p>
              <Button size="sm" variant="primary" disabled={isArchived} onClick={() => openNamePrompt({ kind: 'module' })}>
                Add module
              </Button>
            </div>
          )}
        </main>
      </div>

      {/* Unsaved Changes Confirmation Modal */}
      {pendingNavigation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-pop space-y-4">
            <div className="flex items-center gap-3 text-amber-600">
              <AlertTriangleIcon className="h-6 w-6 shrink-0" />
              <h3 className="text-base font-bold text-ink">Unsaved Changes</h3>
            </div>
            <p className="text-sm text-ink-muted leading-relaxed">
              You have unsaved changes in{' '}
              <strong className="text-ink font-semibold">
                {isActivityDirty || isAssignmentDirty ? activityDraft?.title || 'current activity' : 'the module or lesson details'}
              </strong>
              . What would you like to do before navigating to another learning item?
            </p>
            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <Button size="sm" variant="secondary" onClick={handleCancelNavigation}>
                Stay Here
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="text-danger hover:bg-danger-soft"
                onClick={handleDiscardAndNavigate}
              >
                Discard Changes
              </Button>
              {isActivityDirty && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={handleSaveAndNavigate}
                  loading={saveActivityMutation.isPending}
                >
                  Save &amp; Continue
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Naming dialog for new modules, lessons and activities */}
      <Dialog
        open={namePrompt !== null}
        onClose={() => setNamePrompt(null)}
        title={namePromptCopy.title}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNamePrompt(null)}>Cancel</Button>
            <Button type="submit" form="curriculum-name-form" disabled={!nameValue.trim()}>Add</Button>
          </>
        }
      >
        <form
          id="curriculum-name-form"
          onSubmit={(event) => {
            event.preventDefault();
            submitName();
          }}
        >
          <label className="block text-sm font-medium text-ink">
            {namePromptCopy.label}
            <input
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              maxLength={240}
              data-autofocus
              className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
          </label>
        </form>
      </Dialog>

      {/* Global Modals */}
      <MediaAssetLibraryModal
        open={mediaLibraryOpen}
        onClose={() => setMediaLibraryOpen(false)}
        courseId={course.id}
        token={token}
      />
    </div>
  );
}
