import { useMemo, useState, type ReactNode } from 'react';
import { ArchiveIcon, BookOpenIcon, CheckCircle2Icon, FileEditIcon, SearchIcon, XIcon } from 'lucide-react';
import type { ApiCourse } from '../../lib/api';
import { Badge, type BadgeTone } from '../ui/Badge';
import { EmptyState } from '../ui/EmptyState';
import { StatusBadge } from '../ui/StatusBadge';
import { assignmentStatusKey } from '../ui/statusTones';

interface CourseManagementListProps {
  courses: ApiCourse[];
  loading: boolean;
  totalDescription: string;
  emptyDescription: string;
  selectedCourseId?: string;
  onSelect?: (course: ApiCourse) => void;
  renderActions: (course: ApiCourse, selected: boolean) => ReactNode;
  renderResources?: (firstVisibleCourse: ApiCourse | undefined) => ReactNode;
}

export function CourseManagementList({
  courses, loading, totalDescription, emptyDescription,
  selectedCourseId, onSelect, renderActions, renderResources,
}: CourseManagementListProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'published' | 'archived'>('all');

  // Derive compact statistics
  const stats = useMemo(() => {
    const total = courses.length;
    const published = courses.filter((c) => c.status === 'published').length;
    const draft = courses.filter((c) => c.status === 'draft').length;
    const archived = courses.filter((c) => c.status === 'archived').length;
    return { total, published, draft, archived };
  }, [courses]);

  // Client-side search and filtering
  const filteredCourses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses.filter((course) => {
      const matchesStatus = statusFilter === 'all' || course.status === statusFilter;
      const matchesQuery =
        !q ||
        course.title.toLowerCase().includes(q) ||
        (course.description && course.description.toLowerCase().includes(q));
      return matchesStatus && matchesQuery;
    });
  }, [courses, search, statusFilter]);

  return (
    <>
      {/* Summary Statistics */}
      <section aria-label="Course summary statistics" className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Total Courses"
          value={stats.total}
          subtext={totalDescription}
          icon={<BookOpenIcon className="h-4 w-4 text-accent" />}
        />
        <StatCard
          label="Published"
          value={stats.published}
          subtext="Live in catalog"
          tone="ok"
          icon={<CheckCircle2Icon className="h-4 w-4 text-ok" />}
        />
        <StatCard
          label="Draft"
          value={stats.draft}
          subtext="Authoring in progress"
          tone="warn"
          icon={<FileEditIcon className="h-4 w-4 text-warn" />}
        />
        <StatCard
          label="Archived"
          value={stats.archived}
          subtext="Retired templates"
          tone="neutral"
          icon={<ArchiveIcon className="h-4 w-4 text-ink-muted" />}
        />
      </section>

      {renderResources?.(filteredCourses[0])}

      {/* Search and Filters */}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <label className="flex h-9 w-full max-w-sm items-center gap-2 rounded-md border border-line-input bg-surface px-3 text-sm focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
            <SearchIcon className="h-4 w-4 text-ink-subtle shrink-0" aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search courses..."
              aria-label="Search courses"
              className="w-full bg-transparent text-sm outline-none placeholder:text-ink-subtle"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="text-ink-subtle hover:text-ink"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </label>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="Filter by status"
            className="h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
          >
            <option value="all">All statuses ({stats.total})</option>
            <option value="draft">Draft ({stats.draft})</option>
            <option value="published">Published ({stats.published})</option>
            <option value="archived">Archived ({stats.archived})</option>
          </select>
        </div>

        <span className="text-xs text-ink-muted">
          Showing {filteredCourses.length} of {stats.total} course{stats.total === 1 ? '' : 's'}
        </span>
      </div>

      {/* Course Listing Table */}
      {loading ? (
        <div className="mt-4 space-y-2 rounded-xl border border-line bg-surface p-6 animate-pulse">
          <div className="h-5 w-48 bg-sunken rounded" />
          <div className="h-10 bg-sunken rounded mt-4" />
          <div className="h-10 bg-sunken rounded" />
          <div className="h-10 bg-sunken rounded" />
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            icon={<BookOpenIcon className="h-8 w-8 text-ink-muted" />}
            title={stats.total === 0 ? 'No courses yet' : 'No matching courses'}
            description={
              stats.total === 0
                ? emptyDescription
                : 'Try clearing your search query or changing the status filter.'
            }
          />
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-xl border border-line bg-surface shadow-hairline">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm" aria-label="Course management list">
              <thead>
                <tr className="border-b border-line bg-sunken/40 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                  <th scope="col" className="px-5 py-3.5">Course</th>
                  <th scope="col" className="px-4 py-3.5">Description</th>
                  <th scope="col" className="px-4 py-3.5">Status</th>
                  <th scope="col" className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredCourses.map((course) => {
                  const isSelected = selectedCourseId === course.id;
                  return (
                    <tr
                      key={course.id}
                      className={`transition-colors ${
                        isSelected
                          ? 'bg-accent-soft/40'
                          : 'hover:bg-sunken/40'
                      }`}
                    >
                      <td className="px-5 py-4">
                        {onSelect ? (
                          <button type="button" onClick={() => onSelect(course)} className="group w-full text-left" aria-label={`Select ${course.title}`}>
                            <CourseTitle course={course} />
                          </button>
                        ) : <CourseTitle course={course} />}
                      </td>
                      <td className="px-4 py-4 max-w-sm">
                        <p className="line-clamp-2 text-sm text-ink-muted">
                          {course.description || <span className="italic text-ink-subtle">No description</span>}
                        </p>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <StatusBadge status={assignmentStatusKey(course.status)}>
                          {course.status.charAt(0).toUpperCase() + course.status.slice(1)}
                        </StatusBadge>
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {renderActions(course, isSelected)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function CourseTitle({ course }: { course: ApiCourse }) {
  return (
    <>
      <p className="font-semibold text-ink transition-colors group-hover:text-accent">{course.title}</p>
      <p className="mt-0.5 text-xs text-ink-subtle">Version {course.version_number ?? 1}</p>
    </>
  );
}

function StatCard({
  label,
  value,
  subtext,
  tone,
  icon,
}: {
  label: string;
  value: number;
  subtext: string;
  tone?: BadgeTone;
  icon?: ReactNode;
}) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4 sm:p-5 shadow-hairline">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-ink-muted">{label}</p>
        {icon}
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <p className="text-2xl font-bold tracking-tight text-ink">{value}</p>
        {tone && (
          <Badge tone={tone} dot className="scale-90 origin-left">
            {tone === 'ok' ? 'Live' : tone === 'warn' ? 'Draft' : 'Archived'}
          </Badge>
        )}
      </div>
      <p className="mt-1 text-2xs text-ink-subtle">{subtext}</p>
    </article>
  );
}
