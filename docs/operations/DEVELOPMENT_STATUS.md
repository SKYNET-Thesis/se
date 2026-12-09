# VISTA — Development Status

> Last updated: 2026-11-07. Results marked *reported* were supplied by a prior
> session and were not re-executed here. Results marked *verified* were observed
> in this session's working tree.

## Branch / worktree

- Repository root: `/home/quangduc/Code/vista/se`
- Course Management worktree: `.worktrees/course-catalog-classroom-enrollment`
  (branch `feat/course-catalog-classroom-enrollment`)
- Main checkout `se/` is on `feat/course1-learning-experience`.

## Course Management — implementation state

### System Admin

| Feature | State |
| --- | --- |
| Global course catalog list | Implemented — `pages/admin/AdminCourses.tsx` |
| Create course | Implemented 2026-11-07 (added in this session) |
| Edit course details | Implemented 2026-11-07 (added in this session) |
| Publish / archive | Implemented |
| Canonical curriculum editor (lesson → section → activity) | Implemented — `CanonicalCurriculumEditor.tsx` |
| Lesson prerequisites | Implemented |
| Reorder lessons / sections / activities | Implemented |

### School Admin

Published-course offering creation, classroom create/edit/archive, teacher and
student assignment, offering reassignment, enrollment revoke/rejoin: implemented
in `pages/school/SchoolManagement.tsx` plus `education-admin` API.

### Student

My Learning, enrollment-scoped visibility, lesson and activity progression:
implemented. Historical progress preserved across revocation.

### Teacher

Assigned classrooms, roster, assignments, student progress, evidence review:
implemented.

## Resolved issue — System Admin "Course catalogue" opened Student My Learning

**Symptom.** System Admin clicking *Course catalogue* received the learner page
("Welcome back, admin", "Your courses", "Keep going", "How course access works").

**Root cause (confirmed by source inspection).**
1. `data/navigation.ts` mapped the admin sidebar item to `/courses`, which is
   `pages/Courses.tsx` — the learner catalog, not an admin page.
2. No `admin/courses` route existed in `App.tsx` on the main checkout, and
   `AdminCourses.tsx` / `CanonicalCurriculumEditor.tsx` existed only as
   uncommitted files inside this worktree.

**Fix (this session).**
- Admin sidebar item now targets `/admin/courses`.
- `AdminCourses` gained Create course and Edit details entry points, wired to the
  existing `POST /admin/courses` and `PATCH /admin/courses/:id` endpoints.
- `/admin/courses` route remains guarded by `RequireRole roles={['admin']}`;
  the backend still enforces `assertSystemAdministrator`.

Learner, teacher and school-admin routes were not changed.

## Verification in this session

| Check | Result |
| --- | --- |
| `npx vite build` (web/robot-edu) | PASS — built in 8.26s |
| `npx vitest run` (full frontend) | PASS — 37 files, 215 tests |
| `CanonicalCurriculumEditor.spec.tsx` | PASS — 6/6 |
| `npx tsc --noEmit` | Pre-existing repo-wide errors (unused React imports, `lessonActivities.ts` union mismatch); none in files changed here |
| `git diff --check` | PASS |

Not executed in this session: backend regression, authenticated cross-role HTTP
E2E, PostgreSQL enrollment lifecycle suite, browsers-based UI verification.

## Reported historical results (not re-run)

- Backend regression: 52 suites / 464 tests PASS.
- Canonical Curriculum Editor: 6 focused tests PASS.
- PostgreSQL enrollment lifecycle/concurrency: 10/10 PASS.
- Current-schema provisioning on disposable PostgreSQL 16: PASS.

## Open blockers

1. No authenticated cross-role HTTP E2E has been executed.
2. `AdminCourses` depends on `catalogApi.courses` (`GET /courses`), which returns
   courses visible to the caller; confirm the system-admin listing includes drafts
   in a real request.
3. School Admin has no dedicated offering management page; offerings are created
   implicitly when a classroom is created.
4. Production migration readiness remains NO-GO — see
   `DATABASE_MIGRATION_STATUS.md`.
5. `tsc --noEmit` is not clean repo-wide, so type checking cannot be used as a
   gate yet.

## Known web UI issues (recorded 2026-12-04, not fixed)

- `/practice/:attemptId` at 1280px: `main` scrolls horizontally (scrollWidth 1116 vs clientWidth 1040) and the right column is cut off. Same measurement on `57ac6b3`, so it predates the brand color refresh.
- `/login` at 1280px: the word "move." in the headline overlaps the robot image.
- Vitest: `DownloadPage.spec.tsx` ("Coming soon") and `StudentAssignments.spec.tsx` test 15 (date format) fail, also on `57ac6b3`.

## WF-02 D1 v2 — grading and learning-progress policy (recorded 2026-12-09)

Branch `feat/wf02-d1-grading-progress`. No schema change; stored scores, Passed outcomes and grading algorithms are unchanged.

### Rules

- Quiz (`knowledge_check`): only `evaluated` attempts count. Best = highest, Latest = newest, Passed = any attempt whose `result_snapshot.passed` is true. Passed is never recalculated.
- Rubric assignment: the official grade is the newest attempt (by attempt number, not release time) with a released, scored grade. Otherwise it is `Ungraded`, never 0. Learner Progress shows, among the assignments' official grades, the one released most recently.
- Applicable assignments: deliveries `published` or `closed`, excluding those whose `close_at` had passed at the learner's `enrolled_at`. No close timestamp other than `close_at` exists, so a `closed` delivery without one stays counted.
- Lesson completion is shared across classes of the same course version (unchanged). `minimum_score` reads only the current class on the attempt, submit and completion paths.
- Score percentages are displayed as whole numbers rounded **down** (`formatPercent`), so a displayed value never reaches a pass mark the attempt did not reach: 79.5 reads 79% and Failed, exactly 80 reads 80% and Passed. Only the display is affected.

### Breaking API change (API and web must ship in the same deploy)

- `GET /classrooms/:id/learner-progress`: `bestScore` removed; `quizzesPassed`, `quizzesApplicable`, `rubricsGraded`, `rubricsApplicable` and `latestOfficialGrade` added.
- `GET /classrooms/:id/learner-progress/:learner/lessons`: `bestQuizScore` removed; per-assignment `assignments` added.
- Additive: Gradebook rows gained `bestScore`, `latestScore` and `official`; `my-learning` and student quizzes gained best/latest/passed fields. These `bestScore` / `best_score` fields are the new per-quiz values, not the removed class-wide one.

### Acceptance status

| Item | Status |
| --- | --- |
| AC-01 to AC-11, AC-13 | PASS (real PostgreSQL tests in `d1-grading-progress.db.spec.ts`, UI component tests) |
| AC-12 `minimum_score` scoped to the current class | **PARTIAL** — attempt start, quiz submit and symbolic completion are scoped; the Course Path has no class context (see below) |
| AC-14 closed before enrolment | PASS for the supported flow (`close_at`); limitation below |

### Known limitations and follow-up

- **AC-12 follow-up task (not in this PR):** the Course Path request carries no class, so for a learner active in two classes of one course it reads both: a lesson can look unlocked (and its content and media readable) while starting the attempt in the other class is refused. Decided: do not add `classroomId` or change the Course Path API in this PR. A later task needs a product decision on which class the course page represents. Practical exposure today is nil: nothing in the application writes a non-null `minimum_score` and there is no configuration UI for it.
- A rubric-only lesson can never satisfy `minimum_score`, because rubric grading does not write `attempt.score`.
- AC-14: no application flow sets a delivery to `closed`; closing is the `close_at` time, which can be edited and has no history. Moving `close_at` before a learner's `enrolled_at` removes that quiz from the learner's indicators (the evidence itself stays). A learner who rejoins keeps the first `enrolled_at`.
- PostgreSQL 17 CI is pending: database tests and the browser run were executed on a disposable PostgreSQL 18 only, so `course-builder-persistence.db.spec.ts` (asserts "PostgreSQL 17") is red locally for that reason.
- E2E gap: the browser journey grade → release → withdraw → re-release is not fully covered. `lms-assignment-grading` stops at its schedule step on the base commit as well; that flow is covered by the real-PostgreSQL `assignment-grading-lifecycle.db.spec.ts` and `d1-grading-progress.db.spec.ts` only.
