# VISTA — Team PR Integration Decisions (#343, #344, #345)

Branch `integration/team-pr-343-344-345`, base Release V2 `e3214bd`. Local only: nothing pushed, merged or deployed.

## D-1 #343 grading / progress policy
- Files: `learning-insights.service.ts`, `api.ts`, `utils/format.ts`, `MyLearning.tsx`, `StudentAssignments.tsx`, `ActivityReader.tsx`, `TeacherSubmissionReview.tsx`.
- V2: displayed percentages were exact; `bestScore` / `bestQuizScore` existed in the learner-progress API.
- PR #343: best-of quiz, official released rubric, class-scoped `minimum_score`, **floored** percentages, **removed** `bestScore` / `bestQuizScore` (breaking), edited test expectations.
- Final: adopt the policy (best valid attempt, any-pass = PASSED, latest released rubric only, class-scoped progress). Restore `bestScore` / `bestQuizScore` with their old meaning and add the new fields beside them. `formatPercent` is exact (up to 2 decimals, 66.67% stays 66.67%). PASS/FAIL uses the raw stored score.
- Cosmetic `formatPercent` edits in `ActivityReader.tsx` and `TeacherSubmissionReview.tsx` were dropped (V2 kept).
- `MyLearning.tsx` / `StudentAssignments.tsx`: V2 layout kept, PR's retake-in-progress note and `AssignmentResult` added.
- Tests changed on purpose: six PR assertions that expected floored values (49.5→49 etc.) now expect exact values (`MyLearning.spec`, `StudentAssignments.spec`, `GradebookTable.spec`, `LearnerProgressTable.spec`); AC-07 in `d1-grading-progress.db.spec.ts` asserted `bestScore` absent and now asserts it is kept. Reason: owner policy (no floor, no breaking API). No test was deleted or skipped.
- Proof: `d1-grading-progress.db.spec.ts` (AC-01..AC-14 plus INT-01..06), `progression-journey.db.spec.ts`, `format.spec.ts`.

## D-2 #344 export vs ACC1
- Files: `utils/studentImportExport.ts`, `SchoolImportUsers.tsx`, `ClassroomStudentImport.tsx`, three specs.
- V2 (ACC1): Account List export (`studentResultRows`, `buildResultsXlsx`, `resultsFilename`), Export Account List button, double-submit guard.
- PR #344: onboarding files, unsaved-credential dialog, `mergeRetry`, teacher file. It also wrote a password for existing rows.
- Final: ONE rule, `issuedCredentials(item)`: a password only for status `created` / `created_and_added`; a setup code (single-use, issued by the server in this operation) only when present on a non-failed row; nothing for failed rows. Used by the ACC1 Account List, the student onboarding file, the unsaved-credentials guard and the summary.
  - School Import page, students: Export Account List (ACC1). Teachers: teacher onboarding file (invitation status, never a password). Classroom import: student onboarding file with class name.
  - Server: the import mapper returns `temporaryPassword` only when the row status is `created`.
- Tests changed: the PR's student button label on School Import is now "Export Account List". No assertion about secrets was weakened.
- Proof: `credentialExport.policy.spec.ts` (14), `accountCreation.acc1.spec.tsx`, `SchoolImportUsers.xlsx.spec.tsx`, `education-admin.service.spec.ts` (new test: unchanged row gets no password; existing tests cover cross-school and inactive-actor denial).

## D-3 #345 warnings vs V2 labs
- Files: `queries/assignmentEvaluation.ts`, `AssignmentConfigPanel.tsx`, `StudentAssignmentDetail.tsx`.
- V2: Blockly Lab (`language: 'blockly'`, no challenge), Python Practical, `simulationCriteria`; the student "Grading:" line was unconditional.
- PR #345: helpers ignored labs and `simulationCriteria`.
- Final: new `labLanguage`, `hasSimulationCriteria`, `evaluationMode` (auto / manual / mixed / simulation_validation / instructor_review), `studentGradingText`, `assignmentWarnings`, `rubricWarning`. A lab is never "automatic"; simulation criteria validate the run and the Instructor still grades. Warnings are advice: they never disable Save, grading, release, review or approval, appear once each, and the stored grading method is not changed. V2 `StudentAssignmentDetail` (no Desktop launcher, robot demo note) was kept.
- The missing-rubric note uses its own test id (`rubric-warning`) so the PR's existing "no warning for a Python Lab" test stays valid.
- Proof: `assignmentEvaluation.compat.spec.ts`, `AssignmentConfigPanel.practical.spec.tsx`, `StudentAssignmentDetail.practical.spec.tsx`, plus the PR's own specs.
