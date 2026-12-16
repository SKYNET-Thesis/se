# Course Template (Excel) import — PR-COURSE-T1

An instructor fills **one workbook** (`vista-course-template-v1.xlsx`), uploads it in *Course Management → Import Course*, reviews a preview, confirms, and a **new DRAFT course** is created. It is never published, and no classroom, enrolment, account or robot is created.

There is **one import system**. The workbook is only a friendlier way to write a `vista-course-package` 1.0 (see `COURSE_PACKAGE_FORMAT.md`):

```
.xlsx ──► readWorkbook ──► convertCourseWorkbook ──► ExportRows ──► buildCoursePackage (W7: sort, local keys, contentChecksum)
                                                                          │
                                  analyzeCoursePackage (W8, one verdict) ◄┘  → located problems  (Sheet!Cell)
                                                                          │
   JSON file ────────────────────────────────────────────────────────────┤
                                                                          ▼
                       POST admin/courses/import/preview  →  POST admin/courses/import  →  one PostgreSQL transaction
```

* No XLSX → SQL path. No new table or migration. The W7 export format is unchanged; the checksum is W7's `contentChecksum` (never a new algorithm, never "fixed" for a JSON file).
* JSON import is untouched: it goes straight to `preview`/`import`.
* The converter writes nothing. The package it returns still has to pass the W8 preview and import, which re-validate every byte, so the browser cannot skip a check.

## Endpoints

| Method / path | Purpose | Guard |
|---|---|---|
| `GET admin/courses/import/template` | The static template file (no course data). | signed-in user who may import (`learning.course.author` in a school, or System Administrator) |
| `POST admin/courses/import/xlsx` (multipart `file`, optional `organizationId`) | Workbook → `{ ok, issues[], warnings[], truncated, package, analysisWarnings }`. Always 200 for a readable upload, even when `ok:false`. | same as `import`: the caller is authorised **before** the file is read (403 first) |
| `POST admin/courses/import/preview`, `POST admin/courses/import` | Unchanged (W8). | unchanged |

Upload limits: 1 MB, one file, `.xlsx` only (413 / 400). Workbook limits: ≤ 30 sheets, ≤ 3000 rows per sheet, ≤ 40 columns, ≤ 32 767 characters per cell, ≤ 24 MB inflated, ≤ 200 zip parts.
The school and the owner come from the caller's account, never from the file. A UUID anywhere in a cell is refused.

## Sheets

`README` (instructions, template version `vista-course-template-v1`; optional) and the data sheets below. Every data sheet: column A `Example` (rows marked `EXAMPLE` or `HINT` are ignored), row 1 headers (red = required; columns are matched **by name**), row 2 a grey `HINT` row, then the yellow `EXAMPLE` rows. Clear the `EXAMPLE` marker of the example rows to import the example course unchanged.

| Sheet | Key | Notes |
|---|---|---|
| Course | – | exactly one row: Title, Description, Level Code, Tags |
| Modules | Module Key | Title, Order, Summary, Prerequisite Module Keys / Required / Minimum Score |
| Objectives | Objective Key | Module Key, Code, Description, Order, Competencies (`CODE=weight; …`) |
| Sections | Section Key | Module Key, Title, Order, Status (draft/published) |
| Activities | Activity Key | Section Key, Title, Type, Order, Required, Status, Assignment Key, Reading Text, Objective Keys |
| Assignments | Assignment Key | Module Key, Kind (practical/quiz), Title, Instructions, Difficulty, Assignment Type, Grading Method, Pass Score, Learning Objectives, Quiz Pass Percent, Quiz Max Attempts |
| Practical | (Assignment Key) | Language (blockly/python), Starter Code (Python), Starter Workspace (Blockly JSON), Simulation Criteria (JSON), Hints, Hints Enabled |
| Rubrics | – | Assignment Key, Criterion, Description, Max Points, Order, Level 1–4 (all four or none) |
| Questions | Question Key | Module Key, Code, Domain |
| Question Versions | Version Key | Question Key, Version Number, Status, Type, Difficulty, Cognitive Level, Stem, Option A–F, Correct Answer, Explanation, Source Reference, Objective Keys — one row per version, so history is kept |
| Quiz Questions | – | Assignment Key, Version Key, Order, Points |
| Resources | Resource Key (optional) | File Name, MIME Type, Size Bytes. **Record only** (listed as a warning; files are never imported; no URL or object key is accepted) |

Local keys (`M01`, `S01`, `A01`, `AS01`, `Q01`, `QV01`, `R01`, …) are unique across the whole workbook (case-insensitively), use letters, digits and `. _ -`, and exist only in the file; the database issues new ids. Blank `Order` cells follow the row order. Reading Text: blank line = paragraph, `# ` heading, `- ` bullets, ``` fenced code.

## Rules enforced with a cell location

Missing sheet / column, bad or duplicate key, missing module/section/assignment/objective/version references, orphan sections and activities, activity ↔ assignment kind (knowledge_check needs a quiz, practicals need a practical, same module), unsupported enums, bad order or numbers, a practical without a `Practical` row, invalid Blockly workspace / Python starter / simulation criteria (the same validators authoring uses), rubric descriptors (4 or none), question content (options, answer letters, `true_false`, explanation and objective before publishing), quiz pins (published/archived versions only, same module, one version per question), formulas, text starting with `=` or `@`, macros, external links, embedded objects. Anything the shared analyzer still finds is mapped back to the row it came from (for example `Practical!E5 — Invalid Blockly workspace: …`).

## Duplicates (W8 policy kept)

Same title in the same school ⇒ a warning; same content ⇒ `DUPLICATE_CONTENT` and an explicit "create another copy" confirmation (`allowDuplicate`). T1 makes "same content" reliable for packages that cannot round-trip byte for byte (a record-only resource list, image references, an unknown competency): the existing course's export is compared with the package **by import plan** as well as by checksum. No overwrite, no new table.

## Security

Authenticated + `learning.course.author` in the target school (or System Administrator); active membership; tenant isolation; no Student import. Starter code and Blockly workspaces are parsed as data and stored; nothing is executed, fetched or sent to Edge/MuJoCo. Raw database errors are never returned (W8 reason categories). Conversion logs only the error name, never workbook content (answer keys, starter code).

## Verification status

See the PR-COURSE-T1 report. Backend: `course-xlsx.spec.ts` (39 cases), `course-xlsx.db.spec.ts` (real PostgreSQL 17: XLSX → import → export, JSON regression, invalid workbook writes nothing, injected rollback, duplicates, concurrency, tenant), `course-xlsx.http.db.spec.ts` (real `SupabaseAuthGuard`). Web: `courseTemplate.ui.spec.tsx`. Not verified: opening the file in Microsoft Excel (read back with openpyxl only; LibreOffice could not load even a known-good file in the test sandbox), Production, any robot.
