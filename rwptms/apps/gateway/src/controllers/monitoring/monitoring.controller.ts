import {
  BadRequestException,
  Controller,
  Get,
  Inject,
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
import { CurrentUser, Roles, RolesGuard, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiGatedControllerErrors } from '../../common/swagger/api-error.decorators';

/**
 * Alias routes expected by some frontends (e.g. GET /v1/monitoring/policy/me).
 * Mirrors {@link AdminController#getPolicy}.
 */
@ApiTags('Monitoring')
@ApiBearerAuth('access-token')
@ApiGatedControllerErrors()
@Controller({ path: 'monitoring', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.MONITOR_AGENT)
export class MonitoringController {
  constructor(
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private ensureOrgId(user: IAuthUser): string {
    const orgId = user.orgId?.trim();
    if (!orgId) {
      throw new BadRequestException({
        code: 'INVALID_ORG_ID',
        message: 'Missing organization id in authenticated user context',
      });
    }
    return orgId;
  }

  @Get('policy/me')
  @UseGuards(RolesGuard)
  /** Same payload as GET /v1/admin/policy; any org member may read. */
  @Roles(UserRole.EMPLOYEE)
  @ApiOperation({
    summary: 'Get org monitoring policy (alias for /v1/admin/policy)',
  })
  @ApiResponse({ status: 200, description: 'Policy' })
  async getPolicyMe(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const orgId = this.ensureOrgId(user);
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.GET_POLICY, {
        userId: user.userId,
        orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
