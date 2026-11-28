# VISTA invitation email template

Dashboard handoff only. This file does not change the live Supabase project.

Paste the subject and HTML into **Supabase Dashboard → Authentication → Email Templates → Invite User**. Keep `{{ .ConfirmationURL }}` as the action URL so the current Supabase invitation-token and redirect flow remains intact.

## Subject

`You're invited to VISTA as {{ if .Data.role_display }}{{ .Data.role_display }}{{ else }}a VISTA member{{ end }}`

## HTML body

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>VISTA invitation</title>
  </head>
  <body style="margin:0;background:#f4f5f7;color:#17202a;font-family:Arial,Helvetica,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f5f7;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e7ec;border-radius:12px">
          <tr><td style="padding:32px 32px 12px">
            <p style="margin:0;color:#3157a4;font-size:13px;font-weight:bold;letter-spacing:1.5px">VISTA</p>
            <h1 style="margin:20px 0 12px;font-size:25px;line-height:1.3">You're invited to VISTA</h1>
            <p style="margin:0 0 16px;font-size:16px;line-height:1.6">Hello {{ if .Data.full_name }}{{ .Data.full_name }}{{ else }}there{{ end }},</p>
            <p style="margin:0 0 8px;font-size:16px;line-height:1.6">Your assigned role: <strong>{{ if .Data.role_display }}{{ .Data.role_display }}{{ else }}VISTA member{{ end }}</strong></p>
            <p style="margin:0 0 24px;color:#475467;font-size:15px;line-height:1.6">Accept this invitation to finish setting up your VISTA account. Follow the secure link below, then set your password on the VISTA sign-in page.</p>
            <p style="margin:0 0 24px"><a href="{{ .ConfirmationURL }}" style="display:inline-block;border-radius:7px;background:#3157a4;color:#ffffff;text-decoration:none;padding:13px 20px;font-size:15px;font-weight:bold">Accept invitation</a></p>
            <p style="margin:0 0 12px;color:#667085;font-size:13px;line-height:1.6">If the button does not work, copy this link into your browser:</p>
            <p style="margin:0 0 24px;overflow-wrap:anywhere;font-size:12px;line-height:1.6"><a href="{{ .ConfirmationURL }}" style="color:#3157a4">{{ .ConfirmationURL }}</a></p>
            <p style="margin:0;color:#667085;font-size:13px;line-height:1.6">If you were not expecting this invitation, you can ignore this email.</p>
          </td></tr>
          <tr><td style="padding:16px 32px 24px;border-top:1px solid #e4e7ec;color:#667085;font-size:12px">VISTA · Robotics &amp; AI Education Platform</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>
```

## Metadata contract

Server provisioning sends display-only `role_display` metadata:

| Persisted server role | Email label |
| --- | --- |
| `school_admin` | School Administrator |
| `instructor` | Instructor |

Student identities continue through setup-code/credential provisioning and are not invited by email. Missing metadata renders “VISTA member,” preserving compatibility with existing pending invitations. This field is presentation only; all authorization remains based on server-side roles and persisted memberships.
