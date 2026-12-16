import { CourseOfferingsPanel } from '../../components/authoring/CourseOfferingsPanel';
import { ArchiveCourseDialog } from '../../components/authoring/ArchiveCourseDialog';
import { CourseAcademicFields, sameAcademic, type AcademicValue } from '../../components/academic/CourseAcademicFields';
import { isAcademicLevel } from '../../components/academic/LevelBadge';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRightIcon, DownloadIcon, EyeIcon, LockIcon, MenuIcon, RocketIcon } from 'lucide-react';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Tabs, type TabItem } from '../../components/ui/Tabs';
import { NavDrawer } from '../../components/layout/NavDrawer';
import { VistaMark } from '../../components/layout/VistaMark';
import { navIconButton, navSurface } from '../../components/layout/sidebarStyles';
import { MediaAssetLibraryModal } from '../../components/authoring/MediaAssetLibraryModal';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useOptionalRole } from '../../contexts/RoleContext';
import { ApiError, catalogApi, type ApiCourse } from '../../lib/api';
import { PUBLISH_DENIED_MESSAGE, useCanPublishCourses } from '../../lib/coursePublishing';
import { schoolAdminKeys } from '../../queries/schoolAdminQueries';
import { EXPORT_DENIED_MESSAGE, useCanExportCourses, useCourseExport } from '../../lib/courseExport';
import { CanonicalCurriculumEditor, type CurriculumEditorActions } from './CanonicalCurriculumEditor';

export type CourseBuilderTab = 'details' | 'curriculum' | 'media' | 'settings';
const TABS: CourseBuilderTab[] = ['details', 'curriculum', 'media', 'settings'];
const TITLE_MAX = 200; // CreateCourseDto / UpdateCourseDto
const DESCRIPTION_MAX = 4000;
const COURSES_HOME = '/admin/courses';
const VERSIONED_CHANGES = {
  details: 'Course title, level, tags, and course prerequisites',
  curriculum: 'Modules, lessons, activities, their order, prerequisites, and shared assessments',
  media: 'Course media uploads, replacements, and library changes',
};

const STATUS_TONE: Record<string, BadgeTone> = { published: 'ok', draft: 'warn', archived: 'neutral' };
const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
/** Nested under ['admin','courses'] so invalidating the course list (publish, archive, save) also refreshes the builder. */
const courseDetailKey = (courseId: string) => ['admin', 'courses', 'detail', courseId] as const;

const inputClass =
  'mt-1.5 block w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:opacity-60';

/**
 * Full-page Course Builder. One workspace for creating and editing a course:
 * The admin and school course routes both use `new` for an unsaved draft and a course ID for a saved course.
 * Creating the draft only changes the route param, so this component (and everything mounted in it) stays alive.
 */
export function CourseBuilder() {
  const { courseId = 'new' } = useParams<{ courseId: string }>();
  const isNew = courseId === 'new';
  const canPublish = useCanPublishCourses();
  const role = useOptionalRole();
  const isSchoolAdmin = role?.role === 'school_admin';
  const coursesHome = isSchoolAdmin ? '/school/courses' : COURSES_HOME;
  const schoolOrganizationId = isSchoolAdmin
    ? role.memberships.find(item => item.roleCode === 'school_admin' && item.status === 'active')?.organizationId
    : undefined;
  const canExport = useCanExportCourses();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedOrganizationId = searchParams.get('organizationId') || undefined;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';

  const courseQuery = useQuery({
    queryKey: courseDetailKey(courseId),
    queryFn: () => catalogApi.course(courseId, token),
    enabled: !isNew && Boolean(token),
  });
  const course: ApiCourse | undefined = isNew ? undefined : courseQuery.data;
  const refreshCourseLists = () => {
    const organizationId = course?.organizationId ?? requestedOrganizationId ?? schoolOrganizationId;
    return Promise.all([
      qc.invalidateQueries({ queryKey: ['admin', 'courses'] }),
      ...(organizationId ? [qc.invalidateQueries({ queryKey: schoolAdminKeys.courses(organizationId) })] : []),
    ]);
  };
  const builderPath = (id: string, tab: CourseBuilderTab) => `${coursesHome}/${id}?tab=${tab}`;
  const isArchived = course?.status === 'archived';
  const [lockedCourseId, setLockedCourseId] = useState<string | null>(null);
  const [confirmVersion, setConfirmVersion] = useState(false);
  const versionLocked = Boolean(course?.curriculum_locked) || lockedCourseId === courseId;
  const readOnly = isArchived || versionLocked;
  const onAuthoringError = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'COURSE_VERSION_LOCKED') {
      setLockedCourseId(courseId);
      void qc.invalidateQueries({ queryKey: courseDetailKey(courseId) });
    }
  };

  // ---- Course Details form (local until saved) ----
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [academic, setAcademic] = useState<AcademicValue>({ level: '', tags: [], prerequisiteCourseIds: [] });
  const academicOf = (c: { level?: string | null; tags?: string[]; prerequisiteCourseIds?: string[] } | undefined | null): AcademicValue => ({ level: isAcademicLevel(c?.level) ? c!.level as AcademicValue['level'] : '', tags: c?.tags ?? [], prerequisiteCourseIds: c?.prerequisiteCourseIds ?? [] });
  const loadedRef = useRef<{ id: string; title: string; description: string; academic: AcademicValue } | null>(null);
  const detailsDirtyRef = useRef(false);
  useEffect(() => {
    // Load server values when a course appears (or changes) and refresh them while untouched; never overwrite typing.
    if (!course) return;
    const previous = loadedRef.current;
    const incomingAcademic = academicOf(course);
    loadedRef.current = { id: course.id, title: course.title, description: course.description ?? '', academic: incomingAcademic };
    const untouched = previous?.id === course.id && title === previous.title
      && description === previous.description && sameAcademic(academic, previous.academic);
    if (previous?.id !== course.id || untouched) {
      setTitle(course.title);
      setDescription(course.description ?? '');
      setAcademic(incomingAcademic);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course]);

  const baseTitle = course?.title ?? '';
  const baseDescription = course?.description ?? '';
  const academicDirty = isNew ? Boolean(academic.level || academic.tags.length || academic.prerequisiteCourseIds.length) : Boolean(course) && !sameAcademic(academic, academicOf(course));
  const descriptionDirty = description !== baseDescription;
  const detailsDirty = isNew ? Boolean(title.trim() || description.trim() || academicDirty) : Boolean(course) && (title !== baseTitle || descriptionDirty || academicDirty);
  const detailsCanSave = versionLocked ? descriptionDirty && title === baseTitle && !academicDirty : detailsDirty;
  detailsDirtyRef.current = detailsDirty;

  const titleError = !title.trim() ? 'Course title is required.' : title.length > TITLE_MAX ? `Keep the title within ${TITLE_MAX} characters.` : null;
  const descriptionError = description.length > DESCRIPTION_MAX ? `Keep the description within ${DESCRIPTION_MAX} characters.` : null;

  const [banner, setBanner] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);

  // ---- Tabs (URL state) ----
  const requestedTab = searchParams.get('tab');
  const tab: CourseBuilderTab = isNew
    ? 'details' // curriculum, media and settings need a persisted course
    : TABS.includes(requestedTab as CourseBuilderTab)
    ? (requestedTab as CourseBuilderTab)
    : 'curriculum';
  const setTab = useCallback(
    (next: CourseBuilderTab) => {
      if (isNew && next !== 'details') return;
      setBanner(null);
      setSearchParams((current) => {
        const params = new URLSearchParams(current);
        params.set('tab', next);
        return params;
      }, { replace: true });
    },
    [isNew, setSearchParams],
  );
  const [visited, setVisited] = useState<Set<CourseBuilderTab>>(() => new Set([tab]));
  useEffect(() => {
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
  }, [tab]);

  // Success confirmations are transient; errors stay until the next action.
  useEffect(() => {
    if (banner?.tone !== 'ok') return undefined;
    const timer = window.setTimeout(() => setBanner(null), 6000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  // ---- Dirty / navigation guard ----
  const [curriculumDirty, setCurriculumDirty] = useState(false);
  const dirty = detailsDirty || curriculumDirty;
  const [pendingLeave, setPendingLeave] = useState<string | null>(null);
  const requestLeave = useCallback(
    (href: string): boolean => {
      if (!dirty) return true;
      setPendingLeave(href);
      return false;
    },
    [dirty],
  );
  useEffect(() => {
    if (!detailsDirty) return undefined;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [detailsDirty]);

  // ---- Mutations ----
  const creatingRef = useRef(false);
  const create = useMutation({
    mutationFn: (body: Parameters<typeof catalogApi.createGlobalCourse>[1]) => catalogApi.createGlobalCourse(token, body),
    onSuccess: async (created) => {
      qc.setQueryData(courseDetailKey(created.id), created);
      await refreshCourseLists();
      setBanner({ tone: 'ok', text: 'Draft created. Add modules, lessons and activities in the Curriculum.' });
      // Same route element, new param: the workspace stays mounted and its state is kept.
      navigate(builderPath(created.id, 'curriculum'), { replace: true });
    },
    onError: (e) => {
      creatingRef.current = false;
      setBanner({ tone: 'error', text: errorText(e, 'Could not create the draft course.') });
    },
  });
  const save = useMutation({
    mutationFn: (body: Parameters<typeof catalogApi.updateGlobalCourse>[2]) => catalogApi.updateGlobalCourse(courseId, token, body),
    onSuccess: async (updated) => {
      qc.setQueryData(courseDetailKey(updated.id), updated);
      setTitle(updated.title);
      setDescription(updated.description ?? '');
      setAcademic(academicOf(updated));
      await refreshCourseLists();
      setBanner({ tone: 'ok', text: 'Course details saved.' });
    },
    onError: (e) => {
      onAuthoringError(e);
      setBanner({ tone: 'error', text: errorText(e, 'Could not save course details.') });
    },
  });
  // Read-only download of the SAVED course; unsaved edits on this page are not part of the file, and the message says so.
  const exportCourse = useCourseExport({
    onSuccess: (fileName) => setBanner({ tone: 'ok', text: `Exported ${fileName}. The course was not changed.${dirty ? ' Unsaved edits are not included.' : ''}` }),
    onError: (message) => setBanner({ tone: 'error', text: message }),
  });
  const newVersion = useMutation({
    mutationFn: (_tab: CourseBuilderTab) => catalogApi.createCourseVersion(courseId, token),
    onSuccess: async (draft, editingTab) => {
      setBanner(null);
      setCurriculumDirty(false);
      setSubmitted(false);
      await refreshCourseLists();
      navigate(builderPath(draft.id, editingTab === 'settings' ? 'curriculum' : editingTab));
    },
    onError: (e) => setBanner({ tone: 'error', text: errorText(e, 'Could not create a course version.') }),
  });

  const unpublish = useMutation({
    mutationFn: () => catalogApi.unpublishCourse(courseId, token),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: courseDetailKey(courseId) });
      await refreshCourseLists();
      setBanner({ tone: 'ok', text: 'Course returned to draft.' });
    },
    onError: (e) => setBanner({ tone: 'error', text: errorText(e, 'Could not unpublish the course.') }),
  });
  const [archiveOpen, setArchiveOpen] = useState(false);

  const submitDetails = (event: FormEvent) => {
    event.preventDefault();
    if (isArchived) return;
    setSubmitted(true);
    setBanner(null);
    if ((!versionLocked && titleError) || descriptionError) return;
    if (isNew) {
      if (creatingRef.current || create.isPending) return; // create the draft exactly once
      creatingRef.current = true;
      create.mutate({
        title: title.trim(), description: description.trim() || undefined,
        ...(requestedOrganizationId ? { organizationId: requestedOrganizationId } : {}),
        ...(academic.level ? { level: academic.level } : {}),
        ...(academic.tags.length ? { tags: academic.tags } : {}),
        ...(academic.prerequisiteCourseIds.length ? { prerequisiteCourseIds: academic.prerequisiteCourseIds } : {}),
      });
    } else if (!save.isPending && detailsCanSave) {
      save.mutate({
        ...(versionLocked ? {} : { title: title.trim() }),
        description: description.trim(),
        ...(academicDirty ? { ...(academic.level ? { level: academic.level } : {}), tags: academic.tags, prerequisiteCourseIds: academic.prerequisiteCourseIds } : {}),
      });
    }
  };

  // ---- Preview / Publish (owned by the curriculum editor so there is exactly one flow) ----
  const actionsRef = useRef<CurriculumEditorActions | null>(null);
  const openPreview = () => actionsRef.current?.openPreview();
  const openPublish = () => {
    if (detailsDirty) {
      setTab('details');
      setBanner({ tone: 'error', text: 'You have unsaved course details. Save them before publishing.' });
      return;
    }
    setTab('curriculum'); // publish results are reported in the curriculum view
    actionsRef.current?.openPublish();
  };

  // ---- Header state ----
  const [navOpen, setNavOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeNav = useCallback(() => {
    setNavOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  const saveState = useMemo(() => {
    if (create.isPending || save.isPending) return { text: 'Saving…', tone: 'text-ink-muted' };
    if (isNew) return { text: detailsDirty ? 'Not saved yet' : 'Draft not created', tone: 'text-warn-ink' };
    if (dirty) return { text: 'Unsaved changes', tone: 'text-warn-ink' };
    if (banner?.tone === 'error') return { text: 'Save failed', tone: 'text-danger' };
    return { text: 'All changes saved', tone: 'text-ink-muted' };
  }, [banner?.tone, create.isPending, dirty, detailsDirty, isNew, save.isPending]);

  const headerTitle = (course?.title ?? title.trim()) || 'Untitled Course';
  const status = course?.status ?? 'draft';
  const locked = isNew;
  const publishLabel = status === 'draft' || isNew ? 'Review & Publish' : 'Readiness Checklist';
  const tabItems: Array<TabItem<CourseBuilderTab>> = [
    { id: 'details', label: 'Course Details' },
    { id: 'curriculum', label: 'Curriculum' },
    { id: 'media', label: 'Media Library' },
    { id: 'settings', label: 'Settings' },
  ];

  // ---- Existing course: loading / failure ----
  if (!isNew && courseQuery.isLoading) {
    return (
      <main className="grid h-dvh place-items-center bg-canvas text-sm text-ink-muted">
        <p role="status">Loading course…</p>
      </main>
    );
  }
  if (!isNew && !course) {
    return (
      <main className="grid h-dvh place-items-center bg-canvas p-6 text-center">
        <div className="max-w-md space-y-3">
          <h1 className="text-xl font-semibold text-ink">Course unavailable</h1>
          <p role="alert" className="text-sm text-ink-muted">
            {courseQuery.isError ? errorText(courseQuery.error, 'The course could not be loaded.') : 'The course could not be found.'}
          </p>
          <div className="flex justify-center gap-2">
            <Button variant="secondary" onClick={() => void courseQuery.refetch()}>Try again</Button>
            <Link to={coursesHome} className="inline-flex h-9 items-center rounded-md bg-accent px-3.5 text-sm font-medium text-white hover:bg-accent-hover">
              Back to Course Management
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-canvas text-ink" data-testid="course-builder">
      <a href="#builder-main" className="sr-only z-50 rounded bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to editor
      </a>

      {/* Top header */}
      <header className="z-30 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 sm:gap-3 sm:px-4">
        {/* The builder has no sidebar: its corner carries the same ink surface and mark. */}
        <div className={`${navSurface} -ml-3 flex shrink-0 items-center gap-2 self-stretch px-2 sm:-ml-4 sm:px-3`}>
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setNavOpen(true)}
            className={navIconButton}
            aria-label="Open navigation"
            aria-expanded={navOpen}
          >
            <MenuIcon className="h-5 w-5" aria-hidden />
          </button>
          <Link to="/" aria-label="VISTA home" className="hidden rounded-md sm:block" onClick={(event) => { if (requestLeave('/') === false) event.preventDefault(); }}>
            <VistaMark compact onDark />
          </Link>
        </div>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="hidden shrink-0 font-semibold sm:inline">VISTA / Course Builder</span>
          <ChevronRightIcon className="hidden h-3.5 w-3.5 shrink-0 text-ink-subtle md:block" aria-hidden />
          <span className="min-w-0 truncate font-medium text-ink-muted sm:max-w-[28ch] lg:max-w-[48ch]" title={headerTitle} data-testid="header-title">{headerTitle}</span>
        </div>
        <Badge tone={STATUS_TONE[status] ?? 'neutral'} dot className="capitalize">{isNew ? 'New draft' : status === 'published' ? 'Published' : status === 'draft' ? 'Draft' : status}</Badge>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <span role="status" aria-live="polite" className={`hidden text-xs sm:inline ${saveState.tone}`} data-testid="save-status">{saveState.text}</span>
          <Button size="sm" variant="secondary" aria-label="Export course" icon={<DownloadIcon className="h-4 w-4" />} loading={exportCourse.isPending} disabled={isNew || !canExport(course?.organizationId) || exportCourse.isPending}
            title={isNew ? 'Create the draft first' : !canExport(course?.organizationId) ? EXPORT_DENIED_MESSAGE : 'Download this course as a package file'} onClick={() => { setBanner(null); exportCourse.mutate(courseId); }}>
            <span className="hidden sm:inline">Export</span>
          </Button>
          <Button size="sm" variant="secondary" aria-label="Preview" icon={<EyeIcon className="h-4 w-4" />} disabled={isNew} title={isNew ? 'Create the draft first' : 'View as Learner'} onClick={openPreview}>
            <span className="hidden sm:inline">Preview</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<RocketIcon className="h-4 w-4" />}
            aria-label={publishLabel}
            disabled={isNew || isArchived || !canPublish}
            title={isNew ? 'Create the draft first' : !canPublish ? PUBLISH_DENIED_MESSAGE : undefined}
            onClick={openPublish}
          >
            <span className="hidden sm:inline">{publishLabel}</span>
          </Button>
        </div>
      </header>

      {/* Scrollable workspace body (the page's only vertical scroll area) */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1600px] px-3 pb-8 pt-3 sm:px-6">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-subtle">
            <Link
              to={coursesHome}
              onClick={(e) => { if (!requestLeave(coursesHome)) e.preventDefault(); }}
              className="rounded hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              Course Management
            </Link>
            <ChevronRightIcon className="h-3 w-3" aria-hidden />
            <span aria-current="page">{isNew ? 'Create Course' : 'Edit Course'}</span>
          </nav>
          <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <h1 className="truncate text-xl font-bold tracking-tight sm:text-2xl">{headerTitle}</h1>
              <p className="text-xs text-ink-muted">
                {isNew ? 'Draft is unsaved' : `Version ${course?.version_number ?? 1}`}
              </p>
            </div>
            <Link
              to={coursesHome}
              onClick={(e) => { if (!requestLeave(coursesHome)) e.preventDefault(); }}
              className="rounded text-xs font-medium text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              ← Back to Course Management
            </Link>
          </div>

          <Tabs className="mt-3 overflow-x-auto whitespace-nowrap" items={tabItems} value={tab} onChange={setTab} label="Course Builder sections" />
          {course && !isArchived && versionLocked && tab !== 'settings' && (
            <section aria-label="Create a draft for changes" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sunken/40 px-4 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <LockIcon className="h-4 w-4 text-ink-muted" aria-hidden /> Version {course?.version_number ?? 1} is locked for delivery
                </h2>
                <p className="mt-1 text-xs text-ink-muted">{VERSIONED_CHANGES[tab]} require a new draft. Existing offerings keep this version.</p>
              </div>
              <Button size="sm" variant="primary" loading={newVersion.isPending} onClick={() => dirty ? setConfirmVersion(true) : newVersion.mutate(tab)}>
                Create new version
              </Button>
            </section>
          )}
          {status === 'published' && !versionLocked && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button size="sm" variant="secondary" loading={newVersion.isPending} disabled={dirty || newVersion.isPending} onClick={() => newVersion.mutate(tab)}>
                Create new version
              </Button>
              <p className="text-xs text-ink-muted">Publish the new version to use it for future offerings. Existing offerings keep their version.</p>
            </div>
          )}
          {locked && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-muted">
              <LockIcon className="h-3.5 w-3.5" aria-hidden /> Create the draft to unlock Curriculum, Media Library and Settings.
            </p>
          )}

          {banner && (
            <p
              role={banner.tone === 'error' ? 'alert' : 'status'}
              className={`mt-4 rounded-lg border p-3 text-sm ${banner.tone === 'error' ? 'border-danger/20 bg-danger-soft text-danger' : 'border-accent/20 bg-accent-soft text-ink'}`}
            >
              {banner.text}
            </p>
          )}

          <main id="builder-main" tabIndex={-1} className="mt-5 outline-none">
            {/* Course Details */}
            <div role="tabpanel" id="panel-details" aria-label="Course Details" hidden={tab !== 'details'}>
              <form onSubmit={submitDetails} noValidate className="max-w-3xl space-y-5 rounded-xl border border-line bg-surface p-5 shadow-hairline sm:p-6" aria-label="Course details">
                <div>
                  <h3 className="text-lg font-bold">Course details</h3>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {isNew ? 'Name your course to create a draft. You will add its curriculum next.' : 'The title and overview learners see in the catalog.'}
                  </p>
                </div>
                <label className="block text-sm font-medium">
                  Course Title
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={readOnly || create.isPending}
                    placeholder="e.g. Dual-Arm Robotics Manipulation"
                    aria-invalid={submitted && titleError ? true : undefined}
                    aria-describedby={submitted && titleError ? 'course-title-error' : undefined}
                    className={`${inputClass} h-10`}
                  />
                  {submitted && titleError && <span id="course-title-error" role="alert" className="mt-1 block text-xs text-danger">{titleError}</span>}
                </label>
                <label className="block text-sm font-medium">
                  Description
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={isArchived || create.isPending}
                    rows={5}
                    placeholder="Describe the learning objectives and the skills covered in this course…"
                    aria-invalid={descriptionError ? true : undefined}
                    className={`${inputClass} p-3`}
                  />
                  {versionLocked && !isArchived && <span className="mt-1 block text-xs text-ink-muted">Description edits apply to this version and its existing offerings.</span>}
                  <span className="mt-1 flex justify-between text-xs">
                    <span role={descriptionError ? 'alert' : undefined} className="text-danger">{descriptionError}</span>
                    <span className="text-ink-subtle">{description.length}/{DESCRIPTION_MAX}</span>
                  </span>
                </label>

                <CourseAcademicFields value={academic} onChange={setAcademic} courseId={isNew ? undefined : courseId}
                  organizationId={isNew ? requestedOrganizationId : undefined} disabled={readOnly} />

                {course && (course.label || course.level || course.recommendedGrades || course.learningOutcome || (course.competencies?.length ?? 0) > 0) && (
                  <dl className="grid gap-3 rounded-lg border border-line bg-sunken/30 p-4 text-sm sm:grid-cols-2" aria-label="Course metadata">
                    {course.label && <Meta term="Label" value={course.label} />}
                    {course.level && <Meta term="Level" value={course.level} />}
                    {course.recommendedGrades && <Meta term="Recommended grades" value={course.recommendedGrades} />}
                    {course.learningOutcome && <Meta term="Learning outcome" value={course.learningOutcome} wide />}
                    {(course.competencies?.length ?? 0) > 0 && <Meta term="Competencies" value={(course.competencies ?? []).map((c) => c.title).join(', ')} wide />}
                  </dl>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <span role="status" className={`text-xs ${saveState.tone}`}>{saveState.text}</span>
                  <Button type="submit" variant="primary" loading={create.isPending || save.isPending} disabled={isArchived || create.isPending || save.isPending || (!isNew && !detailsCanSave)}>
                    {isNew ? 'Create Draft' : 'Save Changes'}
                  </Button>
                </div>
              </form>
            </div>

            {/* Curriculum: stays mounted while other tabs are open so selection and unsaved edits survive tab switches */}
            {course && (
              <div role="tabpanel" id="panel-curriculum" aria-label="Curriculum" hidden={tab !== 'curriculum'}>
                <CanonicalCurriculumEditor
                  key={course.id}
                  embedded
                  course={course}
                  token={token}
                  isArchived={isArchived}
                  versionLocked={versionLocked}
                  onAuthoringError={onAuthoringError}
                  onDirtyChange={setCurriculumDirty}
                  actionsRef={actionsRef}
                />
              </div>
            )}

            {/* Media Library */}
            {course && visited.has('media') && (
              <div role="tabpanel" id="panel-media" aria-label="Media Library" hidden={tab !== 'media'}>
                <MediaAssetLibraryModal key={course.id} inline open readOnly={readOnly} onAuthoringError={onAuthoringError} onClose={() => setTab('curriculum')} courseId={course.id} token={token} />
              </div>
            )}

            {/* Settings: only what the backend supports (lifecycle state and archiving) */}
            {course && (
              <div role="tabpanel" id="panel-settings" aria-label="Settings" hidden={tab !== 'settings'}>
                <section className="max-w-3xl space-y-5 rounded-xl border border-line bg-surface p-5 shadow-hairline sm:p-6" aria-label="Course settings">
                  <div>
                    <h3 className="text-lg font-bold">Settings</h3>
                    <p className="mt-0.5 text-xs text-ink-muted">Lifecycle controls for this course.</p>
                  </div>
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    <Meta term="Status" value={status} />
                    <Meta term="Course ID" value={course.id} mono />
                  </dl>
                  <p className="text-xs text-ink-muted">
                    Publishing goes through Review &amp; Publish in the header, which applies the server&apos;s readiness rules.
                  </p>
                  {status === 'published' && canPublish && !readOnly && (
                    <div className="rounded-lg border border-line p-4">
                      <h4 className="text-sm font-semibold text-ink">Unpublish course</h4>
                      <p className="mt-1 text-xs text-ink-muted">Returns the course to draft. Only possible while no school has delivered it and nobody is enrolled; otherwise archive it. Nothing is deleted.</p>
                      <Button className="mt-3" size="sm" variant="secondary" disabled={unpublish.isPending} loading={unpublish.isPending} onClick={() => unpublish.mutate()}>Unpublish course</Button>
                    </div>
                  )}
                  <div className="rounded-lg border border-danger/30 p-4">
                    <h4 className="text-sm font-semibold text-danger">Archive course</h4>
                    <p className="mt-1 text-xs text-ink-muted">Archived courses are frozen against curriculum changes and leave the catalog.</p>
                    <Button className="mt-3" size="sm" variant="danger" disabled={isArchived} onClick={() => setArchiveOpen(true)}>
                      {isArchived ? 'Course is archived' : 'Archive course'}
                    </Button>
                  </div>
                </section>
                <div className="mt-5"><CourseOfferingsPanel course={course} token={token} /></div>
              </div>
            )}
          </main>
        </div>
      </div>

      <NavDrawer open={navOpen} onClose={closeNav} onNavigateRequest={(href) => requestLeave(href)} />

      <ConfirmDialog
        open={confirmVersion}
        title="Create a draft from the saved version?"
        description="The draft will start with the saved course. Any unsaved edits on this page will be discarded when the draft opens."
        confirmLabel="Create new version"
        tone="primary"
        onCancel={() => setConfirmVersion(false)}
        onConfirm={() => { setConfirmVersion(false); newVersion.mutate(tab); }}
      />
      <ArchiveCourseDialog
        course={archiveOpen ? course ?? null : null}
        token={token}
        onClose={() => setArchiveOpen(false)}
        onArchived={async (updated) => {
          qc.setQueryData(courseDetailKey(updated.id), updated);
          await refreshCourseLists();
          setBanner({ tone: 'ok', text: 'Course archived.' });
        }}
        onOpenAuthoring={(id) => {
          void refreshCourseLists();
          const href = builderPath(id, 'curriculum');
          if (requestLeave(href)) navigate(href);
        }}
      />
      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave without saving?"
        description="You have unsaved changes in this course. If you leave now they will be lost."
        confirmLabel="Discard and leave"
        onCancel={() => setPendingLeave(null)}
        onConfirm={() => {
          const target = pendingLeave;
          setPendingLeave(null);
          setCurriculumDirty(false);
          detailsDirtyRef.current = false;
          if (target) navigate(target);
        }}
      />
    </div>
  );
}

function Meta({ term, value, wide, mono }: { term: string; value: string; wide?: boolean; mono?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-2xs font-semibold uppercase tracking-wider text-ink-subtle">{term}</dt>
      <dd className={`mt-0.5 break-words text-ink ${mono ? 'font-mono text-xs' : ''}`}>{value}</dd>
    </div>
  );
}
