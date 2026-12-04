# Audit — warranty / maintenance / technical support and student learning support (2026-12-03)

Method: read-only search of the Education repo (API, web, migrations, baseline schema) and of the Desktop repo before implementing anything.

| Area | Finding before this work | Classification | Evidence |
|---|---|---|---|
| Device warranty / maintenance **policy** | none in repo | **NOT_IMPLEMENTED** | no document or text; only a robot availability status `maintenance` |
| Device warranty **record / status** in the product | none (`robots.status='maintenance'` is availability, not warranty) | **NOT_IMPLEMENTED** | `AdminRobots.tsx`, `robot-resource.dto.ts` |
| Technical-support request for a device | none; Desktop has local logs/diagnostics only | **NOT_IMPLEMENTED** | no table/route/screen |
| Student → instructor question | none (`learning_feedback` is instructor→student comments on a submission/attempt) | **NOT_IMPLEMENTED** | `learning_feedback` in baseline schema; `assessment.controller.ts` feedback routes |
| In-app notification store | none; the bell is derived on the client | **PARTIAL (reused as is)** | `notificationModel.ts`: "The platform has no notification store" |
| Instructor reading student work / feedback | works | **COMPLETE — not rewritten** | existing feedback + submission review |
| School Admin device management (enroll/suspend/revoke) | works (scope R-V) | **COMPLETE — reused** | `/school/devices` |

Decision: implement the two missing workflows as **one new, separate migration scope `W`** (not appended to R-V): `device_support_requests` + `device_support_events` + `device_warranty_records`, and `learning_help_questions` + `learning_help_messages`. (`learning_questions` already exists as the question bank, hence the `learning_help_*` names.) No CRM, no helpdesk, no forum, no real-time chat, no uploads, no change to the Member module, no new permission, no new Production configuration.

Reuse: `education.devices.manage` (School Admin), System Administrator (`org.manage`) as support operator, `LearningScopeService` for classroom authorisation (membership status + validity window + organisation match), the existing UI components and API client.

Result: see `VISTA_Final_Acceptance_Matrix.md` and the test counts there.
