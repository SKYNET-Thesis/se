# Education API e-mail (Resend SMTP) — owner setup

Used for: staff login-detail e-mail (Create School Admin / Instructor). Without it the UI says "e-mail not configured" and the administrator hands the one-time password over; nothing else breaks. Supabase invitation e-mail is configured separately (Supabase Dashboard → Auth → SMTP) with the same provider.

## Variables read by `MailService` (exact names)
| Name | Value |
|---|---|
| `MAIL_FROM` | `VISTA <no-reply@<verified-domain>>` — the domain must be verified in Resend (SPF/DKIM) |
| `MAIL_SMTP_HOST` | `smtp.resend.com` |
| `MAIL_SMTP_PORT` | `465` (implicit TLS; `secure` is enabled automatically for 465). 587 would need STARTTLS and is not enabled by this code — use 465 |
| `MAIL_SMTP_USER` | `resend` (literal) |
| `MAIL_SMTP_PASSWORD` | the Resend API key (`re_…`) |

Alternative single variable: `MAIL_SMTP_URL=smtps://resend:<API_KEY>@smtp.resend.com:465` (URL-encode special characters). Use either the URL or the HOST/USER/PASSWORD set, not both. Mail is "configured" only when `MAIL_FROM` and (`MAIL_SMTP_URL` or `MAIL_SMTP_HOST`) are present.

## AWS Secrets Manager
The API reads its environment from the existing API secret (the same one that holds `SUPABASE_*`, `STAFF_TEMP_PASSWORD_ENABLED`). Add the five keys above to that secret's JSON (console: Secrets Manager → secret → Retrieve/Edit → Plaintext JSON; do not create a second secret unless the task definition/user-data is changed to read it). Then redeploy/restart the API through the approved deploy workflow so it re-reads the secret. Never paste the API key into chat, Git or the PR.

## Verify (after the owner's deploy)
1. `GET /api/v1/auth/staff/capabilities` → `mailConfigured: true`.
2. Create a test Instructor with "E-mail the login details" ticked → status line "e-mailed to …"; the mailbox receives the message; first login forces a password change.
3. Failure case: wrong key → status "could not be delivered… hand over yourself"; the one-time password is still shown.
