import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import * as Handlebars from 'handlebars';
import * as fs from 'fs';
import * as path from 'path';
import { getConfigValue } from '@rwptms/shared';

export interface DailySummaryReport {
  reportDate: string;
  totalWorkSecs: number;
  productivityPct: string | null;
  tasksCompleted: number;
  tasksOverdue: number;
}

export interface TaskAssignedEmailDetails {
  taskId?: string;
  taskStatus?: string;
  taskPriority?: string;
  dueDate?: string | null;
  description?: string | null;
}

@Injectable()
export class EmailService {
  private transporter: nodemailer.Transporter | null = null;
  private templates: Map<string, Handlebars.TemplateDelegate> = new Map();
  private templateDir: string;

  constructor(private readonly config: ConfigService) {
    const host = this.config.get<string>('SMTP_HOST') ?? 'localhost';
    const port = this.config.get<number>('SMTP_PORT') ?? 1025;
    const user = this.config.get<string>('SMTP_USER');
    const pass = this.config.get<string>('SMTP_PASS');
    if (host && port !== undefined) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: user && pass ? { user, pass } : undefined,
      });
    }
    // Resolve templates from project root (apps/notif-svc/src/templates) so .hbs are found without copying to dist
    let resolved = path.join(__dirname, '..', 'templates');
    let dir = __dirname;
    while (dir !== path.dirname(dir)) {
      const candidate = path.join(dir, 'templates');
      if (fs.existsSync(path.join(candidate, 'invitation.hbs'))) {
        resolved = candidate;
        break;
      }
      const srcTemplates = path.join(
        dir,
        'apps',
        'notif-svc',
        'src',
        'templates',
      );
      if (fs.existsSync(path.join(srcTemplates, 'invitation.hbs'))) {
        resolved = srcTemplates;
        break;
      }
      dir = path.dirname(dir);
    }
    this.templateDir = resolved;
    this.loadTemplates();
  }

  private loadTemplates() {
    const names = [
      'invitation',
      'password-reset',
      'task-assigned',
      'kpi-alert',
      'deactivation',
      'daily-summary',
    ];
    for (const name of names) {
      const file = path.join(this.templateDir, `${name}.hbs`);
      try {
        const src = fs.readFileSync(file, 'utf8');
        this.templates.set(name, Handlebars.compile(src));
      } catch {
        // template missing in dev or tests
      }
    }
  }

  private send(to: string, subject: string, html: string): Promise<void> {
    if (!this.transporter) return Promise.resolve();
    const from =
      getConfigValue(this.config, 'MAIL_FROM') ?? 'noreply@rwptms.local';
    return this.transporter
      .sendMail({ from, to, subject, html })
      .then(() => {});
  }

  async sendInvitationEmail(
    to: string,
    orgName: string,
    inviteUrl: string,
    expiryHours: number,
  ): Promise<void> {
    const t = this.templates.get('invitation');
    if (!t) return;
    const html = t({ orgName, inviteUrl, expiryHours });
    await this.send(to, `Invitation to ${orgName}`, html);
  }

  async sendPasswordResetEmail(
    to: string,
    resetUrl: string,
    expiryMinutes: number,
  ): Promise<void> {
    const t = this.templates.get('password-reset');
    if (!t) return;
    const html = t({ resetUrl, expiryMinutes });
    await this.send(to, 'Reset your password', html);
  }

  async sendTaskAssignedEmail(
    to: string,
    taskTitle: string,
    projectName: string,
    assignerName: string,
    taskUrl: string,
    details?: TaskAssignedEmailDetails,
  ): Promise<void> {
    const t = this.templates.get('task-assigned');
    if (!t) return;
    const html = t({
      taskTitle,
      projectName,
      assignerName,
      taskUrl,
      ...(details ?? {}),
    });
    await this.send(to, `Task assigned: ${taskTitle}`, html);
  }

  async sendKpiAlertEmail(
    to: string,
    metricName: string,
    value: string | number,
    threshold: string | number,
    severity: string,
  ): Promise<void> {
    const t = this.templates.get('kpi-alert');
    if (!t) return;
    const html = t({ metricName, value, threshold, severity });
    await this.send(to, `KPI Alert: ${metricName}`, html);
  }

  async sendDeactivationEmail(to: string, orgName: string): Promise<void> {
    const t = this.templates.get('deactivation');
    if (!t) return;
    const html = t({ orgName });
    await this.send(to, `Account deactivated - ${orgName}`, html);
  }

  async sendDailySummaryEmail(
    to: string,
    report: DailySummaryReport,
  ): Promise<void> {
    const t = this.templates.get('daily-summary');
    if (!t) return;
    const html = t(report);
    await this.send(to, `Daily summary - ${report.reportDate}`, html);
  }
}
