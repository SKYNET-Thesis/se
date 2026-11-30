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
