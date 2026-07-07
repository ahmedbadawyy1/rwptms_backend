import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import {
  NATS_PATTERNS,
  PlatformRoles,
  PlatformRolesGuard,
  PlatformOperatorRole,
} from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';
import { PlatformAuditInterceptor, AuditPlatformAction } from '../../common/interceptors/platform-audit.interceptor';
import {
  CreateFeatureDto,
  CreatePlanDto,
  UpdatePlanDto,
  SetPlanFeaturesDto,
  SetPlanPricingDto,
  CreateOfferDto,
  UpdateOfferDto,
  UpsertFeatureOverrideDto,
  ListSubscriptionsQueryDto,
} from '../billing/dto';
import { PlanSubscriberListQueryDto } from './dto/platform-saas.dto';

type OrgSummary = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  isActive: boolean;
};

@ApiTags('Platform — Plan Builder')
@ApiBearerAuth('access-token')
@Controller({ path: 'platform', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
@UseInterceptors(PlatformAuditInterceptor)
export class PlatformPlanBuilderController {
  constructor(
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  private async enrichWithOrgs<T extends { orgId: string }>(
    rows: T[],
  ): Promise<Array<T & { orgName: string | null; orgSlug: string | null; orgIsActive: boolean | null }>> {
    const orgIds = [...new Set(rows.map((row) => row.orgId))];
    if (!orgIds.length) {
      return rows.map((row) => ({
        ...row,
        orgName: null,
        orgSlug: null,
        orgIsActive: null,
      }));
    }

    const orgs = (await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ORGS_BY_IDS, {
        orgIds,
        callerService: 'gateway',
      }),
    )) as OrgSummary[];

    const byId = new Map(orgs.map((org) => [org.id, org]));
    return rows.map((row) => {
      const org = byId.get(row.orgId);
      return {
        ...row,
        orgName: org?.name ?? null,
        orgSlug: org?.slug ?? null,
        orgIsActive: org?.isActive ?? null,
      };
    });
  }

  // ─── Features catalog ────────────────────────────────────────────────────

  @Get('features')
  @ApiOperation({ summary: 'List all gateable features' })
  @ApiOkResponse({ description: 'Active features in the entitlement catalog.' })
  async listFeatures(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_FEATURES, {}),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('features')
  @AuditPlatformAction('feature.create')
  @ApiOperation({ summary: 'Add a new feature to the catalog' })
  @ApiBody({ type: CreateFeatureDto })
  @ApiCreatedResponse({ description: 'Feature created.' })
  async createFeature(@Body() body: CreateFeatureDto, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_FEATURE, body),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  // ─── Plans ────────────────────────────────────────────────────────────────

  @Get('plans')
  @ApiOperation({ summary: 'List all plans (including hidden)' })
  @ApiOkResponse({ description: 'All plans with pricing and features.' })
  async listPlans(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_PLANS, { publicOnly: false }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('plans')
  @AuditPlatformAction('plan.create')
  @ApiOperation({ summary: 'Create a new plan' })
  @ApiBody({ type: CreatePlanDto })
  @ApiCreatedResponse({ description: 'Plan created.' })
  async createPlan(@Body() body: CreatePlanDto, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_PLAN, body),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('plans/:planId')
  @AuditPlatformAction('plan.update')
  @ApiOperation({ summary: 'Update plan metadata' })
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: UpdatePlanDto })
  @ApiOkResponse({ description: 'Plan updated.' })
  async updatePlan(
    @Param('planId') planId: string,
    @Body() body: UpdatePlanDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.UPDATE_PLAN, { planId, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Put('plans/:planId/features')
  @AuditPlatformAction('plan.features.set')
  @ApiOperation({ summary: 'Set included features for a plan' })
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: SetPlanFeaturesDto })
  @ApiOkResponse({ description: 'Features assigned.' })
  async setPlanFeatures(
    @Param('planId') planId: string,
    @Body() body: SetPlanFeaturesDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.SET_PLAN_FEATURES, { planId, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Put('plans/:planId/pricing')
  @AuditPlatformAction('plan.pricing.set')
  @ApiOperation({ summary: 'Set per-seat pricing for a plan' })
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: SetPlanPricingDto })
  @ApiOkResponse({ description: 'Pricing updated.' })
  async setPlanPricing(
    @Param('planId') planId: string,
    @Body() body: SetPlanPricingDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.SET_PLAN_PRICING, { planId, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('plans/:planId/publish')
  @HttpCode(HttpStatus.OK)
  @AuditPlatformAction('plan.publish')
  @ApiOperation({ summary: 'Publish plan to Stripe' })
  @ApiParam({ name: 'planId' })
  @ApiOkResponse({ description: 'Plan published to Stripe.' })
  async publishPlan(@Param('planId') planId: string, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.PUBLISH_PLAN, { planId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('plans/:planId/subscribers')
  @ApiOperation({
    summary: 'List organizations subscribed to a plan',
    description:
      'Returns orgs whose active subscription is on this plan. ' +
      'Enriched with org name and slug for the plan detail screen.',
  })
  @ApiParam({ name: 'planId' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  @ApiOkResponse({ description: 'Paginated subscribers for this plan.' })
  async listPlanSubscribers(
    @Param('planId') planId: string,
    @Query() query: PlanSubscriberListQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const billing = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_PLAN_SUBSCRIBERS, {
        planId,
        page: query.page ?? 1,
        limit: query.limit ?? 50,
        status: query.status,
      }),
    );
    const items = await this.enrichWithOrgs(
      (billing.items ?? []) as Array<{ orgId: string }>,
    );
    return wrapResponse({ ...billing, items }, undefined, req.requestId);
  }

  // ─── Offers ───────────────────────────────────────────────────────────────

  @Post('plans/:planId/offers')
  @AuditPlatformAction('plan.offer.create')
  @ApiOperation({ summary: 'Create an offer on a plan' })
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: CreateOfferDto })
  @ApiCreatedResponse({ description: 'Offer created.' })
  async createOffer(
    @Param('planId') planId: string,
    @Body() body: CreateOfferDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_OFFER, { planId, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('offers/:offerId')
  @AuditPlatformAction('plan.offer.update')
  @ApiOperation({ summary: 'Update or deactivate an offer' })
  @ApiParam({ name: 'offerId' })
  @ApiBody({ type: UpdateOfferDto })
  @ApiOkResponse({ description: 'Offer updated.' })
  async updateOffer(
    @Param('offerId') offerId: string,
    @Body() body: UpdateOfferDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.UPDATE_OFFER, { offerId, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  // ─── Subscriptions & overrides ────────────────────────────────────────────

  @Get('subscriptions')
  @ApiOperation({ summary: 'List all org subscriptions' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  @ApiOkResponse({ description: 'Paginated subscriptions.' })
  async listSubscriptions(@Query() query: ListSubscriptionsQueryDto, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_ALL_SUBSCRIPTIONS, query),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('tenants/:orgId/feature-overrides')
  @HttpCode(HttpStatus.OK)
  @AuditPlatformAction('tenant.feature-override.upsert')
  @ApiOperation({ summary: 'Set a per-org feature override (Enterprise deal)' })
  @ApiParam({ name: 'orgId' })
  @ApiBody({ type: UpsertFeatureOverrideDto })
  @ApiOkResponse({ description: 'Override saved.' })
  async upsertFeatureOverride(
    @Param('orgId') orgId: string,
    @Body() body: UpsertFeatureOverrideDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.UPSERT_FEATURE_OVERRIDE, { orgId, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('tenants/:orgId/feature-overrides')
  @ApiOperation({ summary: 'List per-org feature overrides' })
  @ApiParam({ name: 'orgId' })
  @ApiOkResponse({ description: 'Active and expired overrides.' })
  async listFeatureOverrides(@Param('orgId') orgId: string, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_FEATURE_OVERRIDES, { orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Delete('tenants/:orgId/feature-overrides/:featureKey')
  @AuditPlatformAction('tenant.feature-override.delete')
  @ApiOperation({ summary: 'Remove a per-org feature override' })
  @ApiParam({ name: 'orgId' })
  @ApiParam({ name: 'featureKey' })
  @ApiOkResponse({ description: 'Override removed.' })
  async deleteFeatureOverride(
    @Param('orgId') orgId: string,
    @Param('featureKey') featureKey: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.DELETE_FEATURE_OVERRIDE, {
        orgId,
        featureKey: decodeURIComponent(featureKey),
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}
