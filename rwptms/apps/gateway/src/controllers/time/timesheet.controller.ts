import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS, HTTP_STATUS_MAP } from '@rwptms/shared';
import {
  CurrentUser,
  Roles,
  RolesGuard,
  RequiresFeature,
  EntitlementGuard,
  FeatureKey,
} from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import {
  TimesheetReopenDto,
  TimesheetReviewDto,
  UpdateTimesheetEntryDto,
  UpdateTimesheetPolicyDto,
  UpsertRateCardDto,
  TimeSuccessResponseDto,
} from './dto';
import type { Response } from 'express';

@ApiTags('Time — Timesheets')
@ApiBearerAuth('access-token')
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'time', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.HR_ATTENDANCE)
export class TimesheetHttpController {
  private readonly logger = new Logger(TimesheetHttpController.name);

  constructor(
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private normalizeTimeError(err: unknown): {
    code: string;
    message: string;
    status: number;
  } {
    const anyErr = err as Record<string, unknown>;
    const candidates = [
      anyErr?.response,
      anyErr?.error,
      anyErr?.data,
      anyErr,
      (anyErr?.error as Record<string, unknown>)?.error,
      (anyErr?.error as Record<string, unknown>)?.response,
    ];
    for (const payload of candidates) {
      const body =
        typeof payload === 'object' && payload !== null
          ? (payload as Record<string, unknown>)
          : null;
      if (
        body &&
        typeof body.code === 'string' &&
        typeof body.message === 'string'
      ) {
        const status =
          HTTP_STATUS_MAP[body.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
        return { code: body.code, message: body.message, status };
      }
    }
    return {
      code: 'SERVICE_UNAVAILABLE',
      message:
        'Time service unavailable. Ensure time-svc is running and NATS is reachable.',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    };
  }

  private async send<T>(pattern: string, payload: unknown): Promise<T> {
    try {
      return await firstValueFrom(this.timeClient.send(pattern, payload));
    } catch (err) {
      const n = this.normalizeTimeError(err);
      throw new HttpException(
        { success: false, error: { code: n.code, message: n.message } },
        n.status,
      );
    }
  }

  private auth(user: IAuthUser) {
    return {
      userId: user.userId,
      orgId: user.orgId,
      authRole: user.role,
    };
  }

  @Get('timesheets/current')
  @ApiOperation({ summary: 'Get or create current week timesheet' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async current(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(
      NATS_PATTERNS.TIME.TIMESHEET_CURRENT,
      this.auth(user),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timesheets/pending')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List submitted timesheets pending approval' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async pending(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(
      NATS_PATTERNS.TIME.TIMESHEET_PENDING,
      this.auth(user),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timesheets')
  @ApiOperation({ summary: 'List my timesheet periods' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query('status') status: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_LIST, {
      ...this.auth(user),
      status: status?.trim(),
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timesheets/:periodId/export.csv')
  @ApiOperation({ summary: 'Export timesheet period as CSV' })
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Res() res: Response,
  ) {
    const data = await this.send<{ csv: string }>(
      NATS_PATTERNS.TIME.TIMESHEET_EXPORT,
      { ...this.auth(user), periodId },
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="timesheet-${periodId}.csv"`,
    );
    res.send(data.csv);
  }

  @Get('timesheets/:periodId/audit')
  @ApiOperation({ summary: 'Timesheet status audit trail' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async audit(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_AUDIT, {
      ...this.auth(user),
      periodId,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timesheets/:periodId')
  @ApiOperation({ summary: 'Get timesheet period detail' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async get(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_GET, {
      ...this.auth(user),
      periodId,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('timesheets/:periodId/rebuild')
  @ApiOperation({ summary: 'Rebuild draft entries from worklogs' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async rebuild(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_REBUILD, {
      ...this.auth(user),
      periodId,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('timesheets/:periodId/entries/:entryId')
  @ApiOperation({ summary: 'Update timesheet entry (draft/rejected)' })
  @ApiBody({ type: UpdateTimesheetEntryDto })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async updateEntry(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Param('entryId') entryId: string,
    @Body() dto: UpdateTimesheetEntryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_UPDATE_ENTRY, {
      ...this.auth(user),
      periodId,
      entryId,
      ...dto,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('timesheets/:periodId/submit')
  @ApiOperation({ summary: 'Submit timesheet for approval' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async submit(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_SUBMIT, {
      ...this.auth(user),
      periodId,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('timesheets/:periodId/approve')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Approve timesheet (locks period + freezes worklogs)' })
  @ApiBody({ type: TimesheetReviewDto })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async approve(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Body() dto: TimesheetReviewDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_APPROVE, {
      ...this.auth(user),
      periodId,
      managerNote: dto.managerNote,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('timesheets/:periodId/reject')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Reject timesheet' })
  @ApiBody({ type: TimesheetReviewDto })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async reject(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Body() dto: TimesheetReviewDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_REJECT, {
      ...this.auth(user),
      periodId,
      managerNote: dto.managerNote,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('timesheets/:periodId/reopen')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Reopen approved timesheet' })
  @ApiBody({ type: TimesheetReopenDto })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async reopen(
    @CurrentUser() user: IAuthUser,
    @Param('periodId') periodId: string,
    @Body() dto: TimesheetReopenDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_REOPEN, {
      ...this.auth(user),
      periodId,
      reason: dto.reason,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timesheet-policy')
  @ApiOperation({ summary: 'Get org timesheet policy' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async getPolicy(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(
      NATS_PATTERNS.TIME.TIMESHEET_POLICY_GET,
      this.auth(user),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('timesheet-policy')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update org timesheet policy' })
  @ApiBody({ type: UpdateTimesheetPolicyDto })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async updatePolicy(
    @CurrentUser() user: IAuthUser,
    @Body() dto: UpdateTimesheetPolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.TIMESHEET_POLICY_UPDATE, {
      ...this.auth(user),
      ...dto,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('rate-cards')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List rate cards' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async listRates(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(
      NATS_PATTERNS.TIME.RATE_CARD_LIST,
      this.auth(user),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('rate-cards')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create or update rate card' })
  @ApiBody({ type: UpsertRateCardDto })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async upsertRate(
    @CurrentUser() user: IAuthUser,
    @Body() dto: UpsertRateCardDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.RATE_CARD_UPSERT, {
      ...this.auth(user),
      ...dto,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('rate-cards/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete rate card' })
  @ApiResponse({ status: 200, type: TimeSuccessResponseDto })
  async deleteRate(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await this.send(NATS_PATTERNS.TIME.RATE_CARD_DELETE, {
      ...this.auth(user),
      id,
    });
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
