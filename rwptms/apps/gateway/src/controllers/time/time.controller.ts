import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { HTTP_STATUS_MAP, type IPaginationMeta } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  CheckoutDto,
  CheckinDto,
  CreateAttendanceDisputeDto,
  CorrectSessionDto,
  CreateHolidayDto,
  CreateLeaveRequestDto,
  CreateLocationPolicyDto,
  CreateShiftAssignmentDto,
  CreateShiftDto,
  OrgDefaultShiftResponseDto,
  SetDefaultShiftDto,
  CreateWorkModePolicyDto,
  ReconcileOfflineSessionDto,
  ReviewAttendanceDisputeDto,
  StartBreakDto,
  TimeActiveCheckinsResponseDto,
  TimeCollectionResponseDto,
  TimePaginatedResponseDto,
  UpdateWorkModePolicyDto,
  UpdateHolidayDto,
  UpdateLeaveRequestDto,
  UpdateLocationPolicyDto,
  UpdateShiftDto,
  TimeSuccessResponseDto,
} from './dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Time')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  TimeSuccessResponseDto,
  TimeCollectionResponseDto,
  TimeActiveCheckinsResponseDto,
  TimePaginatedResponseDto,
  OrgDefaultShiftResponseDto,
)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'time', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
export class TimeController {
  private readonly logger = new Logger(TimeController.name);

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
    const msg = err instanceof Error ? err.message : String(err);
    if (typeof msg === 'string' && msg.startsWith('{')) {
      try {
        const parsed = JSON.parse(msg) as Record<string, unknown>;
        if (
          typeof parsed.code === 'string' &&
          typeof parsed.message === 'string'
        ) {
          const status =
            HTTP_STATUS_MAP[parsed.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
          return { code: parsed.code, message: parsed.message, status };
        }
      } catch {
        // ignore
      }
    }
    if (err instanceof Error && err.message) {
      return {
        code: 'SERVICE_UNAVAILABLE',
        message: err.message,
        status: HttpStatus.SERVICE_UNAVAILABLE,
      };
    }
    return {
      code: 'SERVICE_UNAVAILABLE',
      message:
        'Time service unavailable. Ensure time-svc is running and NATS is reachable.',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    };
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Post('checkin')
  @ApiOperation({ summary: 'Check in (start work session)' })
  @ApiBody({ type: CheckinDto, required: false })
  @ApiResponse({ status: 200, description: 'Session started', type: TimeSuccessResponseDto })
  async checkin(
    @CurrentUser() user: IAuthUser,
    @Body() body: CheckinDto | undefined,
    @Req() req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.CHECKIN, {
          userId: user.userId,
          orgId: user.orgId,
          timezone: body?.timezone?.trim(),
          lat: body?.lat,
          lng: body?.lng,
          accuracyM: body?.accuracyM,
          deviceInfo: body?.deviceInfo?.trim(),
          force: body?.force,
          overrideReason: body?.overrideReason?.trim(),
          authRole: user.role,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time checkin failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Post('checkout')
  @ApiOperation({ summary: 'Check out (end work session)' })
  @ApiBody({ type: CheckoutDto, required: false })
  @ApiResponse({ status: 200, description: 'Session ended', type: TimeSuccessResponseDto })
  async checkout(
    @CurrentUser() user: IAuthUser,
    @Body() body: CheckoutDto | undefined,
    @Req() req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.CHECKOUT, {
          userId: user.userId,
          orgId: user.orgId,
          timezone: body?.timezone?.trim(),
          lat: body?.lat,
          lng: body?.lng,
          accuracyM: body?.accuracyM,
          deviceInfo: body?.deviceInfo?.trim(),
          force: body?.force,
          overrideReason: body?.overrideReason?.trim(),
          authRole: user.role,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time checkout failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('attendance/me')
  @ApiOperation({ summary: 'Get my attendance/compliance summary for one day' })
  @ApiResponse({ status: 200, description: 'Attendance summary', type: TimeSuccessResponseDto })
  async getMyAttendanceSummary(
    @CurrentUser() user: IAuthUser,
    @Query('date') date: string | undefined,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_COMPLIANCE_SUMMARY, {
        userId: user.userId,
        orgId: user.orgId,
        date: date?.trim(),
        timezone: timezone?.trim(),
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('checkin-requirements/me')
  @ApiOperation({
    summary: 'Get required location/shift rules before check-in',
  })
  @ApiResponse({ status: 200, description: 'Check-in requirements', type: TimeSuccessResponseDto })
  async getCheckinRequirements(
    @CurrentUser() user: IAuthUser,
    @Query('date') date: string | undefined,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_CHECKIN_REQUIREMENTS, {
        userId: user.userId,
        orgId: user.orgId,
        date: date?.trim(),
        timezone: timezone?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('active-checkins')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'List currently checked-in users with latest check-in location',
  })
  @ApiResponse({
    status: 200,
    description: 'Active check-in collection',
    type: TimeActiveCheckinsResponseDto,
  })
  async getActiveCheckins(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_ACTIVE_CHECKINS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Get('shifts')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List shifts' })
  @ApiResponse({
    status: 200,
    description: 'Shift collection',
    type: TimePaginatedResponseDto,
  })
  async listShifts(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_SHIFTS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Post('shifts')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create shift' })
  @ApiBody({ type: CreateShiftDto })
  @ApiResponse({ status: 201, description: 'Shift created', type: TimeSuccessResponseDto })
  async createShift(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateShiftDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_SHIFT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Get('shifts/default')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Get org-wide default shift',
    description:
      'Returns the shift used as fallback for any user who is not assigned to a personal or team-specific shift. `hasDefault: false` means no default is configured.',
  })
  @ApiResponse({
    status: 200,
    description: 'Org default shift',
    type: OrgDefaultShiftResponseDto,
  })
  async getDefaultShift(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_DEFAULT_SHIFT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Put('shifts/default')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Set org-wide default shift',
    description:
      'Promote an existing shift as the organization fallback. Any user without a personal or team-level shift assignment will use this shift for late detection, expected hours, and report fairness. Replaces any prior default.',
  })
  @ApiBody({ type: SetDefaultShiftDto })
  @ApiResponse({
    status: 200,
    description: 'Default shift set',
    type: OrgDefaultShiftResponseDto,
  })
  async setDefaultShift(
    @CurrentUser() user: IAuthUser,
    @Body() dto: SetDefaultShiftDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.SET_DEFAULT_SHIFT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        shiftId: dto.shiftId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Delete('shifts/default')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Clear org-wide default shift',
    description:
      'Remove the organization fallback. Users without a personal or team shift assignment will no longer have late/overtime/expected-hours computed against any shift.',
  })
  @ApiResponse({ status: 200, description: 'Default shift cleared', type: TimeSuccessResponseDto })
  async clearDefaultShift(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CLEAR_DEFAULT_SHIFT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Patch('shifts/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update shift' })
  @ApiBody({ type: UpdateShiftDto })
  @ApiResponse({ status: 200, description: 'Shift updated', type: TimeSuccessResponseDto })
  async updateShift(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateShiftDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.UPDATE_SHIFT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Delete('shifts/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete shift' })
  @ApiResponse({ status: 200, description: 'Shift deleted', type: TimeSuccessResponseDto })
  async deleteShift(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_SHIFT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Get('shift-assignments')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List shift assignments' })
  @ApiResponse({
    status: 200,
    description: 'Shift assignment collection',
    type: TimePaginatedResponseDto,
  })
  async listShiftAssignments(
    @CurrentUser() user: IAuthUser,
    @Query('userId') userIdFilter: string | undefined,
    @Query('teamId') teamId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_SHIFT_ASSIGNMENTS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        userIdFilter: userIdFilter?.trim(),
        teamId: teamId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Post('shift-assignments')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create shift assignment' })
  @ApiBody({ type: CreateShiftAssignmentDto })
  @ApiResponse({ status: 201, description: 'Shift assignment created', type: TimeSuccessResponseDto })
  async createShiftAssignment(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateShiftAssignmentDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_SHIFT_ASSIGNMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Delete('shift-assignments/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete shift assignment' })
  @ApiResponse({ status: 200, description: 'Shift assignment deleted', type: TimeSuccessResponseDto })
  async deleteShiftAssignment(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_SHIFT_ASSIGNMENT, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Get('location-policies')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List location policies' })
  @ApiResponse({
    status: 200,
    description: 'Location policy collection',
    type: TimePaginatedResponseDto,
  })
  async listLocationPolicies(
    @CurrentUser() user: IAuthUser,
    @Query('userId') userIdFilter: string | undefined,
    @Query('teamId') teamId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_LOCATION_POLICIES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        userIdFilter: userIdFilter?.trim(),
        teamId: teamId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Post('location-policies')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create location policy' })
  @ApiBody({ type: CreateLocationPolicyDto })
  @ApiResponse({ status: 201, description: 'Location policy created', type: TimeSuccessResponseDto })
  async createLocationPolicy(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateLocationPolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_LOCATION_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Patch('location-policies/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update location policy' })
  @ApiBody({ type: UpdateLocationPolicyDto })
  @ApiResponse({ status: 200, description: 'Location policy updated', type: TimeSuccessResponseDto })
  async updateLocationPolicy(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLocationPolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.UPDATE_LOCATION_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_SHIFTS)
  @Delete('location-policies/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete location policy' })
  @ApiResponse({ status: 200, description: 'Location policy deleted', type: TimeSuccessResponseDto })
  async deleteLocationPolicy(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_LOCATION_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Get('leave-requests')
  @ApiOperation({ summary: 'List leave requests' })
  @ApiResponse({
    status: 200,
    description: 'Leave request collection',
    type: TimePaginatedResponseDto,
  })
  async listLeaveRequests(
    @CurrentUser() user: IAuthUser,
    @Query('userId') targetUserId: string | undefined,
    @Query('date') date: string | undefined,
    @Query('status') status: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_LEAVE_REQUESTS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        targetUserId: targetUserId?.trim(),
        date: date?.trim(),
        status: status?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Post('leave-requests')
  @ApiOperation({ summary: 'Create leave request' })
  @ApiBody({ type: CreateLeaveRequestDto })
  @ApiResponse({ status: 201, description: 'Leave request created', type: TimeSuccessResponseDto })
  async createLeaveRequest(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateLeaveRequestDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_LEAVE_REQUEST, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Patch('leave-requests/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Approve or update leave request' })
  @ApiBody({ type: UpdateLeaveRequestDto })
  @ApiResponse({ status: 200, description: 'Leave request updated', type: TimeSuccessResponseDto })
  async updateLeaveRequest(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLeaveRequestDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.UPDATE_LEAVE_REQUEST, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Delete('leave-requests/:id')
  @ApiOperation({ summary: 'Delete leave request' })
  @ApiResponse({ status: 200, description: 'Leave request deleted', type: TimeSuccessResponseDto })
  async deleteLeaveRequest(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_LEAVE_REQUEST, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Get('holidays')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List holidays' })
  @ApiResponse({
    status: 200,
    description: 'Holiday collection',
    type: TimePaginatedResponseDto,
  })
  async listHolidays(
    @CurrentUser() user: IAuthUser,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_HOLIDAYS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        from: from?.trim(),
        to: to?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Post('holidays')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create holiday' })
  @ApiBody({ type: CreateHolidayDto })
  @ApiResponse({ status: 201, description: 'Holiday created', type: TimeSuccessResponseDto })
  async createHoliday(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateHolidayDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_HOLIDAY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Patch('holidays/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update holiday' })
  @ApiBody({ type: UpdateHolidayDto })
  @ApiResponse({ status: 200, description: 'Holiday updated', type: TimeSuccessResponseDto })
  async updateHoliday(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateHolidayDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.UPDATE_HOLIDAY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Delete('holidays/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete holiday' })
  @ApiResponse({ status: 200, description: 'Holiday deleted', type: TimeSuccessResponseDto })
  async deleteHoliday(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_HOLIDAY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Get('work-mode-policies')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List work mode policies' })
  @ApiResponse({
    status: 200,
    description: 'Work mode policy collection',
    type: TimePaginatedResponseDto,
  })
  async listWorkModePolicies(
    @CurrentUser() user: IAuthUser,
    @Query('userId') userIdFilter: string | undefined,
    @Query('teamId') teamId: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_WORK_MODE_POLICIES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        userIdFilter: userIdFilter?.trim(),
        teamId: teamId?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Post('work-mode-policies')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Create work mode policy' })
  @ApiBody({ type: CreateWorkModePolicyDto })
  @ApiResponse({ status: 201, description: 'Work mode policy created', type: TimeSuccessResponseDto })
  async createWorkModePolicy(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateWorkModePolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_WORK_MODE_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Patch('work-mode-policies/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Update work mode policy' })
  @ApiBody({ type: UpdateWorkModePolicyDto })
  @ApiResponse({ status: 200, description: 'Work mode policy updated', type: TimeSuccessResponseDto })
  async updateWorkModePolicy(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateWorkModePolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.UPDATE_WORK_MODE_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_LEAVE)
  @Delete('work-mode-policies/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Delete work mode policy' })
  @ApiResponse({ status: 200, description: 'Work mode policy deleted', type: TimeSuccessResponseDto })
  async deleteWorkModePolicy(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_WORK_MODE_POLICY, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_DISPUTES)
  @Get('disputes')
  @ApiOperation({ summary: 'List attendance disputes' })
  @ApiResponse({
    status: 200,
    description: 'Attendance dispute collection',
    type: TimePaginatedResponseDto,
  })
  async listAttendanceDisputes(
    @CurrentUser() user: IAuthUser,
    @Query('status') status: string | undefined,
    @Query('date') date: string | undefined,
    @Query('userId') userIdFilter: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_ATTENDANCE_DISPUTES, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        status: status?.trim(),
        date: date?.trim(),
        userIdFilter: userIdFilter?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_DISPUTES)
  @Post('disputes')
  @ApiOperation({ summary: 'Create attendance dispute' })
  @ApiBody({ type: CreateAttendanceDisputeDto })
  @ApiResponse({ status: 201, description: 'Attendance dispute created', type: TimeSuccessResponseDto })
  async createAttendanceDispute(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CreateAttendanceDisputeDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CREATE_ATTENDANCE_DISPUTE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_DISPUTES)
  @Patch('disputes/:id/review')
  @UseGuards(RolesGuard)
  @Roles(UserRole.MANAGER, UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Review attendance dispute' })
  @ApiBody({ type: ReviewAttendanceDisputeDto })
  @ApiResponse({ status: 200, description: 'Attendance dispute reviewed', type: TimeSuccessResponseDto })
  async reviewAttendanceDispute(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewAttendanceDisputeDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.REVIEW_ATTENDANCE_DISPUTE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_DISPUTES)
  @Delete('disputes/:id')
  @ApiOperation({ summary: 'Delete attendance dispute' })
  @ApiResponse({ status: 200, description: 'Attendance dispute deleted', type: TimeSuccessResponseDto })
  async deleteAttendanceDispute(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.DELETE_ATTENDANCE_DISPUTE, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Post('reconcile/offline')
  @ApiOperation({ summary: 'Reconcile offline agent session data' })
  @ApiBody({ type: ReconcileOfflineSessionDto })
  @ApiResponse({ status: 200, description: 'Offline sessions reconciled', type: TimeSuccessResponseDto })
  async reconcileOfflineSession(
    @CurrentUser() user: IAuthUser,
    @Body() dto: ReconcileOfflineSessionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.RECONCILE_OFFLINE_SESSION, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('reconcile/logs')
  @ApiOperation({ summary: 'List offline reconciliation logs' })
  @ApiResponse({
    status: 200,
    description: 'Reconciliation log collection',
    type: TimePaginatedResponseDto,
  })
  async listReconciliationLogs(
    @CurrentUser() user: IAuthUser,
    @Query('userId') userIdFilter: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.LIST_RECONCILIATION_LOGS, {
        userId: user.userId,
        orgId: user.orgId,
        authRole: user.role,
        userIdFilter: userIdFilter?.trim(),
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Post('break/start')
  @ApiOperation({ summary: 'Start break' })
  @ApiBody({ type: StartBreakDto })
  @ApiResponse({ status: 200, description: 'Break started', type: TimeSuccessResponseDto })
  async breakStart(
    @CurrentUser() user: IAuthUser,
    @Body() dto: StartBreakDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.BREAK_START, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Post('break/end')
  @ApiOperation({ summary: 'End break' })
  @ApiResponse({ status: 200, description: 'Break ended', type: TimeSuccessResponseDto })
  async breakEnd(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.BREAK_END, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task/:taskId/start')
  @ApiOperation({ summary: 'Start task timer (taskId in path)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        notes: { type: 'string', example: 'Continue backend API work' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Timer started', type: TimeSuccessResponseDto })
  async startTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Body() body: { notes?: string },
    @Req() req: { requestId?: string },
  ) {
    return this.startTaskTimer(user, taskId, body?.notes ?? null, req);
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task-timer/start')
  @ApiOperation({ summary: 'Start task timer (taskId in body)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['taskId'],
      properties: {
        taskId: { type: 'string', example: 'task-uuid' },
        notes: { type: 'string', example: 'Continue backend API work' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Timer started', type: TimeSuccessResponseDto })
  async startTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string; notes?: string },
    @Req() req: { requestId?: string },
  ) {
    if (!body?.taskId) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'taskId is required in body' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.startTaskTimer(user, body.taskId, body.notes ?? null, req);
  }

  private async startTaskTimer(
    user: IAuthUser,
    taskId: string,
    notes: string | null,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.START_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
          notes,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/start failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task/:taskId/pause')
  @ApiOperation({ summary: 'Pause task timer (taskId in path)' })
  @ApiResponse({ status: 200, description: 'Timer paused', type: TimeSuccessResponseDto })
  async pauseTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Req() req: { requestId?: string },
  ) {
    return this.pauseTaskTimer(user, taskId, req);
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task-timer/pause')
  @ApiOperation({ summary: 'Pause task timer (taskId in body)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['taskId'],
      properties: {
        taskId: { type: 'string', example: 'task-uuid' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Timer paused', type: TimeSuccessResponseDto })
  async pauseTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string },
    @Req() req: { requestId?: string },
  ) {
    if (!body?.taskId) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'taskId is required in body' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.pauseTaskTimer(user, body.taskId, req);
  }

  private async pauseTaskTimer(
    user: IAuthUser,
    taskId: string,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.PAUSE_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/pause failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task/:taskId/resume')
  @ApiOperation({ summary: 'Resume task timer (taskId in path)' })
  @ApiResponse({ status: 200, description: 'Timer resumed', type: TimeSuccessResponseDto })
  async resumeTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Req() req: { requestId?: string },
  ) {
    return this.resumeTaskTimer(user, taskId, req);
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task-timer/resume')
  @ApiOperation({ summary: 'Resume task timer (taskId in body)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['taskId'],
      properties: {
        taskId: { type: 'string', example: 'task-uuid' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Timer resumed', type: TimeSuccessResponseDto })
  async resumeTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string },
    @Req() req: { requestId?: string },
  ) {
    if (!body?.taskId) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'taskId is required in body' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.resumeTaskTimer(user, body.taskId, req);
  }

  private async resumeTaskTimer(
    user: IAuthUser,
    taskId: string,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.RESUME_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/resume failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task/:taskId/stop')
  @ApiOperation({ summary: 'Stop task timer (taskId in path)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        notes: { type: 'string', example: 'Finishing task update' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Timer stopped', type: TimeSuccessResponseDto })
  async stopTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Body() body: { notes?: string },
    @Req() req: { requestId?: string },
  ) {
    return this.stopTaskTimer(user, taskId, body?.notes ?? null, req);
  }

  @RequiresFeature(FeatureKey.CORE_PM)
  @Post('task-timer/stop')
  @ApiOperation({ summary: 'Stop task timer (taskId in body)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', example: 'task-uuid' },
        notes: { type: 'string', example: 'Finishing task update' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Timer stopped', type: TimeSuccessResponseDto })
  async stopTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId?: string; notes?: string },
    @Req() req: { requestId?: string },
  ) {
    return this.stopTaskTimer(
      user,
      body?.taskId ?? '',
      body?.notes ?? null,
      req,
    );
  }

  private async stopTaskTimer(
    user: IAuthUser,
    taskId: string,
    notes: string | null,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.STOP_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
          notes,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/stop failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('summary/today')
  @ApiOperation({
    summary: 'Today summary (total/active/idle hours, productivity)',
  })
  @ApiResponse({ status: 200, description: 'Today summary', type: TimeSuccessResponseDto })
  async getSummaryToday(
    @CurrentUser() user: IAuthUser,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.SUMMARY_TODAY, {
        userId: user.userId,
        orgId: user.orgId ?? '',
        timezone: timezone ?? 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('breaks')
  @ApiOperation({ summary: 'Break history for day or date range' })
  @ApiResponse({
    status: 200,
    description: 'Paginated break entries',
    schema: { $ref: getSchemaPath(TimePaginatedResponseDto) },
  })
  async getBreaks(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      date?: string;
      startDate?: string;
      endDate?: string;
      page?: string;
      limit?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const payload: Record<string, unknown> = {
      userId: user.userId,
      orgId: user.orgId ?? '',
      date: query.date || undefined,
      startDate: query.startDate || undefined,
      endDate: query.endDate || undefined,
      page: query.page != null ? Number(query.page) : undefined,
      limit: query.limit != null ? Number(query.limit) : undefined,
    };
    const result = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_BREAKS, payload),
    );
    const meta: IPaginationMeta = {
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: Math.ceil(result.total / result.limit),
      hasNext: result.page < Math.ceil(result.total / result.limit),
      hasPrev: result.page > 1,
    };
    return wrapResponse(result.data, meta, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('session/validate')
  @ApiOperation({ summary: 'Validate current session' })
  @ApiResponse({ status: 200, description: 'Session state', type: TimeSuccessResponseDto })
  async validateSession(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.VALIDATE_SESSION, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Post('session/correct')
  @ApiOperation({ summary: 'Correct session (manager)' })
  @ApiBody({ type: CorrectSessionDto })
  @ApiResponse({ status: 200, description: 'Corrected', type: TimeSuccessResponseDto })
  async correctSession(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CorrectSessionDto,
    @Query('sessionId') sessionId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CORRECT_SESSION, {
        userId: user.userId,
        orgId: user.orgId,
        sessionId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('timeline')
  @ApiOperation({ summary: 'Get timeline for a work session' })
  @ApiResponse({
    status: 200,
    description: 'workSession + items (work_session, break, task_session)',
    type: TimeSuccessResponseDto,
  })
  async getTimeline(
    @CurrentUser() user: IAuthUser,
    @Query() query: { workSessionId?: string; date?: string; timezone?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_TIMELINE, {
        userId: user.userId,
        orgId: user.orgId ?? '',
        workSessionId: query.workSessionId,
        date: query.date,
        timezone: query.timezone?.trim() || 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @RequiresFeature(FeatureKey.HR_ATTENDANCE)
  @Get('sessions')
  @ApiOperation({
    summary: 'Get sessions (paginated, supports multiple sessions per day)',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated session entries',
    schema: { $ref: getSchemaPath(TimePaginatedResponseDto) },
  })
  async getSessions(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      startDate?: string;
      endDate?: string;
      userId?: string;
      timezone?: string;
      page?: string;
      limit?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const canQueryOtherUsers = [UserRole.MANAGER, UserRole.ORG_ADMIN].includes(user.role);
    const requestedUserId = query.userId?.trim();
    const targetUserId = canQueryOtherUsers ? (requestedUserId || user.userId) : user.userId;
    const payload: Record<string, unknown> = {
      userId: targetUserId,
      orgId: user.orgId,
      from: query.startDate || undefined,
      to: query.endDate || undefined,
      timezone: query.timezone?.trim() || 'UTC',
      page: query.page != null ? Number(query.page) : undefined,
      limit: query.limit != null ? Number(query.limit) : undefined,
    };
    const result = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_SESSIONS, payload),
    );
    const meta: IPaginationMeta = {
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: Math.ceil(result.total / result.limit),
      hasNext: result.page < Math.ceil(result.total / result.limit),
      hasPrev: result.page > 1,
    };
    return wrapResponse(result.data, meta, this.reqId(req));
  }
}
