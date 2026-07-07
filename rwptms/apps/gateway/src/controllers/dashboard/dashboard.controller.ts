import {
  Controller,
  Get,
  Inject,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiGatedControllerErrors } from '../../common/swagger/api-error.decorators';

@ApiTags('Dashboard')
@ApiBearerAuth('access-token')
@ApiGatedControllerErrors()
@Controller({ path: 'dashboard', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY)
export class DashboardController {
  constructor(
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('employee')
  @ApiOperation({
    summary:
      'Employee home: today productivity, idle/active seconds, tasks done, 7-day productivity series',
  })
  @ApiResponse({ status: 200, description: 'EmployeeDashboardSummary' })
  async employeeDashboard(
    @CurrentUser() user: IAuthUser,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.EMPLOYEE_DASHBOARD, {
        userId: user.userId,
        orgId: user.orgId,
        timezone: timezone ?? 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
