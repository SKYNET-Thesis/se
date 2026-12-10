import { describeLearningLoadFailure } from '../queries/learningLoadError';
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { ArrowRightIcon, BookOpenIcon, Clock3Icon, GraduationCapIcon, SearchIcon, SearchXIcon } from "lucide-react";
import { catalogApi, learnerApi, progressionApi, type ApiAttempt, type ApiCourse, type ApiEnrollment, type CoursePathResponse } from "../lib/api";
import { useSupabaseSession } from "../contexts/SupabaseSessionContext";
import { useDisplayName } from "../lib/displayName";
import { useRole } from "../contexts/RoleContext";
import { EmptyState } from "../components/ui/EmptyState";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { LEVEL_LABEL, LevelBadge, TagChips, isAcademicLevel } from "../components/academic/LevelBadge";
import { buttonClasses } from "../components/ui/Button";
import { inputClasses } from "../components/ui/Field";
import { ProgressBar } from "../components/ui/ProgressBar";

interface CourseCard extends ApiCourse { lessonCount: number; access: "enrolled" | "teacher"; progressPercent: number; }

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
      setCourses(result.items.map((course, index) => ({ ...course, lessonCount: lessonCounts[index], access: enrolled.has(course.id) ? "enrolled" : "teacher", progressPercent: pathByCourse.get(course.id)?.progressPercent ?? 0 })));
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
    <header className="border-b border-line pb-6">
      <p className="flex items-center gap-2 text-label text-accent-ink"><GraduationCapIcon className="h-4 w-4" aria-hidden />My learning</p>
      <h1 className="mt-2 text-page-title text-ink md:text-3xl">Welcome back, {name}.</h1>
      <p className="mt-1.5 max-w-2xl text-[15px] text-ink-muted">Everything your teacher has assigned is here. Pick up a course and keep building your robot skills.</p>
    </header>
    {courses[0] && !loading && <section aria-label="Continue learning" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-accent-soft px-4 py-3">
      <p className="text-sm text-ink">{inProgress ? `${inProgress} practice ${inProgress === 1 ? "mission is" : "missions are"} ready to continue.` : "Your next robot mission is ready when you are."}</p>
      <Link to={`/courses/${courses[0].id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-accent-ink hover:text-accent">{inProgress ? "Continue learning" : "Begin a course"} <ArrowRightIcon className="h-4 w-4" aria-hidden /></Link>
    </section>}

    {error && <Alert tone="danger" className="mt-5">{error}</Alert>}
    <div className="mt-7">
      <section aria-labelledby="courses-heading"><div className="flex flex-wrap items-end justify-between gap-4"><div><h2 id="courses-heading" className="text-lg font-semibold text-ink">Your courses</h2><p className="mt-1 text-sm text-ink-muted">{loading ? "Loading your course access…" : `${courses.length} course${courses.length === 1 ? "" : "s"} available to you`}</p></div><label className="flex h-10 w-full items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 sm:w-[230px]"><SearchIcon className="h-4 w-4 text-ink-subtle" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search my courses" aria-label="Search my courses" className="w-full bg-transparent text-sm outline-none placeholder:text-ink-subtle" /></label></div>
      <div className="mt-4 flex flex-wrap items-center gap-3" role="group" aria-label="Course filters">
        <label className="text-sm text-ink-muted">Level <select aria-label="Filter by level" value={levelFilter} onChange={(event) => setLevelFilter(event.target.value)} className={`${inputClasses} ml-1 inline-block w-auto py-1.5`}><option value="">All levels</option>{(Object.keys(LEVEL_LABEL) as Array<keyof typeof LEVEL_LABEL>).map((level) => <option key={level} value={level}>{LEVEL_LABEL[level]}</option>)}</select></label>
        <label className="text-sm text-ink-muted">Tag <select aria-label="Filter by tag" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)} className={`${inputClasses} ml-1 inline-block w-auto py-1.5`}><option value="">All tags</option>{allTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}</select></label>
        {(levelFilter || tagFilter) && <button type="button" onClick={() => { setLevelFilter(""); setTagFilter(""); }} className="text-sm font-medium text-accent-ink underline">Clear filters</button>}
        <Link to="/learning-path" className="ml-auto text-sm font-medium text-accent-ink underline hover:text-accent">View my learning path</Link>
      </div>
      {loading ? <CourseSkeletons /> : error ? null : visible.length === 0 ? <EmptyState icon={<SearchXIcon />} title={courses.length ? "No matching courses" : "No courses yet"} description={courses.length ? "Try a different search." : "Ask your teacher to add you to a classroom or course."} /> : <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map((course) => <CourseTile key={course.id} course={course} />)}</div>}</section>
    </div>
  </main>;
}

function CourseTile({ course }: { course: CourseCard }) {
  return <article className="flex flex-col rounded-lg border border-line bg-surface p-5 transition-colors duration-150 hover:border-line-strong">
    <div className="flex items-start justify-between gap-3"><Badge tone={course.access === "enrolled" ? "ok" : "accent"} dot>{course.access === "enrolled" ? "Enrolled" : "Teacher assigned"}</Badge><span className="text-2xs font-medium uppercase tracking-wide text-ink-subtle">{course.status}</span></div>
    <h3 className="mt-3 text-lg font-semibold leading-snug text-ink">{course.title}</h3>
    <div className="mt-2 flex flex-wrap items-center gap-2"><LevelBadge level={isAcademicLevel(course.level) ? course.level : null} /><TagChips tags={course.tags} /></div>
    <p className="mt-2 line-clamp-2 text-sm text-ink-muted">{course.description ?? "A guided VISTA robotics course."}</p>
    <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-muted"><BookOpenIcon className="h-3.5 w-3.5" aria-hidden />{course.lessonCount} lesson{course.lessonCount === 1 ? "" : "s"}<span aria-hidden>·</span><Clock3Icon className="h-3.5 w-3.5" aria-hidden />Self-paced</p>
    <div className="mt-auto pt-4"><div className="mb-1.5 flex justify-between text-xs text-ink-muted"><span>{course.progressPercent >= 100 ? "Completed" : course.progressPercent > 0 ? "In progress" : "Ready to start"}</span><span className="tabular">{course.progressPercent}%</span></div><ProgressBar value={course.progressPercent} label={`${course.title} progress`} /></div>
    <Link to={`/courses/${course.id}`} className={buttonClasses(course.progressPercent > 0 && course.progressPercent < 100 ? "primary" : "secondary", "md", "mt-4 w-full")}>{course.progressPercent >= 100 ? "Review course" : course.progressPercent > 0 ? "Continue course" : "Open course"}<ArrowRightIcon className="h-4 w-4" aria-hidden /></Link>
  </article>;
}

function CourseSkeletons() { return <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-[240px] animate-pulse rounded-lg border border-line bg-sunken/60" />)}</div>; }
