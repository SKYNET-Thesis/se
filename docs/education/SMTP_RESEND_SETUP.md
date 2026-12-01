# Education API e-mail (Resend SMTP) — owner setup, step by step

Used for: the e-mail of login details when a School Admin / Instructor is created or re-issued. Without it the UI says "e-mail not configured" and the administrator hands over the one-time password; nothing else breaks. Supabase invitation e-mail is a **separate** setting (Step 6).

## Exact variables read by `MailService` (`mail.service.ts`)
| Name | Value | Notes |
|---|---|---|
| `MAIL_FROM` | `VISTA <no-reply@your-verified-domain>` | the domain must be verified in Resend |
| `MAIL_SMTP_HOST` | `smtp.resend.com` | |
| `MAIL_SMTP_PORT` | `465` | 465 = implicit TLS (`secure`). `587` also works: the code sets `requireTLS: true`, so STARTTLS is mandatory and a plaintext fallback is refused. Resend also offers 25/2465/2587; use 465 or 587 |
| `MAIL_SMTP_USER` | `resend` | literal |
| `MAIL_SMTP_PASSWORD` | the Resend API key (`re_…`) | secret |
| `STAFF_TEMP_PASSWORD_ENABLED` | `true` | turns on direct staff creation (currently **absent** in the Production secret) |
| `SUPABASE_INVITE_REDIRECT_URL` | `https://skynex.best/accept-invitation` | currently **absent** |

Alternative single variable `MAIL_SMTP_URL=smtps://resend:<API_KEY>@smtp.resend.com:465` (URL-encode special characters); do not set both forms. "Configured" means `MAIL_FROM` and (`MAIL_SMTP_URL` or `MAIL_SMTP_HOST`) exist. Certificate verification is on (nodemailer default), timeouts 10 s/10 s/15 s.

## Steps
1. **Resend**: Domains → Add Domain (use the domain you will send from) → add the DNS records Resend shows (SPF `TXT`, DKIM `CNAME`/`TXT`, optional DMARC) at your DNS host → wait until the domain shows *Verified*.
2. **Resend**: API Keys → Create API Key, permission *Sending access*, restricted to that domain. Copy the `re_…` key once. Keep it only in your shell/password manager; do not paste it into chat, Git or a PR.
3. **Preview (changes nothing)** on a machine with AWS CLI and credentials for account `157098813811`:
   ```
   MAIL_FROM='VISTA <no-reply@your-verified-domain>' RESEND_API_KEY='re_...' \
     infra/terraform/scripts/prepare-mail-secret-update.sh
   ```
   It prints only key names ("would add: …", "kept as is: …") and writes nothing. Existing keys are never overwritten.
4. **Write** (your approval): run the same command with `--execute`. It creates a NEW version of `vista/demo/education-api/env` (the previous one stays `AWSPREVIOUS`). Console alternative: Secrets Manager → `vista/demo/education-api/env` → *Retrieve secret value* → *Edit* → *Plaintext*, add the keys above, Save.
   Rollback: `aws secretsmanager update-secret-version-stage --secret-id vista/demo/education-api/env --version-stage AWSCURRENT --move-to-version-id <AWSPREVIOUS id> --remove-from-version-id <new id>`.
5. **Deploy**: the API reads the secret when `vista-deploy-api` runs, so approve the normal `deploy-api` run (a running API does not pick up the change on its own).
6. **Supabase invitations (separate)**: Supabase Dashboard → Authentication → *SMTP Settings* → enable custom SMTP with host `smtp.resend.com`, port `465`, user `resend`, password = the API key, sender = the same verified address. Authentication → *URL Configuration*: Site URL `https://skynex.best`, add `https://skynex.best/accept-invitation` to Redirect URLs.
7. **Verify**: `GET https://skynex.best/api/v1/auth/staff/capabilities` (as an admin) → `"mailConfigured": true`. Create a test Instructor with "E-mail the login details" ticked: status line "e-mailed to …", mail arrives, first login forces a password change. Wrong key → the UI shows "could not be delivered… hand over yourself" and the one-time password is still shown.

## TLS checks you can run from any machine
`openssl s_client -connect smtp.resend.com:465 -servername smtp.resend.com </dev/null 2>/dev/null | grep -E "Verify return code|subject="` → `Verify return code: 0 (ok)`; for 587: `openssl s_client -starttls smtp -connect smtp.resend.com:587 -servername smtp.resend.com </dev/null`.

## Branded e-mail templates

All three VISTA e-mails share one layout (`services/education-api/src/modules/education-admin/email-layout.ts`).

| E-mail | Sent by | Template |
|---|---|---|
| Staff direct account (temporary password) | this API over SMTP | `credential-email.ts` (deployed with the API; the logo is served by the web app at `/email/vista-logo.png`, so deploy the web app too) |
| Staff invitation | Supabase Auth | `docs/education/email-templates/supabase-invitation.html` |
| Forgot password | Supabase Auth | `docs/education/email-templates/supabase-recovery.html` |

Supabase templates are owner-applied (the API cannot change them): Supabase Dashboard → Authentication → Email Templates → *Invite user* / *Reset password* → paste the HTML (subjects: `You are invited to VISTA` / `Reset your VISTA password`). The dashboard sends HTML only, so there is no plain-text part for these two. Regenerate the files after a layout change with
`npx tsc --outDir /tmp/e --module commonjs --target es2021 --esModuleInterop --skipLibCheck --rootDir src src/scripts/render-email-templates.ts && node /tmp/e/scripts/render-email-templates.js <outDir> --preview` (run in `services/education-api`).
