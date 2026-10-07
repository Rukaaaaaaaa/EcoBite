import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

import { appConfig, type AppConfig } from '../config/app.config.js';
import { OTP_TTL_MINUTES } from '../domain/index.js';

/** Delivers a registration OTP to an email address. There is no SMS verification. */
export abstract class OtpSender {
  abstract send(email: string, code: string): Promise<void>;
}

/** Sends the OTP through SMTP (Gmail by default, see `SMTP_*` in `.env.example`). */
@Injectable()
export class MailOtpSender extends OtpSender {
  private readonly transport: Transporter;

  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {
    super();
    const { host, port, user, pass } = config.mail;
    this.transport = createTransport({ host, port, secure: port === 465, auth: { user, pass } });
  }

  async send(email: string, code: string): Promise<void> {
    await this.transport.sendMail({
      from: this.config.mail.from,
      to: email,
      subject: `${code} là mã xác thực EcoBite của bạn`,
      text:
        `Mã xác thực EcoBite của bạn là: ${code}\n\n` +
        `Mã có hiệu lực trong ${OTP_TTL_MINUTES} phút. Nếu bạn không đăng ký EcoBite, hãy bỏ qua email này.`,
      html:
        `<p>Mã xác thực EcoBite của bạn là:</p>` +
        `<p style="font-size:28px;font-weight:800;letter-spacing:6px">${code}</p>` +
        `<p>Mã có hiệu lực trong ${OTP_TTL_MINUTES} phút. Nếu bạn không đăng ký EcoBite, hãy bỏ qua email này.</p>`,
    });
  }
}

/** Development without a mail account: nothing is sent, the code is written to the server log. */
@Injectable()
export class ConsoleOtpSender extends OtpSender {
  private readonly logger = new Logger('OTP');

  async send(email: string, code: string): Promise<void> {
    this.logger.log(`OTP for ${email}: ${code} (SMTP not configured, no email sent)`);
  }
}
