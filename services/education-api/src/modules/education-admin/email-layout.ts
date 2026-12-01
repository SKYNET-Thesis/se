/**
 * Shared, pure (no I/O) VISTA e-mail layout. Used by the API-sent credential e-mail and, through the render script, by the Supabase Auth
 * invitation / recovery templates, so all three look the same. Table layout and inline CSS only (e-mail clients ignore most modern CSS).
 */
export const EMAIL_BRAND = {
  navy: "#1f3a5f", accent: "#0D7369", accentSoft: "#E2F1EE", accentInk: "#074E47", page: "#F7F6F3", ink: "#18243a", muted: "#5b677d", line: "#dce4f1",
  warnBg: "#FFF4E5", warnLine: "#F0B35A", warnInk: "#7A4A00",
  logoUrl: "https://skynex.best/email/vista-logo.png", siteUrl: "https://skynex.best",
  font: "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif", mono: "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace",
} as const;

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface EmailRow { label: string; value: string; mono?: boolean }
export interface EmailContent {
  /** Hidden inbox preview text. */
  preheader: string;
  title: string;
  /** Plain-text paragraphs; escaped here. */
  paragraphs: string[];
  rows?: EmailRow[];
  /** Highlighted notice (e.g. "change your password at first sign-in"). */
  notice?: { title: string; text: string };
  cta: { label: string; url: string };
  /** Shown below the button together with the raw link. */
  linkHint: string;
  footer: string[];
}

/** Values are escaped. Placeholders such as `{{ .ConfirmationURL }}` contain no escaped characters and pass through unchanged. */
export function renderEmailHtml(c: EmailContent): string {
  const B = EMAIL_BRAND, e = escapeHtml;
  const p = (t: string) => `<p style="margin:0 0 14px;font:400 16px/1.55 ${B.font};color:${B.ink}">${e(t)}</p>`;
  const rows = (c.rows ?? []).map((r) => `<tr><td class="stack" style="padding:10px 16px;font:600 13px/1.4 ${B.font};color:${B.muted};text-transform:uppercase;letter-spacing:.04em;width:38%;vertical-align:top">${e(r.label)}</td>
<td class="stack" style="padding:10px 16px;font:${r.mono ? `600 17px/1.4 ${B.mono}` : `500 16px/1.4 ${B.font}`};color:${B.accentInk};word-break:break-all">${e(r.value)}</td></tr>`).join("");
  const table = rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${B.accentSoft};border-radius:10px;margin:6px 0 18px">${rows}</table>` : "";
  const notice = c.notice ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${B.warnBg};border-left:4px solid ${B.warnLine};border-radius:6px;margin:0 0 22px"><tr><td style="padding:12px 16px;font:400 15px/1.5 ${B.font};color:${B.warnInk}"><strong>${e(c.notice.title)}</strong><br>${e(c.notice.text)}</td></tr></table>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${e(c.title)}</title>
<style>@media only screen and (max-width:480px){.wrap{width:100%!important}.pad{padding:24px 18px!important}.stack{display:block!important;width:100%!important;box-sizing:border-box}.btn a{display:block!important;padding:16px 12px!important}h1{font-size:22px!important}}</style></head>
<body style="margin:0;padding:0;background:${B.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${e(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${B.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#ffffff;border:1px solid ${B.line};border-radius:14px;overflow:hidden">
<tr><td bgcolor="${B.navy}" style="background:${B.navy};padding:18px 28px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><img src="${B.logoUrl}" width="36" height="36" alt="VISTA" style="display:block;border:0;border-radius:8px;background:${B.navy};color:#ffffff;font:700 10px/36px ${B.font};text-align:center;overflow:hidden"></td>
<td style="vertical-align:middle;padding-left:12px;font:700 22px/1 ${B.font};letter-spacing:.12em;color:#ffffff">VISTA</td></tr></table></td></tr>
<tr><td class="pad" style="padding:32px 28px 8px">
<h1 style="margin:0 0 18px;font:700 26px/1.25 ${B.font};color:${B.navy}">${e(c.title)}</h1>
${c.paragraphs.map(p).join("\n")}${table}${notice}
<table role="presentation" class="btn" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 10px"><tr><td align="center" bgcolor="${B.accent}" style="background:${B.accent};border-radius:10px"><a href="${e(c.cta.url)}" style="display:inline-block;padding:16px 36px;font:700 17px/1.2 ${B.font};color:#ffffff;text-decoration:none;border-radius:10px">${e(c.cta.label)}</a></td></tr></table>
<p style="margin:14px 0 4px;font:400 13px/1.5 ${B.font};color:${B.muted}">${e(c.linkHint)}</p>
<p style="margin:0 0 8px;font:400 13px/1.5 ${B.font};word-break:break-all"><a href="${e(c.cta.url)}" style="color:${B.accent}">${e(c.cta.url)}</a></p>
</td></tr>
<tr><td class="pad" style="padding:18px 28px 26px;border-top:1px solid ${B.line}">${c.footer.map((t) => `<p style="margin:0 0 6px;font:400 13px/1.5 ${B.font};color:${B.muted}">${e(t)}</p>`).join("")}
<p style="margin:8px 0 0;font:600 13px/1.5 ${B.font};color:${B.navy}">VISTA · <a href="${B.siteUrl}" style="color:${B.navy};text-decoration:none">skynex.best</a></p></td></tr>
</table></td></tr></table></body></html>`;
}

export function renderEmailText(c: EmailContent): string {
  const rows = (c.rows ?? []).map((r) => `${r.label}: ${r.value}`);
  return [c.title, "", ...c.paragraphs.flatMap((t) => [t, ""]), ...(rows.length ? [...rows, ""] : []),
    ...(c.notice ? [`${c.notice.title} ${c.notice.text}`, ""] : []), `${c.cta.label}: ${c.cta.url}`, "", c.linkHint, "", ...c.footer, "", "VISTA · skynex.best"].join("\n");
}
