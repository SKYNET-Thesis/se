import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createTransport, type Transporter } from "nodemailer";

export interface OutgoingMail { to: string; subject: string; text: string; html: string }
export class MailDeliveryError extends Error {}

/**
 * Minimal outbound SMTP for transactional messages that Supabase Auth cannot send (login details of an account an administrator created).
 * Configuration (all optional; with none of them the service reports "not configured" and callers fall back to showing the credentials once):
 *   MAIL_SMTP_URL  e.g. smtps://user:password@smtp.example.com:465  (or MAIL_SMTP_HOST / MAIL_SMTP_PORT / MAIL_SMTP_USER / MAIL_SMTP_PASSWORD)
 *   MAIL_FROM      e.g. "VISTA <no-reply@skynex.best>"
 * Message bodies and recipients are never logged.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;
  constructor(private readonly config: ConfigService) {}

  private setting(name: string) { return this.config.get<string>(name)?.trim() || undefined; }
  isConfigured(): boolean { return Boolean(this.setting("MAIL_FROM") && (this.setting("MAIL_SMTP_URL") || this.setting("MAIL_SMTP_HOST"))); }

  private transport(): Transporter {
    if (this.transporter) return this.transporter;
    const url = this.setting("MAIL_SMTP_URL");
    const port = Number(this.setting("MAIL_SMTP_PORT") ?? 465);
    const options = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000, requireTLS: true };
    this.transporter = url
      ? createTransport({ url, ...options } as never)
      : createTransport({ host: this.setting("MAIL_SMTP_HOST"), port, secure: port === 465, auth: this.setting("MAIL_SMTP_USER") ? { user: this.setting("MAIL_SMTP_USER"), pass: this.setting("MAIL_SMTP_PASSWORD") } : undefined, ...options });
    return this.transporter;
  }

  async send(mail: OutgoingMail): Promise<void> {
    if (!this.isConfigured()) throw new MailDeliveryError("Mail is not configured.");
    try { await this.transport().sendMail({ from: this.setting("MAIL_FROM"), to: mail.to, subject: mail.subject, text: mail.text, html: mail.html }); }
    catch (error) {
      this.logger.error({ event: "mail_delivery_failed", reason: error instanceof Error ? error.name : "unknown" });
      throw new MailDeliveryError("The e-mail could not be delivered.");
    }
  }
}
