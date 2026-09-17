import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import * as Handlebars from 'handlebars';
import * as fs from 'fs';
import * as path from 'path';
import { getConfigValue, generateIcsEvent } from '@rwptms/shared';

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

/**
 * Rich employee daily summary context (used by manager + employee emails to
 * keep messaging consistent, fairness-aware, and brand-aligned).
 */
export interface EmployeeDailyDigestContext {
  brandName: string;
  reportDate: string;
  firstName: string;
  greeting: string;
  /** 'present' | 'late' | 'absent' | 'leave' | 'holiday' | 'off_day' */
  attendanceStatus: string;
  productivityValue: string;     // e.g. "78%" or "N/A"
  productivitySubtitle: string;  // e.g. "high confidence" or "exempt day"
  activeHours: string;           // formatted decimal hours, e.g. "5.21"
  idleHours: string;
  overtimeHours: string | null;
  tasksCompleted: number;
  tasksOverdue: number;
  topApps: { name: string; minutes: number }[];
  confidenceNote: string | null;
  portalUrl: string;
  prefsUrl: string;
}

/** Per-employee row in the manager digest email + employee-summary list. */
export interface ManagerDigestEmployeeRow {
  userId: string;
  displayName: string;
  attendanceStatus: string;
  productivity: string;
  productivityValue: number | null;
  activeHours: string;
  tasksCompleted: number;
  topApp: string;
}

export interface ManagerDailyDigestContext {
  brandName: string;
  orgName: string;
  scopeLabel: string;
  reportDate: string;
  workdayCompliance: string;
  expectedWorkdays: number;
  totalDays: number;
  productivityAvg: string;
  totalTasks: number;
  activeUsers: number;
  lowConfidencePct: string;
  attendance: {
    present: number;
    late: number;
    absent: number;
    leave: number;
    holiday: number;
    offDay: number;
  };
  topApps: { name: string; users: number; hours: string }[];
  employees: ManagerDigestEmployeeRow[];
  employeeRowsShown: number;
  hasMoreEmployees: boolean;
  moreEmployees: number;
  portalUrl: string;
  prefsUrl: string;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
  encoding?: 'base64';
}

@Injectable()
export class EmailService {
  private transporter: nodemailer.Transporter | null = null;
  private templates: Map<string, Handlebars.TemplateDelegate> = new Map();
  private templateDir: string;
  private helpersRegistered = false;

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
    this.registerHelpers();
    this.loadTemplates();
  }

  private registerHelpers() {
    if (this.helpersRegistered) return;
    Handlebars.registerHelper('addOne', (idx: unknown) => Number(idx) + 1);
    Handlebars.registerHelper(
      'plural',
      (count: unknown, singular: unknown, plural: unknown) =>
        Number(count) === 1 ? String(singular) : String(plural),
    );
    this.helpersRegistered = true;
  }

  private loadTemplates() {
    const names = [
      'invitation',
      'password-reset',
      'task-assigned',
      'kpi-alert',
      'deactivation',
      'daily-summary',
      'manager-daily-digest',
      'notion-todo-reminder',
      'notion-collaborator-invited',
      'meeting-invitation',
      'meeting-reminder',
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

  /** Public render hook (used for previews / smoke tests). Returns '' if template missing. */
  render(name: string, context: unknown): string {
    const t = this.templates.get(name);
    if (!t) return '';
    return t(context as never);
  }

  private send(
    to: string,
    subject: string,
    html: string,
    attachments?: EmailAttachment[],
  ): Promise<void> {
    if (!this.transporter) return Promise.resolve();
    const from =
      getConfigValue(this.config, 'MAIL_FROM') ?? 'noreply@rwptms.local';
    return this.transporter
      .sendMail({
        from,
        to,
        subject,
        html,
        attachments: attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
          encoding: a.encoding,
        })),
      })
      .then(() => {});
  }

  async sendGdprExportReadyEmail(
    to: string,
    downloadUrl: string,
    expiresInMinutes: number,
  ): Promise<void> {
    const html = `
      <p>Your organization data export is ready.</p>
      <p><a href="${downloadUrl}">Download export bundle</a></p>
      <p>This link expires in ${expiresInMinutes} minutes. Store the file securely.</p>
      <p>If you did not request this export, contact your workspace administrator.</p>
    `;
    await this.send(to, 'Your data export is ready', html);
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

  async sendNotionTodoReminderEmail(
    to: string,
    taskText: string,
    pageTitle: string,
    pageUrl: string,
    reminderAt?: string | null,
    dueAt?: string | null,
  ): Promise<void> {
    const t = this.templates.get('notion-todo-reminder');
    if (!t) return;
    const html = t({ taskText, pageTitle, pageUrl, reminderAt, dueAt });
    await this.send(to, `Reminder: ${taskText}`, html);
  }

  async sendNotionCollaboratorInvitedEmail(
    to: string,
    inviterName: string,
    pageTitle: string,
    permission: string,
    pageUrl: string,
  ): Promise<void> {
    const t = this.templates.get('notion-collaborator-invited');
    if (!t) return;
    const html = t({ inviterName, pageTitle, permission, pageUrl });
    await this.send(to, `${inviterName} shared "${pageTitle}" with you`, html);
  }

  async sendMeetingInvitationEmail(
    to: string,
    subject: string,
    context: {
      headline: string;
      hostName: string;
      orgName: string;
      title: string;
      description?: string | null;
      whenLabel: string;
      joinUrl: string;
      passcode?: string | null;
      passcodeEnabled: boolean;
      ctaLabel: string;
      isExternal: boolean;
    },
    ics?: {
      uid: string;
      startsAt: Date;
      endsAt: Date;
      organizerEmail?: string;
      rrule?: string | null;
    },
  ): Promise<void> {
    const t = this.templates.get('meeting-invitation');
    if (!t) return;
    const html = t(context);
    const attachments: EmailAttachment[] | undefined = ics
      ? [
          {
            filename: 'meeting.ics',
            content: generateIcsEvent({
              uid: ics.uid,
              title: context.title,
              description: context.description ?? undefined,
              location: context.joinUrl,
              url: context.joinUrl,
              startsAt: ics.startsAt,
              endsAt: ics.endsAt,
              organizerEmail: ics.organizerEmail,
              organizerName: context.hostName,
              method:
                context.headline.toLowerCase().includes('cancelled')
                  ? 'CANCEL'
                  : 'REQUEST',
              ...(ics.rrule ? { rrule: ics.rrule } : {}),
            }),
            contentType: 'text/calendar; method=REQUEST',
          },
        ]
      : undefined;
    await this.send(to, subject, html, attachments);
  }

  async sendMeetingReminderEmail(
    to: string,
    orgName: string,
    context: {
      title: string;
      hostName: string;
      whenLabel: string;
      joinUrl: string;
      passcode?: string | null;
      passcodeEnabled: boolean;
    },
  ): Promise<void> {
    const t = this.templates.get('meeting-reminder');
    if (!t) return;
    const html = t(context);
    await this.send(
      to,
      `[${orgName}] Reminder: ${context.title} starts in 15 minutes`,
      html,
    );
  }

  async sendMeetingNotesEmail(
    to: string,
    context: {
      title: string;
      fileName: string;
      mimeType: string;
      contentBase64: string;
    },
  ): Promise<void> {
    const html = `<p>Notes from <strong>${this.escapeHtml(context.title)}</strong> are attached.</p>`;
    await this.send(
      to,
      `Notes from ${context.title}`,
      html,
      [
        {
          filename: context.fileName,
          content: Buffer.from(context.contentBase64, 'base64'),
          contentType: context.mimeType,
        },
      ],
    );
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

  /** Employee alert when a manager approves or rejects their leave/dispute. */
  async sendEmployeeRequestReviewedEmail(
    to: string,
    subject: string,
    summaryLine: string,
    detailUrl: string,
  ): Promise<void> {
    const html = `
      <p>Hello,</p>
      <p>${this.escapeHtml(summaryLine)}</p>
      <p><a href="${this.escapeHtml(detailUrl)}">View in RWPTMS</a></p>
    `;
    await this.send(to, subject, html);
  }

  /** Manager alert when an employee submits leave or an attendance dispute. */
  async sendManagerPendingReviewEmail(
    to: string,
    subject: string,
    employeeName: string,
    summaryLine: string,
    reviewUrl: string,
  ): Promise<void> {
    const html = `
      <p>Hello,</p>
      <p><strong>${this.escapeHtml(employeeName)}</strong> ${this.escapeHtml(summaryLine)}</p>
      <p><a href="${this.escapeHtml(reviewUrl)}">Review in RWPTMS</a></p>
    `;
    await this.send(to, subject, html);
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Branded employee daily digest. Accepts either:
   *  - the legacy `DailySummaryReport` shape (back-compat with old callers), or
   *  - the rich `EmployeeDailyDigestContext`.
   * The legacy shape is gracefully upgraded to the rich layout with sensible
   * defaults so older callers keep working until they migrate.
   */
  async sendDailySummaryEmail(
    to: string,
    report: DailySummaryReport | EmployeeDailyDigestContext,
  ): Promise<void> {
    const t = this.templates.get('daily-summary');
    if (!t) return;
    const ctx = isRichContext(report)
      ? report
      : (this.upgradeLegacyDailyContext(report) as EmployeeDailyDigestContext);
    const html = t(ctx as never);
    const subject = `Your daily summary - ${ctx.reportDate}`;
    await this.send(to, subject, html);
  }

  /**
   * Daily org-wide digest for managers / org admins / super admins.
   * Optional `attachments` for the generated PDF bundle.
   */
  async sendManagerDailyDigestEmail(
    to: string,
    ctx: ManagerDailyDigestContext,
    attachments?: EmailAttachment[],
  ): Promise<void> {
    const t = this.templates.get('manager-daily-digest');
    if (!t) return;
    const html = t(ctx as never);
    const subject = `Daily team digest - ${ctx.orgName} - ${ctx.reportDate}`;
    await this.send(to, subject, html, attachments);
  }

  private upgradeLegacyDailyContext(
    r: DailySummaryReport,
  ): EmployeeDailyDigestContext {
    const totalHours = (Number(r.totalWorkSecs) / 3600).toFixed(2);
    const productivityValue =
      r.productivityPct == null || r.productivityPct === ''
        ? 'N/A'
        : `${r.productivityPct}%`;
    return {
      brandName: 'Taskio',
      reportDate: r.reportDate,
      firstName: 'there',
      greeting: 'Here is a quick recap of your day.',
      attendanceStatus: 'present',
      productivityValue,
      productivitySubtitle: '',
      activeHours: totalHours,
      idleHours: '0.00',
      overtimeHours: null,
      tasksCompleted: r.tasksCompleted,
      tasksOverdue: r.tasksOverdue,
      topApps: [],
      confidenceNote: null,
      portalUrl: '#',
      prefsUrl: '#',
      // visual chrome (computed by buildEmployeeDailyDigestContext)
      ...employeeStatusVisuals('present'),
    };
  }
}

function isRichContext(
  v: DailySummaryReport | EmployeeDailyDigestContext,
): v is EmployeeDailyDigestContext {
  return typeof (v as EmployeeDailyDigestContext).firstName === 'string';
}

/**
 * Helpers exported so the cron / event handlers can compose the digest contexts
 * consistently with the templates' expectations (status pill colors, fairness
 * notes, productivity formatting).
 */
export function employeeStatusVisuals(
  status: string,
): { statusBg: string; statusBar: string; statusLabel: string; statusNote: string | null } {
  const s = String(status ?? '').toLowerCase();
  switch (s) {
    case 'present':
      return {
        statusBg: '#e9f7ec',
        statusBar: '#2f9d4f',
        statusLabel: 'Present',
        statusNote: 'You showed up on time. Nice.',
      };
    case 'late':
      return {
        statusBg: '#fff7e0',
        statusBar: '#e6a700',
        statusLabel: 'Late',
        statusNote: null,
      };
    case 'absent':
      return {
        statusBg: '#fbe7e7',
        statusBar: '#d4373a',
        statusLabel: 'Absent',
        statusNote: 'No clock-in detected for a scheduled workday.',
      };
    case 'leave':
      return {
        statusBg: '#e8edfb',
        statusBar: '#3a55b6',
        statusLabel: 'On leave',
        statusNote: 'Approved leave - productivity is not measured today.',
      };
    case 'holiday':
      return {
        statusBg: '#efe5fb',
        statusBar: '#8156c7',
        statusLabel: 'Public holiday',
        statusNote: 'Holiday day - productivity is not measured today.',
      };
    case 'off_day':
    case 'off':
      return {
        statusBg: '#eef0f5',
        statusBar: '#717688',
        statusLabel: 'Off day',
        statusNote: 'Not on the schedule today - enjoy the time off.',
      };
    default:
      return {
        statusBg: '#eef0f5',
        statusBar: '#717688',
        statusLabel: status ?? 'Unknown',
        statusNote: null,
      };
  }
}

export function fairnessConfidenceNote(
  scoreConfidence: string | null | undefined,
  attendanceExempt: boolean,
): string | null {
  if (attendanceExempt) return null;
  const c = String(scoreConfidence ?? '').toLowerCase();
  if (c === 'low') {
    return 'Some of today\'s telemetry was incomplete, so the score has lower confidence and won\'t trigger automatic alerts.';
  }
  if (c === 'n/a') {
    return 'No telemetry was captured for today, so productivity is not scored.';
  }
  return null;
}
