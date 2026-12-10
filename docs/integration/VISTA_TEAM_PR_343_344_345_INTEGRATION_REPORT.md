# VISTA — Team PR #343 + #344 + #345 Integration Report

Verdicts (per PR): **#343 INTEGRATED LOCALLY · #344 INTEGRATED LOCALLY · #345 INTEGRATED LOCALLY**. Not pushed, not merged, not production ready, CI not run.

1. **Integration branch:** `integration/team-pr-343-344-345` (worktree `se-int-team-prs`), base Release V2 `e3214bd`.
2. **Commit SHA:** see `git log` of the branch (HEAD is the last of 9 local commits; the report file itself is committed after them).
3. **Source PR SHAs (unchanged, re-verified with `git ls-remote`):** #343 `62dab256c5e0`, #344 `1ad5bd723133`, #345 `7e70763b50ed`. `origin/main` `d1e61851`, `origin/develop` `408e5ca4`.
4. **Changed files:** 51 vs V2 (`git diff --stat e3214bd..HEAD`): learning-insights service, education-admin service, web grading/progress pages, school import pages and utils, assignment evaluation helpers and tests.
5. **Conflict resolutions:** see `VISTA_TEAM_PR_INTEGRATION_DECISIONS.md` (D-1, D-2, D-3).
6. **#343 policy adopted:** best valid attempt; PASSED if any valid attempt passed; class-scoped; abandoned/in-progress never count; attempt limit and pass threshold unchanged; only the latest released rubric is official; drafts never overwrite; exact percentages; PASS/FAIL on the raw score.
7. **Learner-progress API:** compatible. `bestScore` and `bestQuizScore` keep their old meaning; new fields were added beside them.
8. **#344 ACC1 preserved:** `accountCreation.acc1.spec.tsx` and all ACC1 functions pass; one shared rule, `issuedCredentials`.
9. **Student onboarding:** Account List (School Import), onboarding file (Classroom import), unsaved-credentials guard, `mergeRetry`.
10. **Teacher onboarding:** file with delivery status and next step; never a password, token, setup code or link.
11. **Credential export security:** password only for rows the server just created; nothing for existing, duplicate, failed or skipped rows; nothing invented or reconstructed; no token/secret in any XLSX; server drops `temporaryPassword` unless `created`.
12. **#345 warnings:** non-blocking, shown once, no grading semantic change.
13. **Blockly / Python:** Blockly Lab, Python Practical and `simulationCriteria` recognised; a simulation PASS is never an official grade; labs are never shown as fully automatic.
14. **UI5:** layout untouched (Assignment details block, grading panel, Physical Approval, Execution Status, Student Results not moved); covered by unit tests and the passing Playwright specs below. No visual screenshot review was done.
15. **Backend results:** `tsc` clean; Jest 1901 passed (61 DB suites skipped without DB); DB specs on a disposable PG17 with the V2 schema: 56 suites, 440 passed (includes `d1-grading-progress` 21 tests, `progression-journey`).
16. **Web results:** `tsc` clean; Vitest full run earlier 6 failures (all floored-value assertions, updated per policy), then the 3 affected files pass; ESLint 0 errors (635 existing warnings); production build OK. A final full Vitest re-run after the last edit was not repeated; only the affected files were re-run.
17. **Browser QA (Playwright, disposable stack):** `qb-import` and `rubric-levels-flow` pass; 5 more specs of `lms-assignment-grading` / `lms-academic` pass. 7 specs fail: `python-lab` ×5, `qa1-student-result`, `lms-p1-p2-regression`. On the V2 baseline `e3214bd` the three I re-ran fail the same way (Learning Media storage not configured, no Edge simulation, no robot fixture), so they are environmental, not regressions; the two other python-lab specs were not re-run on V2. ACC1 real-auth, `student-bulk-import-ui` and `staff-direct-accounts-ui` need a real GoTrue and were NOT run. Blockly/Python submission and Teacher Onboarding were therefore not verified in a browser.
18. **Migration impact:** none. No SQL or Prisma changes.
19. **Remaining issues:** list above in 17; `AC-14 limitation` of the PR remains; CI not run; the six updated assertions need Owner confirmation.
20. **Recommended order:** integrate this branch as one PR after V2; then close #343/#344/#345 as superseded (Owner's call).
21. **V2 compatibility:** branch is V2 plus 9 commits; V2 ACC1, Blockly Lab, Python Lab behaviour retained.
22. **Final Feedback compatibility:** `git merge-tree` of this branch with `e145545` is clean; the only shared file is `web/robot-edu/src/lib/api.ts` (separate regions).
23. **GitHub CI:** NOT RUN. Nothing was pushed.
24. **Production readiness:** NOT claimed.
25. **Owner decisions needed:** (a) confirm exact percentages and the six updated assertions; (b) confirm one export per page for students (ACC1 Account List) rather than two files; (c) run ACC1 real-auth and Blockly/Python browser specs on a stack with GoTrue, S3 and Edge; (d) choose how to land the branch.
