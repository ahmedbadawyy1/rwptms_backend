import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { getConfigValue } from '@rwptms/shared';

@Injectable()
export class MailService {
  private transporter: Transporter | null = null;

  constructor(private readonly config: ConfigService) {
    const host = this.config.get<string>('SMTP_HOST');
    const port = this.config.get<number>('SMTP_PORT');
    const user = this.config.get<string>('SMTP_USER');
    const pass = this.config.get<string>('SMTP_PASS');
    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port: port ?? 587,
        secure: port === 465,
        auth: { user, pass },
      });
    }
  }

  isConfigured(): boolean {
    return this.transporter !== null;
  }

  async sendMfaOtpEmail(
    to: string,
    code: string,
    expiresInMinutes = 5,
  ): Promise<void> {
    if (!this.transporter) {
      return;
    }
    const from =
      getConfigValue(this.config, 'MAIL_FROM') ??
      getConfigValue(this.config, 'SMTP_FROM') ??
      this.config.get<string>('SMTP_USER') ??
      'noreply@rwptms.local';
    await this.transporter.sendMail({
      from: `"RWPTMS" <${from}>`,
      to,
      subject: 'Your login verification code',
      text: `Your verification code is: ${code}\n\nIt expires in ${expiresInMinutes} minutes. If you didn't request this, ignore this email.`,
      html: `<p>Your verification code is: <strong>${code}</strong></p><p>It expires in ${expiresInMinutes} minutes.</p><p>If you didn't request this, ignore this email.</p>`,
    });
  }

  async sendForgotPasswordEmail(
    to: string,
    resetLink: string,
    expiresInMinutes = 60,
  ): Promise<void> {
    if (!this.transporter) {
      return;
    }
    const from =
      getConfigValue(this.config, 'MAIL_FROM') ??
      getConfigValue(this.config, 'SMTP_FROM') ??
      this.config.get<string>('SMTP_USER') ??
      'noreply@rwptms.local';
    await this.transporter.sendMail({
      from: `"RWPTMS" <${from}>`,
      to,
      subject: 'Reset your password',
      text: `You requested a password reset. Use this link within ${expiresInMinutes} minutes:\n\n${resetLink}\n\nIf you didn't request this, ignore this email.`,
      html: `<p>You requested a password reset. Use this link within <strong>${expiresInMinutes} minutes</strong>:</p><p><a href="${resetLink}">${resetLink}</a></p><p>If you didn't request this, ignore this email.</p>`,
    });
  }
}
