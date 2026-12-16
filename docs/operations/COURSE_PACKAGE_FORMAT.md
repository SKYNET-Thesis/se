# VISTA Course Package (`vista-course-package`) — format 1.0

Written for: engineers building the Course Import (W8) and anyone who keeps or shares an exported course file.

PR-W7 implements **export and package validation only**. Import is not implemented.

## What it is

One JSON file that holds the training content of one Course: its modules, sections, activities, assignment templates (Blockly and Python practicals, quizzes), rubrics and the question bank those quizzes use. It is built from the same tables that `copy_course_curriculum` copies when a course version is created, so it is the same notion of "course content" the platform already uses. There is no second course model.

- Endpoint: `GET /admin/courses/:courseId/export` (read only; `Content-Disposition: attachment`, `Cache-Control: no-store`).
- Code: `services/education-api/src/modules/learning/course-package.ts` (pure builder and validator), `course-export.service.ts` (reads, authorizes), `course-export.controller.ts`.
- File name: `vista-course-<ascii-title>-<yyyymmdd>.json`.

## Who may export

Only someone who may **author** the course: `learning.course.author` in the owning school, or a System Administrator for a global course. Everyone else, another school's author included, gets the same `404 Course was not found` as for a course that does not exist. The package contains answer keys, so it is never offered to someone who could not already see them. `containsAnswerKeys` is always `true` and the web UI says so.

## Top-level shape

| Field | Meaning |
|---|---|
| `format` | Always `"vista-course-package"`. |
| `formatVersion` | `"MAJOR.MINOR"`, now `"1.0"`. |
| `schemaVersion` | Integer, now `1`. Bumped only when a field changes meaning. |
| `exportedAt` | ISO time. Not part of the checksum. |
| `containsAnswerKeys` | `true`. |
| `course` | `title`, `description`, `tags`, `level {code,title}`. |
| `modules[]` | In order. See below. |
| `questionBank[]` | Questions with their versions, answer keys, options. |
| `resources` | `mediaAssets[]` metadata only, `policy: "metadata-only"`. |
| `unresolvedReferences[]` | Things the package could not carry (`path`, `kind`, `required`). |
| `excludedData[]` | Plain-language list of what is never exported. |
| `contentSha256` | SHA-256 of the canonical JSON of the package without `exportedAt` and `contentSha256`. |

```
modules[]    key m1.. · title · ordinal · content · objectives[] · sections[] · assignments[] · prerequisites[]
sections[]   key m1-s1.. · title · ordinal · status · activities[]
activities[] key m1-s1-a1.. · title · type · ordinal · required · status · contentRef · content · objectiveKeys[]
assignments[] key m1-as1.. · kind practical|quiz|challenge|other · title · instructions · objectives[] · difficulty · assignmentType · passScore · gradingMethod
              allowedBlocks · challengeTitle · settings · practical? · rubric[] · quiz?[]
practical    language · starterCode (Python) · starterWorkspace (Blockly) · simulationCriteria · hints · hintsEnabled   (only fields that exist)
questionBank[] key q1.. · code · domain · moduleKey · versions[] { key q1-v1.. · versionNumber · status · type · difficulty · cognitiveLevel · stem · options · answerKey · explanation · sourceReference · objectiveKeys[] }
```

## Identifiers: local keys, never database ids

Every item is identified by a **local key** (`m1`, `m1-s2`, `m1-s2-a3`, `m1-o1`, `m1-as1`, `q1`, `q1-v1`, `r1`). Order is the array order and `ordinal`. No database UUID appears anywhere in the file (a test scans for the pattern). A UUID found inside free content (an activity block that points to a media asset) is rewritten to the local key of the item it points to. A UUID that points outside the course is **not copied**: it becomes `unresolved:N` and is listed in `unresolvedReferences`.

`required: true` means the link is structural (for example an activity's `contentRef`). Export fails with `422 COURSE_EXPORT_INVALID` rather than produce a package whose structure is broken. `required: false` (an id inside prose, a robot challenge from the shared library, prerequisite courses recorded as a count) is listed and the export succeeds. Nothing is ever dropped silently.

## Practical templates

`practical` holds what a student editor needs; `settings` holds the rest of the original `constraints` (attachments and similar). An importer rebuilds the original with `{ ...settings, ...practical }`. The internal `templateId` link is removed. Blockly keeps the workspace JSON; Python keeps the starter code. `simulationCriteria` is the evaluation recipe used by Run & Evaluate. Only classroom-independent templates are exported: copies a classroom authored (`classroom_authored = true`) are not.

## Quizzes and rubrics

A quiz's `settings` hold `passPercent` and, optionally, `maxAttempts` (1–100): the course's default attempt limit. A classroom delivery created without its own limit takes it; without it attempts are unlimited. A limit set on one classroom delivery is classroom data and is not exported. In the Excel template it is the `Quiz Max Attempts` column.

A quiz assignment lists `quiz[] { questionKey, versionKey, ordinal, points }`. Questions are stored once in `questionBank`, all versions, with their `status`. Rubric criteria are listed per assignment with `maxPoints`, `ordinal` and `descriptors`.

## Never exported

Student submissions and attempts; grades and feedback; enrolments, classrooms and offerings; user accounts, memberships and credentials; access tokens, API keys, school secrets; robot resources, serial numbers, Edge devices, Station Binding; physical execution history and lab sessions; authorization records, tenant ids and database ids; media binaries (metadata only). Two layers enforce it: the SQL reads only course-content tables, and `findSensitiveData` rejects any key (password, secret, token, api key, serial, device id, robot id, user id, organization id, email…) or secret-looking value (JWT, AWS key, `sk-…`, private key) anywhere in the document. A hit blocks the export with `422`; the message names the path, never the value.

## Importing a package (W8)

**Endpoints** (Supabase JWT, permission `learning.course.author`):

| Call | Effect |
|---|---|
| `POST /admin/courses/import/preview` `{package, organizationId?}` | Read-only. Returns `valid`, `problems`, `warnings`, `summary` (counts), `duplicates`, `contentSha256`. Writes nothing. |
| `POST /admin/courses/import` `{package, expectedSha256, organizationId?, title?, allowDuplicate?}` | Re-validates everything, then creates a **new draft course** in one transaction. Returns `{courseId, title, status:'draft', summary, warnings}`. |

**Rules**

1. Preview and import run the same `analyzeCoursePackage`: shape limits (1 MiB, depth 40, 60 000 nodes, per-level counts) → `validateCoursePackage` (format, version, checksum, duplicate keys, missing references, secrets) → the authoring validators (practical content, activity content, question content, academic enums, numeric ranges). A bad checksum is never repaired.
2. The school comes from the caller (`organizationId` only picks among schools they may author for; a System Administrator imports a global course). The file's own organisation or user data is never read. Every database id is new; UUID-shaped values inside content are removed with a warning.
3. The course is always `draft`, version 1, unlocked. No offering, classroom, enrolment, submission, user, robot or device row is created. Nothing is published or assigned.
4. Written in the database's own order: course → modules (+ prerequisites) → objectives and competencies → sections → activities → assignments (practical templates, quizzes) → rubric criteria → questions → versions → version objectives → status steps (`in_review` → `published` → `archived`) → quiz pins. The triggers stay in force; a package the database would refuse fails and rolls back.
5. Starter code and workspaces are stored as data and never executed. Edge and MuJoCo are not called.
6. Media: `included:false` entries are listed as a warning and not imported; image references to them are removed, and an activity left with only such an image becomes a draft. Robot challenges travel in `challenges[]` (task, scene, rules; assignments name one by `challengeKey`): an identical challenge the school already sees is reused, otherwise one is created, published only if the source was, its rules compile and the importer may publish. `physical_lab` assignments keep their instructions, rubric and `completionAuthority` / `requiresPriorSymbolicPass`; the activity stays a draft. No robot, station binding, Edge identity, approval or execution permission is ever written. A file made before challenges travelled skips such an assignment with a warning. Prerequisite **courses** are not recreated.
7. Duplicates: a course of the same school with the same title whose export has the same `contentSha256` is reported (`DUPLICATE_CONTENT`); import then needs `allowDuplicate:true` (an explicit user confirmation). Concurrent imports of one package are serialised by a transaction advisory lock, so a double submit or retry creates one course. Limit: no schema was added, so a copy that was renamed or edited is not recognised as a duplicate.
8. Errors: 403 (no permission / school not allowed), 400 `ORGANIZATION_REQUIRED`, 422 `COURSE_IMPORT_INVALID` (with `problems`), 409 `PACKAGE_CHANGED`, 409 `DUPLICATE_CONTENT`, 422 `COURSE_IMPORT_FAILED` (database refusal; only the database message, never package content).

## Verification status

- Backend unit and fake-database specs, web specs and Chrome visual QA: see the PR-W8 report.
- Real PostgreSQL 17 (disposable, loopback, `vista_test_*`): `course-export.db.spec.ts`, `course-import.db.spec.ts` and the real-guard HTTP specs (`*.http.db.spec.ts`) pass. Export → import → export of the W4 "SO-101 Demo" course is **identical** (same normalised content and the same `contentSha256`). The fixture course round-trips with exactly four expected differences (media list, two media references, one activity downgraded to draft).
- Rollback was tested with injected failures at three write steps and with a real trigger refusal; no row is left behind.
- NOT VERIFIED: Production, a physical robot, Edge/MuJoCo (not part of import).

## Course Template (Excel)

A filled `vista-course-template-v1.xlsx` is converted to this same package format and then follows the same preview and import: see `COURSE_TEMPLATE_IMPORT.md` (PR-COURSE-T1).
