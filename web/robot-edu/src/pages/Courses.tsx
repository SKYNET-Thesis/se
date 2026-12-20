import { describeLearningLoadFailure } from '../queries/learningLoadError';
import { courseProgressLine, courseProgressLabel, formatPercent } from '../lib/courseProgress';
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { ArrowRightIcon, BookOpenIcon, Clock3Icon, SearchIcon, SearchXIcon } from "lucide-react";
import { catalogApi, learnerApi, progressionApi, type ApiAttempt, type ApiCourse, type ApiEnrollment, type CoursePathResponse } from "../lib/api";
import { useSupabaseSession } from "../contexts/SupabaseSessionContext";
import { useDisplayName } from "../lib/displayName";
import { useRole } from "../contexts/RoleContext";
import { EmptyState } from "../components/ui/EmptyState";
import { Alert } from "../components/ui/Alert";
import { LEVEL_LABEL, isAcademicLevel } from "../components/academic/LevelBadge";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { buttonClasses } from "../components/ui/Button";
import { inputClasses } from "../components/ui/Field";
import { ProgressBar } from "../components/ui/ProgressBar";

interface CourseCard extends ApiCourse { lessonCount: number; enrolled: boolean; progressPercent: number; progressStatus?: CoursePathResponse['status']; progressLine?: string; }

/** The authenticated learner's course home; access is determined by Nest. */
export function Courses() {
  const { session } = useSupabaseSession();
  const { role } = useRole();
  const [courses, setCourses] = useState<CourseCard[]>([]);
  const [attempts, setAttempts] = useState<ApiAttempt[]>([]);
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!session || role === 'admin') return;
    let active = true;
    void (async () => {
      const [result, enrollments, ownAttempts, paths] = await Promise.all([
        catalogApi.courses(session.access_token, 1, 100), learnerApi.enrollments(session.access_token), learnerApi.attempts(session.access_token), progressionApi.coursePaths(session.access_token),
      ]);
      const enrolled = new Set(enrollments.filter((entry: ApiEnrollment) => entry.status === "active").map((entry) => entry.course_id));
      const lessonCounts = await Promise.all(result.items.map((course) => catalogApi.lessons(course.id, session.access_token).then((lessons) => lessons.length)));
      if (!active) return;
      const pathByCourse = new Map((paths as CoursePathResponse[]).map((path) => [path.course.id, path]));
      setCourses(result.items.map((course, index) => ({ ...course, lessonCount: lessonCounts[index], enrolled: enrolled.has(course.id), progressPercent: pathByCourse.get(course.id)?.progressPercent ?? 0, progressStatus: pathByCourse.get(course.id)?.status, progressLine: pathByCourse.has(course.id) ? courseProgressLine(pathByCourse.get(course.id)!) : undefined })));
      setAttempts(ownAttempts);
    })().catch((requestError: unknown) => { if (active) setError(describeLearningLoadFailure(requestError).message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session]);

  const visible = useMemo(() => {
    const value = query.trim().toLowerCase();
    return courses.filter((course) => (!value || `${course.title} ${course.description ?? ""} ${(course.tags ?? []).join(" ")}`.toLowerCase().includes(value))
      && (!levelFilter || course.level === levelFilter) && (!tagFilter || (course.tags ?? []).some((tag) => tag.toLowerCase() === tagFilter.toLowerCase())));
  }, [courses, query, levelFilter, tagFilter]);
  const allTags = useMemo(() => [...new Set(courses.flatMap((course) => course.tags ?? []))].sort((a, b) => a.localeCompare(b)), [courses]);
  const inProgress = attempts.filter((attempt) => attempt.status === "in_progress").length;
  const name = useDisplayName();

  if (role === 'admin') {
    return <Navigate to="/admin/courses" replace />;
  }

  return <main className="mx-auto w-full max-w-page px-4 py-6 md:px-8 md:py-8">
    <PageHeader className="break-words" title={`Welcome back, ${name}.`} description="Everything your teacher has assigned is here. Pick up a course and keep building your robot skills." />
    {courses[0] && !loading && <section aria-label="Continue learning" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
      <p className="text-sm text-ink">{inProgress ? `${inProgress} practice ${inProgress === 1 ? "mission is" : "missions are"} ready to continue.` : "Your next robot mission is ready when you are."}</p>
      <Link to={`/courses/${courses[0].id}`} className="inline-flex items-center gap-1 rounded-sm text-sm font-semibold text-accent-ink hover:text-accent-hover hover:underline">{inProgress ? "Continue learning" : "Begin a course"} <ArrowRightIcon className="h-4 w-4" aria-hidden /></Link>
    </section>}

    {error && <Alert tone="danger" className="mt-5">{error}</Alert>}
    <div className="mt-7">
      <section aria-labelledby="courses-heading"><div className="flex flex-wrap items-end justify-between gap-4"><div><h2 id="courses-heading" className="text-lg font-semibold text-ink">Your courses</h2><p className="mt-1 text-sm text-ink-muted">{loading ? "Loading your course access…" : `${courses.length} course${courses.length === 1 ? "" : "s"} available to you`}</p></div><label className="flex h-10 w-full items-center gap-2 rounded-lg border border-line-input bg-surface px-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent sm:w-[230px]"><SearchIcon className="h-4 w-4 text-ink-subtle" aria-hidden /><input type="search" name="course-search" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search my courses" aria-label="Search my courses" className="w-full bg-transparent text-sm outline-none placeholder:text-ink-subtle" /></label></div>
      <div className="mt-4 flex flex-wrap items-center gap-3" role="group" aria-label="Course filters">
        <label className="text-sm text-ink-muted">Level <select name="level" aria-label="Filter by level" value={levelFilter} onChange={(event) => setLevelFilter(event.target.value)} className={`${inputClasses} ml-1 inline-block w-auto py-1.5`}><option value="">All levels</option>{(Object.keys(LEVEL_LABEL) as Array<keyof typeof LEVEL_LABEL>).map((level) => <option key={level} value={level}>{LEVEL_LABEL[level]}</option>)}</select></label>
        <label className="text-sm text-ink-muted">Tag <select name="tag" aria-label="Filter by tag" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)} className={`${inputClasses} ml-1 inline-block w-auto py-1.5`}><option value="">All tags</option>{allTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}</select></label>
        {(levelFilter || tagFilter) && <button type="button" onClick={() => { setLevelFilter(""); setTagFilter(""); }} className="rounded-sm text-sm font-medium text-accent-ink underline underline-offset-4 hover:text-accent-hover">Clear filters</button>}
        <Link to="/learning-path" className="ml-auto text-sm font-medium text-accent-ink underline hover:text-accent">View my learning path</Link>
      </div>
      {loading ? <CourseSkeletons /> : error ? null : visible.length === 0 ? <EmptyState icon={<SearchXIcon />} title={courses.length ? "No matching courses" : "No courses yet"} description={courses.length ? "Try a different search." : "Ask your teacher to add you to a classroom or course."} /> : <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map((course) => <CourseTile key={course.id} course={course} />)}</div>}</section>
    </div>
  </main>;
}

function CourseTile({ course }: { course: CourseCard }) {
  return <article className="flex flex-col rounded-lg border border-line bg-surface p-5 transition-colors duration-150 hover:border-line-strong">
    <h3 className="break-words text-lg font-semibold leading-snug text-ink">{course.title}</h3>
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-muted">
      {course.status !== "published" && <StatusBadge status={course.status === "draft" ? "draft" : course.status === "archived" ? "archived" : "none"} className="capitalize">{course.status}</StatusBadge>}
      {isAcademicLevel(course.level) && <span data-testid="level-badge" data-level={course.level} className="font-medium text-ink">{LEVEL_LABEL[course.level]}</span>}
      {!!course.tags?.length && <ul aria-label="Course tags" className="flex flex-wrap gap-x-1">{course.tags.map((tag, index) => <li key={tag}>{tag}{index < (course.tags?.length ?? 0) - 1 ? "," : ""}</li>)}</ul>}
      {!course.enrolled && <StatusBadge status="none">Not enrolled</StatusBadge>}
    </div>
    <p className="mt-2 line-clamp-2 text-sm text-ink-muted">{course.description ?? "A guided VISTA robotics course."}</p>
    <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-muted"><BookOpenIcon className="h-3.5 w-3.5" aria-hidden />{course.lessonCount} lesson{course.lessonCount === 1 ? "" : "s"}<span aria-hidden>·</span><Clock3Icon className="h-3.5 w-3.5" aria-hidden />Self-paced</p>
    <div className="mt-auto pt-4"><div className="mb-1.5 flex items-center justify-between text-xs text-ink-muted"><StatusBadge status={courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent }) === "Completed" ? "completed" : courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent }) === "In progress" ? "inProgress" : "notStarted"}>{courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent }) === "Not started" ? "Ready to start" : courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent })}</StatusBadge><span className="tabular">{formatPercent(course.progressPercent)}</span></div><ProgressBar value={course.progressPercent} label={`${course.title} progress`} />{course.progressLine && <p className="mt-1 text-xs text-ink-subtle" data-testid="course-card-progress-line">{course.progressLine}</p>}</div>
    <Link to={`/courses/${course.id}`} className={buttonClasses(courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent }) === "In progress" ? "primary" : "secondary", "md", "mt-4 w-full")}>{courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent }) === "Completed" ? "Review course" : courseProgressLabel({ status: course.progressStatus, progressPercent: course.progressPercent }) === "In progress" ? "Continue course" : "Open course"}<ArrowRightIcon className="h-4 w-4" aria-hidden /></Link>
  </article>;
}

function CourseSkeletons() { return <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-[240px] animate-pulse rounded-lg border border-line bg-sunken/60" />)}</div>; }
