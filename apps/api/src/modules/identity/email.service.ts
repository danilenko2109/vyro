import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env.js';

/**
 * Outbound email. With SMTP_URL set, mail goes through SMTP. Without it:
 *  - development/test: the message is written to the log (so links can be followed locally);
 *  - production: the send is skipped and reported as NOT_CONFIGURED (never silently "sent").
 */
@Injectable()
export class EmailService {
  private readonly log = new Logger('Email');
  private transport?: Transporter;
  /** Last messages, kept in memory in test mode so tests can read verification links. */
  readonly outbox: Array<{ to: string; subject: string; text: string }> = [];

  get status(): 'CONNECTED' | 'NOT_CONFIGURED' {
    return env().SMTP_URL ? 'CONNECTED' : 'NOT_CONFIGURED';
  }

  async send(to: string, subject: string, text: string): Promise<{ delivered: boolean; reason?: string }> {
    const e = env();
    if (e.NODE_ENV === 'test') {
      this.outbox.push({ to, subject, text });
      return { delivered: true };
    }
    if (!e.SMTP_URL) {
      if (e.NODE_ENV === 'development') {
        this.log.warn(`[dev email, SMTP not configured] to=${to} subject="${subject}"\n${text}`);
        return { delivered: false, reason: 'DEV_LOG_ONLY' };
      }
      this.log.error(`Email not sent (SMTP_URL not configured): ${subject}`);
      return { delivered: false, reason: 'NOT_CONFIGURED' };
    }
    this.transport ??= nodemailer.createTransport(e.SMTP_URL);
    await this.transport.sendMail({ from: e.EMAIL_FROM, to, subject, text });
    return { delivered: true };
  }
}
