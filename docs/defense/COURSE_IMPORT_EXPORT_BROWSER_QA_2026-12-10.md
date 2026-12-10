# Course Import / Export — browser QA (2026-12-10)

Written for: the VISTA team and the supervisor. Real Chrome, real API, disposable PostgreSQL 17 (loopback), signed in as the demo System Administrator. Spec: `web/robot-edu/tests/e2e/course-import-export-browser.spec.ts` (4/4 passed). Screenshots: `FEEDBACK_COMPLETION_2026-12-10/browser/c1…c8*.png`.

## What is supported (do not over-claim)
| Format | Export | Import | Round trip |
|---|---|---|---|
| **JSON** `vista-course-package` 1.0 | YES (Export button per course) | YES (preview → confirm → new DRAFT) | **YES, semantic**: modules, sections, activities, objectives, quizzes with questions and answer keys, rubrics, Blockly/Python practical templates |
| **XLSX** Course Template (`vista-course-template-v1`) | **NO** (only the blank template can be downloaded) | YES (converted server-side to the same package, then the same preview/import) | **NO XLSX round trip exists.** XLSX is a friendlier way to *author* a package, import-only |

Never exported or imported: student work, grades, enrolments, accounts, classrooms, offerings, robots, devices, serial numbers, Station Binding, secrets, database ids, media binaries (metadata only). Courses are always created as **drafts**; import never publishes.

## Results
| Check | Result |
|---|---|
| Export "Introduction to Robotics Programming — SO-101 Demo" downloads a `.json`; package format = `vista-course-package`; no password/token/email/serial/device/robot key in the text | PASS |
| Import the exported file: preview shows the contents; title edited; confirm; new course is a **draft** | PASS |
| Export the copy and compare with the source: every array has the same length; modules/lessons, quizzes, rubrics, practical templates equal after removing only title and checksum fields | PASS |
| Re-import the same package: duplicate content reported; **Import is disabled** until the explicit "create another copy" consent | PASS |
| Broken JSON refused with an alert; tampered package (wrong checksum) refused; the course count in the database is unchanged | PASS |
| Download the Course Template; it opens with an Excel-compatible reader (openpyxl: all 13 sheets) | PASS |
| LibreOffice as a second reader | NOT VERIFIED: this machine's headless LibreOffice cannot open even a control workbook written by openpyxl (environment, not the file) |
| Uploading the template exactly as downloaded (all rows are EXAMPLE rows) | Refused with located problems (`Course!A2`, `Modules!A2`) — nothing created |
| Same template with the EXAMPLE markers removed | Preview shows the contents; import creates a **draft** |

## Not covered
Excel itself (not installed), large files near the 1 MB limit, media references, import into a school by a School Admin (only the System Administrator path was driven in the browser; the school path has Vitest + `course-import.http.db.spec.ts`).
