import { classifyImportError, ImportProvisioningError, inviteFailureCode } from "./import-errors";

describe("safe school import errors", () => {
  it("returns a safe invite failure without leaking Supabase details", () => {
    const result = classifyImportError(new ImportProvisioningError("ACCOUNT_INVITE_FAILED", "smtp failure from Supabase"));
    expect(result).toEqual({ code: "ACCOUNT_INVITE_FAILED", message: "Account invitation could not be sent. Please try again." });
    expect(JSON.stringify(result)).not.toMatch(/Supabase|smtp/i);
  });

  it.each(["Invalid `prisma.$queryRaw()` invocation", "ERROR 23514 users_signup_method_check", "SELECT * FROM public.users"])("hides raw database failure: %s", raw => {
    const result = classifyImportError(new Error(raw));
    expect(result).toEqual({ code: "DATABASE_WRITE_FAILED", message: "We couldn't save this user. Please try again." });
    expect(JSON.stringify(result)).not.toContain(raw);
  });
});


describe("D02: invitation failures are told apart", () => {
  it("rate limiting is its own, retry-later message", () => {
    expect(inviteFailureCode(429, "")).toBe("ACCOUNT_INVITE_RATE_LIMITED");
    expect(inviteFailureCode(422, '{"error_code":"over_email_send_rate_limit"}')).toBe("ACCOUNT_INVITE_RATE_LIMITED");
    expect(classifyImportError(new ImportProvisioningError("ACCOUNT_INVITE_RATE_LIMITED")).message).toMatch(/Wait a few minutes/);
  });
  it("an address the provider refuses is reported as an e-mail problem", () => {
    expect(inviteFailureCode(400, '{"msg":"Unable to validate email address: invalid format"}')).toBe("ACCOUNT_INVITE_INVALID_EMAIL");
    expect(classifyImportError(new ImportProvisioningError("ACCOUNT_INVITE_INVALID_EMAIL")).message).toMatch(/e-mail address/);
  });
  it("anything else stays the generic failure", () => {
    expect(inviteFailureCode(500, "boom")).toBe("ACCOUNT_INVITE_FAILED");
    expect(inviteFailureCode(400, "something else entirely")).toBe("ACCOUNT_INVITE_FAILED");
  });
});
