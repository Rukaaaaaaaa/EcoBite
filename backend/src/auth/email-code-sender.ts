import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

import { appConfig, type AppConfig } from '../config/app.config.js';
import { EMAIL_CODE_TTL_MINUTES } from '../domain/index.js';

/** Delivers an email-verification code. There is no SMS verification. */
export abstract class EmailCodeSender {
  abstract send(email: string, code: string): Promise<void>;
}

/** How long to wait for the SMTP server before giving up on one email. */
const SMTP_TIMEOUT_MS = 10_000;

/** Sends the code through SMTP from `backend/.env` (`SMTP_*`; Mailtrap in development). */
@Injectable()
export class MailEmailCodeSender extends EmailCodeSender {
  private readonly logger = new Logger('EmailCode');
  private readonly transport: Transporter;

  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {
    super();
    const { host, port, user, pass } = config.mail;
    // 465 = implicit TLS; other ports (587, Mailtrap's 2525) upgrade with STARTTLS.
    this.transport = createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
      // Fail fast: a host that blocks the SMTP port (Render's free plan blocks 25 / 465 / 587)
      // would otherwise keep Register waiting for minutes before `email_send_failed`.
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
  }

  async send(email: string, code: string): Promise<void> {
    const validity = `Mã có hiệu lực trong ${EMAIL_CODE_TTL_MINUTES} phút. Nếu bạn không dùng EcoBite, hãy bỏ qua email này.`;
    const info = await this.transport.sendMail({
      from: this.config.mail.from,
      to: email,
      subject: `${code} là mã xác minh email EcoBite của bạn`,
      text: `Mã xác minh email EcoBite của bạn là: ${code}\n\n${validity}`,
      html:
        `<p>Mã xác minh email EcoBite của bạn là:</p>` +
        `<p style="font-size:28px;font-weight:800;letter-spacing:6px">${code}</p>` +
        `<p>${validity}</p>`,
    });
    // The SMTP server can accept the message but refuse a recipient: that is not "sent".
    if (
      (info.rejected ?? []).length > 0 ||
      (info.accepted ?? []).length === 0
    ) {
      throw new Error(`SMTP refused ${email}: ${info.response}`);
    }
    this.logger.log(
      `Verification email sent to ${email} via ${this.config.mail.host} (message ${info.messageId})`,
    );
  }
}

/** No SMTP settings (development): nothing is sent, the code is written to the server log. */
@Injectable()
export class ConsoleEmailCodeSender extends EmailCodeSender {
  private readonly logger = new Logger('EmailCode');

  async send(email: string, code: string): Promise<void> {
    this.logger.log(
      `Verification code for ${email}: ${code} (SMTP not configured, no email sent)`,
    );
  }
}
