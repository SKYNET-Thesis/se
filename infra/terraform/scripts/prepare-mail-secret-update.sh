#!/bin/bash
# Adds the staff-account e-mail settings to the EXISTING Production API secret (vista/demo/education-api/env).
# Only key names are printed, never values. Existing keys are never overwritten.
#
#   MAIL_FROM='VISTA <no-reply@your-verified-domain>' RESEND_API_KEY=re_... ./prepare-mail-secret-update.sh             dry run
#   MAIL_FROM=... RESEND_API_KEY=... ./prepare-mail-secret-update.sh --execute                                           writes a NEW secret version (needs the owner)
# Then deploy-api re-reads the secret. Rollback:
#   aws secretsmanager update-secret-version-stage --secret-id vista/demo/education-api/env --version-stage AWSCURRENT \
#     --move-to-version-id <the AWSPREVIOUS version id> --remove-from-version-id <the new version id>
set -euo pipefail
SECRET_ID="vista/demo/education-api/env"; REGION="${AWS_REGION:-ap-southeast-1}"
MAIL_FROM="${MAIL_FROM:?set MAIL_FROM, e.g. 'VISTA <no-reply@domain>' (the domain must be verified in Resend)}"
RESEND_API_KEY="${RESEND_API_KEY:?set RESEND_API_KEY (the Resend API key, re_...)}"
INVITE_URL="${SUPABASE_INVITE_REDIRECT_URL:-https://skynex.best/accept-invitation}"
EXECUTE="${1:-}"
CURRENT="$(aws secretsmanager get-secret-value --region "$REGION" --secret-id "$SECRET_ID" --query SecretString --output text)"
CURRENT="$CURRENT" MAIL_FROM="$MAIL_FROM" RESEND_API_KEY="$RESEND_API_KEY" INVITE_URL="$INVITE_URL" EXECUTE="$EXECUTE" REGION="$REGION" SECRET_ID="$SECRET_ID" python3 - <<'PY'
import json, os, subprocess
cur = json.loads(os.environ["CURRENT"])
wanted = {
  "MAIL_FROM": os.environ["MAIL_FROM"],
  "MAIL_SMTP_HOST": "smtp.resend.com",
  "MAIL_SMTP_PORT": "465",            # implicit TLS; 587 also works (STARTTLS is required by the code)
  "MAIL_SMTP_USER": "resend",
  "MAIL_SMTP_PASSWORD": os.environ["RESEND_API_KEY"],
  "STAFF_TEMP_PASSWORD_ENABLED": "true",
  "SUPABASE_INVITE_REDIRECT_URL": os.environ["INVITE_URL"],
}
added = [k for k in wanted if k not in cur]; kept = [k for k in wanted if k in cur]
print("would add :", ", ".join(added) or "-"); print("kept as is:", ", ".join(kept) or "-")
if os.environ["EXECUTE"] != "--execute": print("dry run: nothing written"); raise SystemExit(0)
if not added: print("nothing to add"); raise SystemExit(0)
merged = {**cur, **{k: wanted[k] for k in added}}
import tempfile
os.umask(0o077)
with tempfile.NamedTemporaryFile("w", suffix=".json") as handle:  # private file: the value never appears in `ps`
    json.dump(merged, handle); handle.flush()
    subprocess.run(["aws","secretsmanager","put-secret-value","--region",os.environ["REGION"],"--secret-id",os.environ["SECRET_ID"],"--secret-string","file://"+handle.name,"--query","VersionId","--output","text"], check=True, stdout=subprocess.DEVNULL)
print("new secret version written (previous stays AWSPREVIOUS)")
PY
