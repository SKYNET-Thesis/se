/**
 * Writes the three VISTA e-mails as files: `credentials.html|txt` (sample data, preview only), and the Supabase Auth templates
 * `supabase-invitation.html` / `supabase-recovery.html` (with Go placeholders, to paste into Supabase Dashboard -> Authentication -> Email Templates).
 * usage: node dist/scripts/render-email-templates.js <outDir> [--preview]   (--preview also writes sample-filled copies of the Supabase ones)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { credentialEmail } from "../modules/education-admin/credential-email";
import { supabaseInvitationEmail, supabaseRecoveryEmail } from "../modules/education-admin/supabase-auth-emails";

const out = process.argv[2];
if (!out) { console.error("usage: render-email-templates <outDir> [--preview]"); process.exit(2); }
mkdirSync(out, { recursive: true });
const write = (name: string, body: string) => writeFileSync(join(out, name), body);
const sample = credentialEmail({ fullName: "Nguyen Minh Anh", roleLabel: "School Administrator", schoolName: "VISTA Acceptance School", email: "minhanh@school.edu.vn", temporaryPassword: "Xk7-Qm2pRv9-Lt4", expiresAt: new Date("2026-12-04T09:30:00Z"), loginUrl: "https://skynex.best/login" });
write("credentials.html", sample.html); write("credentials.txt", sample.text);
const invite = supabaseInvitationEmail(), recovery = supabaseRecoveryEmail();
write("supabase-invitation.html", invite.html); write("supabase-recovery.html", recovery.html);
if (process.argv.includes("--preview")) {
  const fill = (s: string) => s.replaceAll("{{ .ConfirmationURL }}", "https://skynex.best/auth/confirm?token=EXAMPLE").replaceAll("{{ .Email }}", "le.quang@school.edu.vn").replaceAll("{{ .Data.full_name }}", "Le Quang Duc").replaceAll("{{ .Data.role_display }}", "Instructor");
  write("preview-invitation.html", fill(invite.html)); write("preview-recovery.html", fill(recovery.html));
}
