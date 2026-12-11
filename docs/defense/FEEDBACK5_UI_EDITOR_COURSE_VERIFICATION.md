# Feedback 5 — editor, UI consistency and course import/export: verification

Baseline: release `e3214bd` (+ this branch). Method: read the code, re-run the relevant automated tests on 2026-12-10, and reuse the end-to-end evidence of Release V2 where the code did not change. Nothing was rewritten: every item below was already implemented.

## 1. Python editor — PASS
| Requirement | Finding | Evidence |
|---|---|---|
| Syntax highlighting | CodeMirror 6 with Python language and a custom highlight theme; line numbers | `PythonEditor.tsx` (`python()`, `pythonHighlighting`) |
| Basic syntax suggestions | Autocomplete for the `robot.*` API (`home, move_joint, open_gripper, close_gripper, wait`) and joint names, editable mode only; the generic completion is off so suggestions are the robot API, not noise | `lib/pythonEditorSupport.ts` + `pythonEditorSupport.spec.ts` |
| Starter code | Per-assignment `starterCode` from the assignment constraints, else the default | `PythonLab.assignment.spec.tsx` |
| Error display, console, history | Console, evaluation card (names what was not met), run history | `SimulationRunPanel.spec.tsx`, `PythonLab.runEvaluate.spec.tsx` |
| Test run on 2026-12-10 | `vitest` on editor support, PythonLab, BlocklyLab, SimulationRunPanel: 6 files, **72 tests passed** | local run |
| Real browser | Python Lab run → MuJoCo PASS → Submit | `web-closure.spec.ts` test 2, passed in Release V2 |
Limit: no syntax *error* checking in the browser (the server/Edge validates and reports); the API reference is a panel beside the editor.

## 2. Blockly — PASS
Toolbox limited to blocks that map to the plan (home, move joint, gripper open/close, wait, repeat unrolled, ≤ 200 steps); the Python panel shows the generated code read-only; Run & Evaluate sends that Python through the same pipeline; Submit stores both the workspace and the program, and the server checks the blocks regenerate exactly the program that ran. Evidence: `BlocklyLab.spec.tsx`, `blocklyToPython` specs (in the 72), and the real drag-and-drop E2E (`web-closure` test 1, Release V2: passed).

## 3. Run & Evaluate / Preview — answered
1. *Which button previews?* In the two student labs there is **no Preview button**: the Digital Twin plays by itself when a run completes, and a Replay control repeats it.
2. *Which runs MuJoCo?* **Run & Evaluate** (one click). 3. *Which gives PASS/FAIL?* The **Evaluation card** that appears after the same click; PASS only for a MuJoCo run that met the assignment criteria — never for a mock engine or a failed job.
4. *Do students understand the difference?* Run & Evaluate vs **Submit to assignment** are separate buttons; the labs state that running never submits. (Not tested with real students.)
5. *Any button that suggests a physical run?* In the Web: no for students. The legacy "Run on Robot / Confirm & Execute on Robot" controls still exist in `Practice.tsx` and `ActivityReader.tsx` but are compiled out unless `VITE_LEGACY_STUDENT_PHYSICAL=true`, and the server answers 403 `STUDENT_PHYSICAL_EXECUTION_DISABLED` anyway (a Playwright check on 4 student pages found no such control). **Residual:** the legacy `/practice` page still has a "Preview"/"Preview Again" animation for classic Blockly curriculum; it is outside the demo flow.
No UI change was made in this session: nothing in the demo flow needed it.

## 4. UI consistency — PARTIAL (reviewed, not redesigned)
Instructor Submission Detail and the UI5 approval dialog use the shared `Card`, `Dialog`, `Button`, `Badge` components; the approval dialog was checked at 1440/1366/768/390 px without horizontal overflow. Student labs, Course Management and the Admin screens were exercised by the Playwright suites (no automated visual-regression test exists). A formal side-by-side visual audit of every screen was not done.

## 5. Course import / export — PASS (software), data on Production NOT VERIFIED
| Capability | Code | Tests (2026-12-10) |
|---|---|---|
| Export a course to `vista-course-package` JSON (modules, sections, activities, quizzes, question versions, rubrics, practical templates; no student data or user ids) | `course-export.service.ts`, `GET admin/courses/:id/export` | `course-export.service.spec` + DB and HTTP integration specs (`course-export.db.spec`, `course-export.http.db.spec`) |
| Preview with validation | `POST admin/courses/import/preview` | `course-import.spec`, `course-package.spec` |
| Import as a new **draft**, atomic, with duplicate detection | `POST admin/courses/import` | `course-import.db.spec`, `course-import.http.db.spec` |
| Excel template (download, convert, same preview/import) | `admin/courses/import/template`, `.../import/xlsx` | `course-template` specs |
Jest on the non-database specs: **3 suites, 47 tests passed** today. The database/HTTP specs ran in the Release-V2 full run (211 suites, 2311 tests, 0 failed) on a disposable PostgreSQL. Not run on Production.
