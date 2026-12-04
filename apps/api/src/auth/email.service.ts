import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppError } from '../common/app-error';
import { APP_ENV } from '../config/config.module';
import { type Env } from '../config/env';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: Transporter | undefined;

  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  assertConfigured(): void {
    if (!this.env.SMTP_URL || !this.env.MAIL_FROM) {
      throw new AppError(
        'EMAIL_NOT_CONFIGURED',
        'Configure SMTP_URL and MAIL_FROM to use email invitations and password recovery',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    this.assertConfigured();
    this.transporter ??= createTransport(this.env.SMTP_URL!);
    try {
      await this.transporter.sendMail({ from: this.env.MAIL_FROM, to, subject, text });
    } catch {
      this.logger.error('Email delivery failed');
      throw new AppError(
        'EMAIL_DELIVERY_FAILED',
        'Email could not be delivered. Please try again later.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  url(path: string, token: string): string {
    return new URL(
      `${path}?token=${encodeURIComponent(token)}`,
      this.env.APP_PUBLIC_URL,
    ).toString();
  }
}
