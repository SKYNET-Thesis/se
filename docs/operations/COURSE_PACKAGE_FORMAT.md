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

A quiz assignment lists `quiz[] { questionKey, versionKey, ordinal, points }`. Questions are stored once in `questionBank`, all versions, with their `status`. Rubric criteria are listed per assignment with `maxPoints`, `ordinal` and `descriptors`.

## Never exported

Student submissions and attempts; grades and feedback; enrolments, classrooms and offerings; user accounts, memberships and credentials; access tokens, API keys, school secrets; robot resources, serial numbers, Edge devices, Station Binding; physical execution history and lab sessions; authorization records, tenant ids and database ids; media binaries (metadata only). Two layers enforce it: the SQL reads only course-content tables, and `findSensitiveData` rejects any key (password, secret, token, api key, serial, device id, robot id, user id, organization id, email…) or secret-looking value (JWT, AWS key, `sk-…`, private key) anywhere in the document. A hit blocks the export with `422`; the message names the path, never the value.

## Rules for the importer (W8)

1. Run `validateCoursePackage` first. Refuse unless it returns no problems.
2. Check `format`. Accept the same **MAJOR** of `formatVersion`; a higher MINOR is readable (ignore unknown fields). Refuse a different MAJOR with a clear message.
3. Create new database ids for everything and keep a `key → new id` map. Rewrite keys inside `content`, `contentRef`, `settings`, `quiz` and objective links through that map. Never expect or reuse an original id.
4. Import into a **draft** course only. Do not publish, enrol, or touch classrooms.
5. `resources.mediaAssets` carries no files. Bring the files separately or leave the references empty and tell the user.
6. Treat `unresolvedReferences` as a to-do list for the user, not as errors, except `required: true` which cannot appear in a valid package.
7. `contentSha256` supports duplicate detection (same content, same school) and integrity checking. Recompute it the same way: canonical JSON (sorted keys, no whitespace) of the package without `exportedAt` and `contentSha256`.
8. One transaction; any failure leaves nothing behind.

## Verification status

Backend and web unit tests cover the builder, validator, service (fake database), controller and UI. A run against a real PostgreSQL with the actual SQL is **NOT VERIFIED** in W7 (no isolated database was allowed). The SQL follows the column names used by `copy_course_curriculum`; run the export once against a disposable bootstrapped database before W8 depends on it.
