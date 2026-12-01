import { renderEmailHtml, renderEmailText, type EmailContent } from "./email-layout";

/**
 * Templates for the e-mails that Supabase Auth itself sends (invitation, password recovery). They are NOT sent by this API: the owner pastes the generated
 * HTML into Supabase Dashboard -> Authentication -> Email Templates. Go-template placeholders ({{ .ConfirmationURL }}, {{ .Email }}, {{ .Data.* }}) are
 * substituted by Supabase; the invitation data is set by SupabaseAdminService.invite (full_name, role_display).
 */
const URL_PLACEHOLDER = "{{ .ConfirmationURL }}";

export const supabaseInvitationContent: EmailContent = {
  preheader: "You have been invited to VISTA. Accept the invitation and choose your password.",
  title: "You are invited to VISTA",
  paragraphs: ["Hello {{ .Data.full_name }},", "You have been invited to join VISTA as {{ .Data.role_display }}. Accept the invitation to choose your password and sign in."],
  rows: [{ label: "E-mail", value: "{{ .Email }}" }, { label: "Role", value: "{{ .Data.role_display }}" }],
  notice: { title: "This invitation is personal.", text: "The link can be used once and expires. Do not forward this message." },
  cta: { label: "Accept invitation", url: URL_PLACEHOLDER },
  linkHint: "If the button does not work, copy this link into your browser:",
  footer: ["If you did not expect this invitation, you can ignore this message."],
};

export const supabaseRecoveryContent: EmailContent = {
  preheader: "Reset your VISTA password. If you did not ask for this, ignore this message.",
  title: "Reset your VISTA password",
  paragraphs: ["We received a request to reset the password for {{ .Email }}.", "Choose a new password with the button below."],
  notice: { title: "The link can be used once and expires.", text: "If you did not ask to reset your password, ignore this message; your password will not change." },
  cta: { label: "Reset password", url: URL_PLACEHOLDER },
  linkHint: "If the button does not work, copy this link into your browser:",
  footer: ["Never share this link with anyone."],
};

export const supabaseInvitationEmail = () => ({ subject: "You are invited to VISTA", html: renderEmailHtml(supabaseInvitationContent), text: renderEmailText(supabaseInvitationContent) });
export const supabaseRecoveryEmail = () => ({ subject: "Reset your VISTA password", html: renderEmailHtml(supabaseRecoveryContent), text: renderEmailText(supabaseRecoveryContent) });
