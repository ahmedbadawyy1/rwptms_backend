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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS, CurrentUser, Roles, RolesGuard, UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  CreateFeatureDto,
  CreatePlanDto,
  UpdatePlanDto,
  SetPlanFeaturesDto,
  SetPlanPricingDto,
  CreateOfferDto,
  UpdateOfferDto,
  OverrideOrgSubscriptionDto,
  UpsertFeatureOverrideDto,
  ListSubscriptionsQueryDto,
  BillingFeatureCollectionResponseDto,
  BillingFeatureResponseDto,
  BillingPlansAdminCollectionResponseDto,
  BillingPlanResponseDto,
  BillingOkResponseDto,
  BillingOfferResponseDto,
  BillingSubscriptionsListResponseDto,
  BillingEntitlementsResponseDto,
  BillingSubscriptionResponseDto,
  BillingFeatureOverrideCollectionResponseDto,
} from '../billing/dto';

@ApiTags('Plan Builder (Super Admin)')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  BillingFeatureCollectionResponseDto,
  BillingFeatureResponseDto,
  BillingPlansAdminCollectionResponseDto,
  BillingPlanResponseDto,
  BillingOkResponseDto,
  BillingOfferResponseDto,
  BillingSubscriptionsListResponseDto,
  BillingEntitlementsResponseDto,
  BillingSubscriptionResponseDto,
  BillingFeatureOverrideCollectionResponseDto,
)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'super-admin', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class PlanBuilderController {
  constructor(
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
  ) {}

  // ─── Features catalog ────────────────────────────────────────────────────

  @Get('features')
  @ApiOperation({ summary: 'List all gateable features' })
  @ApiOkResponse({
    description: 'Active features in the entitlement catalog.',
    type: BillingFeatureCollectionResponseDto,
  })
  async listFeatures(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_FEATURES, {}),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('features')
  @ApiOperation({ summary: 'Add a new feature to the catalog' })
  @ApiBody({ type: CreateFeatureDto })
  @ApiCreatedResponse({
    description: 'Feature created.',
    type: BillingFeatureResponseDto,
  })
  async createFeature(
    @Body() body: CreateFeatureDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_FEATURE, body),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  // ─── Plans ────────────────────────────────────────────────────────────────

  @Get('plans')
  @ApiOperation({ summary: 'List all plans (including hidden)' })
  @ApiOkResponse({
    description: 'All active plans with pricing, features, and public offers.',
    type: BillingPlansAdminCollectionResponseDto,
  })
  async listPlans(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_PLANS, { publicOnly: false }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('plans')
  @ApiOperation({ summary: 'Create a new plan' })
  @ApiBody({ type: CreatePlanDto })
  @ApiCreatedResponse({
    description: 'Plan created (not yet published to Stripe).',
    type: BillingPlanResponseDto,
  })
  async createPlan(
    @Body() body: CreatePlanDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_PLAN, body),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('plans/:planId')
  @ApiOperation({ summary: 'Update plan metadata' })
  @ApiParam({ name: 'planId', example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @ApiBody({ type: UpdatePlanDto })
  @ApiOkResponse({
    description: 'Plan updated.',
    type: BillingPlanResponseDto,
  })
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
  @ApiOperation({ summary: 'Set included features for a plan' })
  @ApiParam({ name: 'planId', example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @ApiBody({ type: SetPlanFeaturesDto })
  @ApiOkResponse({
    description: 'Features assigned.',
    type: BillingOkResponseDto,
  })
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
  @ApiOperation({ summary: 'Set monthly and annual per-seat pricing for a plan' })
  @ApiParam({ name: 'planId', example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @ApiBody({ type: SetPlanPricingDto })
  @ApiOkResponse({
    description: 'Pricing updated.',
    type: BillingOkResponseDto,
  })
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
  @ApiOperation({
    summary: 'Publish plan to Stripe (create Products and Prices)',
    description: 'Creates or updates Stripe Product and Price objects for each pricing interval.',
  })
  @ApiParam({ name: 'planId', example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @ApiOkResponse({
    description: 'Plan published to Stripe.',
    type: BillingOkResponseDto,
  })
  async publishPlan(
    @Param('planId') planId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.PUBLISH_PLAN, { planId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  // ─── Offers ───────────────────────────────────────────────────────────────

  @Post('plans/:planId/offers')
  @ApiOperation({ summary: 'Create an offer on a plan' })
  @ApiParam({ name: 'planId', example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  @ApiBody({ type: CreateOfferDto })
  @ApiCreatedResponse({
    description: 'Offer created (and published to Stripe when configured).',
    type: BillingOfferResponseDto,
  })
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
  @ApiOperation({ summary: 'Update or deactivate an offer' })
  @ApiParam({ name: 'offerId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiBody({ type: UpdateOfferDto })
  @ApiOkResponse({
    description: 'Offer updated.',
    type: BillingOfferResponseDto,
  })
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

  // ─── Enterprise overrides ─────────────────────────────────────────────────

  @Get('subscriptions')
  @ApiOperation({ summary: 'List all org subscriptions (Taskio admin portal)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 50 })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'],
  })
  @ApiOkResponse({
    description: 'Paginated subscription list across all tenants.',
    type: BillingSubscriptionsListResponseDto,
  })
  async listSubscriptions(
    @Query() query: ListSubscriptionsQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_ALL_SUBSCRIPTIONS, query),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('orgs/:orgId/entitlements')
  @ApiOperation({ summary: 'Get resolved entitlements for an org' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiOkResponse({
    description: 'Merged plan features and enterprise overrides.',
    type: BillingEntitlementsResponseDto,
  })
  async getOrgEntitlements(
    @Param('orgId') orgId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS, { orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('orgs/:orgId/subscription')
  @ApiOperation({ summary: 'Get raw subscription record for an org' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiOkResponse({
    description: 'Raw org_subscriptions row, or free-plan entitlements if none exists.',
    type: BillingSubscriptionResponseDto,
  })
  async getOrgSubscription(
    @Param('orgId') orgId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.GET_SUBSCRIPTION, { orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('orgs/:orgId/subscription')
  @ApiOperation({ summary: 'Manual override: custom price, plan, seats for Enterprise' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiBody({ type: OverrideOrgSubscriptionDto })
  @ApiOkResponse({
    description: 'Subscription override applied.',
    type: BillingSubscriptionResponseDto,
  })
  async overrideSubscription(
    @Param('orgId') orgId: string,
    @Body() body: OverrideOrgSubscriptionDto,
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.UPDATE_ORG_SUBSCRIPTION, {
        orgId,
        updatedBy: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('orgs/:orgId/feature-overrides')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set a per-org feature override (Enterprise sales deal)' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiBody({ type: UpsertFeatureOverrideDto })
  @ApiOkResponse({
    description: 'Override saved.',
    type: BillingOkResponseDto,
  })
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

  @Get('orgs/:orgId/feature-overrides')
  @ApiOperation({ summary: 'List per-org feature overrides' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiOkResponse({
    description: 'Active and expired enterprise feature overrides.',
    type: BillingFeatureOverrideCollectionResponseDto,
  })
  async listFeatureOverrides(
    @Param('orgId') orgId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_FEATURE_OVERRIDES, { orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Delete('orgs/:orgId/feature-overrides/:featureKey')
  @ApiOperation({ summary: 'Remove a per-org feature override' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiParam({ name: 'featureKey', example: 'monitor.agent' })
  @ApiOkResponse({
    description: 'Override removed.',
    type: BillingOkResponseDto,
  })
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
