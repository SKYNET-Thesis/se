import { supabaseInvitationEmail, supabaseRecoveryEmail } from "./supabase-auth-emails";

describe("Supabase Auth e-mail templates", () => {
  it.each([["invitation", supabaseInvitationEmail(), "Accept invitation"], ["recovery", supabaseRecoveryEmail(), "Reset password"]])("%s keeps the Supabase placeholders intact and shares the VISTA layout", (_n, m, cta) => {
    expect(m.html).toContain('href="{{ .ConfirmationURL }}"');
    expect(m.html).toContain(`>${cta}</a>`);
    expect(m.html).toContain('alt="VISTA"');
    expect(m.html).toContain("@media only screen and (max-width:480px)");
    expect(m.html).not.toMatch(/&#|&amp;\{|%7B/);
    expect(m.html).not.toMatch(/<script/i);
    expect(m.text).toContain("{{ .ConfirmationURL }}");
  });
  it("invitation uses the invite metadata set by the API; recovery needs only the e-mail address", () => {
    expect(supabaseInvitationEmail().html).toContain("{{ .Data.full_name }}");
    expect(supabaseInvitationEmail().html).toContain("{{ .Data.role_display }}");
    expect(supabaseInvitationEmail().html).toContain("{{ if .Data.role_display }}{{ .Data.role_display }}{{ else }}VISTA member{{ end }}");
    expect(supabaseInvitationEmail().html).not.toContain("@@ROLE_DESCRIPTION@@");
    expect(supabaseInvitationEmail().text).not.toContain("@@ROLE_DESCRIPTION@@");
  });
  it("invitation describes the role with Go conditionals whose quotes are not HTML-escaped", () => {
    const { html } = supabaseInvitationEmail();
    expect(html).toContain('{{ if eq .Data.role_display "Instructor" }}Create courses, run your classes and review student work.');
    expect(html).toContain('{{ else if eq .Data.role_display "School Administrator" }}Manage your institution');
    expect(html).not.toContain("&quot;Instructor&quot;");
  });
  it("recovery needs no data", () => {
    expect(supabaseRecoveryEmail().html).not.toContain(".Data.");
    expect(supabaseRecoveryEmail().html).toContain("{{ .Email }}");
  });
});
