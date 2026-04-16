import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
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
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { AdminPaginatedResponseDto, AdminSuccessResponseDto } from './dto';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Super Admin')
@ApiBearerAuth('access-token')
@ApiExtraModels(AdminSuccessResponseDto, AdminPaginatedResponseDto)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'super-admin', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class SuperAdminController {
  constructor(
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('orgs')
  @ApiOperation({ summary: 'List all orgs' })
  @ApiResponse({
    status: 200,
    description: 'Paginated orgs',
    schema: { $ref: getSchemaPath(AdminPaginatedResponseDto) },
  })
  async listOrgs(
    @CurrentUser() user: IAuthUser,
    @Query() query: { page?: number; limit?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_ORGS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('orgs/:orgId/plan')
  @ApiOperation({ summary: 'Update org plan' })
  @ApiResponse({ status: 200, description: 'Updated', type: AdminSuccessResponseDto })
  async updateOrgPlan(
    @CurrentUser() user: IAuthUser,
    @Param('orgId') targetOrgId: string,
    @Body() body: { plan?: string; maxUsers?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_PLAN, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        targetOrgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('stats')
  @ApiOperation({ summary: 'System stats' })
  @ApiResponse({ status: 200, description: 'System stats', type: AdminSuccessResponseDto })
  async systemStats(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.SYSTEM_STATS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('agent-versions')
  @ApiOperation({ summary: 'Publish agent version' })
  @ApiResponse({ status: 200, description: 'Published', type: AdminSuccessResponseDto })
  async publishAgentVersion(
    @CurrentUser() user: IAuthUser,
    @Body() body: { version: string; releaseNotes?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.PUBLISH_AGENT_VERSION, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
