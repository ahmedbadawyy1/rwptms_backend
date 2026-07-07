import { Body, Controller, Get, Inject, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  CurrentUser,
  NATS_PATTERNS,
  Roles,
  RolesGuard,
  UserRole,
  RequiresFeature,
  EntitlementGuard,
  FeatureKey,
  AuditAction,
} from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  CustomDomainResponseDto,
  GdprDeleteRequestDto,
  GdprDeleteResponseDto,
  GdprExportResponseDto,
  SsoConfigResponseDto,
} from './dto/compliance.dto';

@ApiTags('Compliance')
@ApiExtraModels(GdprExportResponseDto, GdprDeleteResponseDto)
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'compliance', version: '1' })
export class ComplianceController {
  constructor(
    @Inject('COMPLIANCE_SERVICE') private readonly complianceClient: ClientProxy,
  ) {}

  @Post('gdpr/export')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @AuditAction('gdpr.export_requested', 'compliance')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Request GDPR data export',
    description:
      'Queues a full organization data export (GDPR Article 15). ' +
      'Orchestrator collects data from user, project, and task services.',
  })
  @ApiOkResponse({ description: 'Export job queued.', type: GdprExportResponseDto })
  async requestExport(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.complianceClient.send(NATS_PATTERNS.COMPLIANCE.REQUEST_EXPORT, {
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('gdpr/delete')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @AuditAction('gdpr.delete_requested', 'compliance')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Request GDPR org deletion',
    description:
      'Submits deletion request for platform operator approval. Blocked when legal_hold is active.',
  })
  @ApiBody({ type: GdprDeleteRequestDto })
  @ApiOkResponse({ description: 'Deletion request submitted.', type: GdprDeleteResponseDto })
  async requestDelete(
    @CurrentUser() user: IAuthUser,
    @Body() body: GdprDeleteRequestDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.complianceClient.send(NATS_PATTERNS.COMPLIANCE.REQUEST_DELETE, {
        orgId: user.orgId,
        userId: user.userId,
        confirm: body.confirm,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}

@ApiTags('Enterprise')
@ApiExtraModels(SsoConfigResponseDto, CustomDomainResponseDto)
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'enterprise', version: '1' })
export class EnterpriseController {
  constructor(
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  @Get('sso/config')
  @UseGuards(JwtAuthGuard, RolesGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_SSO)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'SSO / OIDC configuration status' })
  @ApiOkResponse({ description: 'SSO configuration.', type: SsoConfigResponseDto })
  async ssoConfig(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.GET_IDP, { orgId: user.orgId }),
    ).catch(() => ({
      enabled: false,
      protocol: null,
      message: 'SSO not configured — contact sales to enable Enterprise SSO',
    }));
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('custom-domain')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Custom domain status' })
  @ApiOkResponse({ description: 'Custom domain configuration.', type: CustomDomainResponseDto })
  async customDomain(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ORG_BY_ID, {
        orgId: user.orgId,
        callerService: 'gateway',
      }),
    ).catch(() => null);
    return wrapResponse(
      {
        customDomain: data?.customDomain ?? null,
        status: data?.customDomain ? 'active' : 'not_configured',
      },
      undefined,
      req.requestId,
    );
  }
}
