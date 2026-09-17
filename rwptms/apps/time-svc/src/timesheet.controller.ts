import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { TimesheetService } from './services/timesheet.service';

type AuthPayload = {
  userId: string;
  orgId: string;
  authRole?: string;
};

@Controller()
export class TimesheetController {
  constructor(private readonly timesheets: TimesheetService) {}

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_CURRENT)
  current(@Payload() payload: AuthPayload) {
    return this.timesheets.getCurrent(payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_LIST)
  list(
    @Payload() payload: AuthPayload & { status?: string; limit?: number },
  ) {
    return this.timesheets.listMine(payload, {
      status: payload.status,
      limit: payload.limit,
    });
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_GET)
  get(@Payload() payload: AuthPayload & { periodId: string }) {
    return this.timesheets.getDetail(payload, payload.periodId);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_REBUILD)
  rebuild(@Payload() payload: AuthPayload & { periodId: string }) {
    return this.timesheets.rebuild(payload, payload.periodId);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_UPDATE_ENTRY)
  updateEntry(
    @Payload()
    payload: AuthPayload & {
      periodId: string;
      entryId: string;
      seconds?: number;
      note?: string | null;
      billable?: boolean;
      issueId?: string | null;
      projectId?: string | null;
      workDate?: string;
      source?: string;
    },
  ) {
    return this.timesheets.updateEntry(
      payload,
      payload.periodId,
      payload.entryId,
      payload,
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_SUBMIT)
  submit(@Payload() payload: AuthPayload & { periodId: string }) {
    return this.timesheets.submit(payload, payload.periodId);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_APPROVE)
  approve(
    @Payload()
    payload: AuthPayload & { periodId: string; managerNote?: string | null },
  ) {
    return this.timesheets.approve(
      payload,
      payload.periodId,
      payload.managerNote,
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_REJECT)
  reject(
    @Payload()
    payload: AuthPayload & { periodId: string; managerNote?: string | null },
  ) {
    return this.timesheets.reject(
      payload,
      payload.periodId,
      payload.managerNote,
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_REOPEN)
  reopen(
    @Payload() payload: AuthPayload & { periodId: string; reason: string },
  ) {
    return this.timesheets.reopen(payload, payload.periodId, payload.reason);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_PENDING)
  pending(@Payload() payload: AuthPayload) {
    return this.timesheets.listPending(payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_AUDIT)
  audit(@Payload() payload: AuthPayload & { periodId: string }) {
    return this.timesheets.listAudit(payload, payload.periodId);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_EXPORT)
  exportCsv(@Payload() payload: AuthPayload & { periodId: string }) {
    return this.timesheets.exportCsv(payload, payload.periodId);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_POLICY_GET)
  getPolicy(@Payload() payload: AuthPayload) {
    return this.timesheets.getPolicy(payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_POLICY_UPDATE)
  updatePolicy(
    @Payload()
    payload: AuthPayload & {
      dueWeekday?: number;
      reminderHourLocal?: number;
      roundingMinutes?: number;
      requireCommentOnManual?: boolean;
      allowReopen?: boolean;
      overtimeThresholdSeconds?: number | null;
    },
  ) {
    return this.timesheets.updatePolicy(payload, payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.RATE_CARD_LIST)
  listRates(@Payload() payload: AuthPayload) {
    return this.timesheets.listRateCards(payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.RATE_CARD_UPSERT)
  upsertRate(
    @Payload()
    payload: AuthPayload & {
      id?: string;
      userId?: string | null;
      currency?: string;
      hourlyRateCents: number;
      effectiveFrom: string;
      effectiveTo?: string | null;
    },
  ) {
    return this.timesheets.upsertRateCard(payload, payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.RATE_CARD_DELETE)
  deleteRate(@Payload() payload: AuthPayload & { id: string }) {
    return this.timesheets.deleteRateCard(payload, payload.id);
  }

  @MessagePattern(NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE)
  approvedSlice(
    @Payload()
    payload: {
      orgId: string;
      from: string;
      to: string;
      userId?: string;
      projectId?: string;
      callerService?: string;
    },
  ) {
    return this.timesheets.reportApprovedSlice(payload);
  }
}
