import { credentialEmail } from "./credential-email";

const input = { fullName: "Ada <b>Teacher</b>", roleLabel: "Instructor", schoolName: "Alpha & Co", email: "ada@school.test", temporaryPassword: "Tmp-Pass_123", expiresAt: new Date("2026-12-03T10:00:00Z"), loginUrl: "https://skynex.best/login" };

describe("credentialEmail", () => {
  it("contains the login URL, e-mail, the temporary password, the expiry and the first-login instruction", () => {
    const m = credentialEmail(input);
    for (const part of ["https://skynex.best/login", "ada@school.test", "Tmp-Pass_123", "Thu, 03 Dec 2026 10:00:00 GMT", "choose a new password"]) { expect(m.text).toContain(part); expect(m.html).toContain(part); }
    expect(m.subject).toBe("Your VISTA Instructor account");
  });
  it("escapes user-controlled text in the HTML body", () => {
    const m = credentialEmail(input);
    expect(m.html).not.toContain("<b>Teacher</b>"); expect(m.html).toContain("Ada &lt;b&gt;Teacher&lt;/b&gt;"); expect(m.html).toContain("Alpha &amp; Co");
  });
});

describe("credentialEmail branding and structure", () => {
  const m = credentialEmail(input);
  it("has the Sign in CTA, the VISTA logo with alt text, a hidden preheader and the change-password notice", () => {
    expect(m.html).toContain('href="https://skynex.best/login"');
    expect(m.html).toContain(">Sign in to VISTA</a>");
    expect(m.html).toContain('src="https://skynex.best/email/vista-logo.png"');
    expect(m.html).toContain('alt="VISTA"');
    expect(m.html).toContain("display:none");
    expect(m.html).toContain("Change your password right away.");
    expect(m.html).toContain("Valid until");
  });
  it("is responsive and loads nothing but the logo (no scripts, no other remote resources)", () => {
    expect(m.html).toContain("@media only screen and (max-width:480px)");
    expect(m.html).toContain('name="viewport"');
    expect(m.html).not.toMatch(/<script|<link |url\(|@import/i);
    expect([...m.html.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((x) => x[1])).toEqual(["https://skynex.best/email/vista-logo.png"]);
  });
  it("has a plain-text fallback that carries the same essentials and no markup", () => {
    expect(m.text).not.toMatch(/<(table|td|tr|p|div|a|img|style|html)[\s>]/i);
    for (const part of ["Sign in to VISTA: https://skynex.best/login", "E-mail: ada@school.test", "Temporary password: Tmp-Pass_123", "Valid until: Thu, 03 Dec 2026 10:00:00 GMT"]) expect(m.text).toContain(part);
  });
});
