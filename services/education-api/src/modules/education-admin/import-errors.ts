export type ImportErrorCode = "VALIDATION_ERROR" | "DUPLICATE_USER" | "ACCOUNT_INVITE_FAILED" | "ACCOUNT_INVITE_INVALID_EMAIL" | "ACCOUNT_INVITE_RATE_LIMITED" | "ACCOUNT_PROVISIONING_FAILED" | "DATABASE_WRITE_FAILED" | "NOT_AUTHORIZED" | "UNKNOWN_IMPORT_ERROR";

export class ImportProvisioningError extends Error {
  constructor(readonly code: ImportErrorCode, readonly internalDetail?: string) { super(code); }
}

const messages: Record<ImportErrorCode, string> = {
  VALIDATION_ERROR: "This row contains invalid information.",
  DUPLICATE_USER: "A user with this school identifier already exists.",
  ACCOUNT_INVITE_FAILED: "Account invitation could not be sent. Please try again.",
  ACCOUNT_INVITE_INVALID_EMAIL: "The e-mail address is not valid or cannot receive the invitation. Check it and try again.",
  ACCOUNT_INVITE_RATE_LIMITED: "Too many invitations were sent in a short time. Wait a few minutes, then try again.",
  ACCOUNT_PROVISIONING_FAILED: "We couldn't create this account. Please try again.",
  DATABASE_WRITE_FAILED: "We couldn't save this user. Please try again.",
  NOT_AUTHORIZED: "You are not authorized to import users for this school.",
  UNKNOWN_IMPORT_ERROR: "We couldn't import this user. Please try again.",
};

export function classifyImportError(error: unknown): { code: ImportErrorCode; message: string } {
  const code = error instanceof ImportProvisioningError ? error.code : "DATABASE_WRITE_FAILED";
  return { code, message: messages[code] };
}

/** Maps the identity provider's invite failure to a specific, actionable code (rate limit vs. an address it refuses) without exposing provider text. */
export function inviteFailureCode(status: number, body: string): ImportErrorCode {
  const text = body.toLowerCase();
  if (status === 429 || /rate.?limit|over_email_send_rate_limit|too many/.test(text)) return "ACCOUNT_INVITE_RATE_LIMITED";
  if (status === 400 || status === 422) { if (/email|address|invalid|format|validate/.test(text)) return "ACCOUNT_INVITE_INVALID_EMAIL"; }
  return "ACCOUNT_INVITE_FAILED";
}
