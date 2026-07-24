import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS, CurrentUser, Roles, RolesGuard, UserRole, AuditAction } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  ValidateCouponDto,
  CreateCheckoutDto,
  CreatePortalSessionDto,
  ScheduleDowngradeDto,
  BillingPlansCollectionResponseDto,
  BillingCouponValidationResponseDto,
  BillingEntitlementsResponseDto,
  BillingSeatUsageResponseDto,
  BillingStripeUrlResponseDto,
  BillingUsageResponseDto,
  BillingInvoicesResponseDto,
  BillingSubscriptionResponseDto,
} from './dto';

@ApiTags('Billing')
@ApiExtraModels(
  BillingPlansCollectionResponseDto,
  BillingCouponValidationResponseDto,
  BillingEntitlementsResponseDto,
  BillingSeatUsageResponseDto,
  BillingStripeUrlResponseDto,
  BillingUsageResponseDto,
  BillingInvoicesResponseDto,
  BillingSubscriptionResponseDto,
)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'billing', version: '1' })
export class BillingController {
  constructor(
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  @Get('plans')
  @ApiOperation({
    summary: 'List public plans with pricing and features',
    description:
      'Returns all active, publicly visible subscription plans. No authentication required. ' +
      'Use this on the pricing page before signup or upgrade.',
  })
  @ApiOkResponse({
    description: 'Public plan catalog with per-seat pricing and included features.',
    type: BillingPlansCollectionResponseDto,
  })
  async listPlans(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_PLANS, { publicOnly: true }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('offers/validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Validate a coupon code',
    description:
      'Checks whether a coupon is active, within validity dates, and applicable to the given plan. ' +
      'Returns `{ valid: false, offer: null }` for invalid codes (not an error).',
  })
  @ApiBody({ type: ValidateCouponDto })
  @ApiOkResponse({
    description: 'Coupon validation result with offer preview when valid.',
    type: BillingCouponValidationResponseDto,
  })
  async validateCoupon(
    @Body() body: ValidateCouponDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.VALIDATE_COUPON, body),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('subscription')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get current subscription and entitlements',
    description:
      'Returns resolved entitlements for the authenticated org: plan, status, seat counts, ' +
      'billing interval, and the merged feature list (plan features + enterprise overrides).',
  })
  @ApiOkResponse({
    description: 'Org entitlements and subscription summary.',
    type: BillingEntitlementsResponseDto,
  })
  async getSubscription(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS, { orgId: user.orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('usage')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get org usage and quotas',
    description:
      'Returns a real-time snapshot of consumption vs plan limits for the authenticated organization. ' +
      'Includes seat count, project count, storage pool (bytes), and metered features (e.g. meeting hours, screenshots). ' +
      'Use this on billing/settings dashboards and to show upgrade prompts before hard limits are hit. ' +
      'When a limit is exceeded, gated API calls return `403` with `QUOTA_EXCEEDED` or related codes.',
  })
  @ApiOkResponse({
    description: 'Usage metrics keyed by resource type and feature key.',
    type: BillingUsageResponseDto,
  })
  async getUsage(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.GET_USAGE, { orgId: user.orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('invoices')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List Stripe invoices for the org',
    description:
      'Returns paginated invoice history from Stripe for the org’s billing customer. ' +
      'Each item includes amount, status, billing period, and links to PDF/hosted invoice pages. ' +
      'Requires an active Stripe customer (created on first successful checkout).',
  })
  @ApiOkResponse({
    description: 'Stripe invoice list for the organization.',
    type: BillingInvoicesResponseDto,
  })
  async listInvoices(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_INVOICES, { orgId: user.orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('downgrade')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Schedule plan downgrade at end of billing period',
    description:
      'Schedules a subscription downgrade via Stripe so the org keeps current plan benefits until ' +
      '`currentPeriodEnd`. The target plan must be lower tier than the current plan. ' +
      'Returns updated subscription/entitlement summary. Use `GET /v1/billing/subscription` to verify pending plan.',
  })
  @ApiBody({ type: ScheduleDowngradeDto })
  @ApiOkResponse({
    description: 'Downgrade scheduled; subscription reflects pending plan change.',
    type: BillingSubscriptionResponseDto,
  })
  async scheduleDowngrade(
    @CurrentUser() user: IAuthUser,
    @Body() body: ScheduleDowngradeDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.SCHEDULE_DOWNGRADE, {
        orgId: user.orgId,
        planSlug: body.planSlug,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Create Stripe Checkout session',
    description:
      'Creates a Stripe Checkout session for upgrading or changing plan/seats. ' +
      'Redirect the user to the returned `url`. Requires Stripe to be configured on the server.',
  })
  @ApiBody({ type: CreateCheckoutDto })
  @ApiCreatedResponse({
    description: 'Stripe Checkout session URL.',
    type: BillingStripeUrlResponseDto,
  })
  @AuditAction('billing.checkout_started', 'billing')
  async createCheckout(
    @CurrentUser() user: IAuthUser,
    @Body() body: CreateCheckoutDto,
    @Req() req: { requestId?: string },
  ) {
    const appUrl = process.env.PUBLIC_APP_URL ?? 'https://portal.taskio.digital';
    let billingEmail: string | undefined;
    try {
      const me = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ME, {
          userId: user.userId,
          orgId: user.orgId,
        }),
      );
      billingEmail =
        typeof me?.email === 'string' && me.email.length > 0 ? me.email : undefined;
    } catch {
      // Fall back to org subscription billingEmail inside billing-svc
    }
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_CHECKOUT_SESSION, {
        orgId: user.orgId,
        ...body,
        billingEmail,
        successUrl: `${appUrl}/billing/success`,
        cancelUrl: `${appUrl}/billing/cancel`,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('portal')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Open Stripe Customer Portal',
    description:
      'Creates a Stripe Billing Portal session so org admins can manage payment methods, ' +
      'invoices, and cancellation. Requires an existing Stripe customer.',
  })
  @ApiBody({ type: CreatePortalSessionDto })
  @ApiCreatedResponse({
    description: 'Stripe Customer Portal session URL.',
    type: BillingStripeUrlResponseDto,
  })
  async createPortal(
    @CurrentUser() user: IAuthUser,
    @Body() body: CreatePortalSessionDto,
    @Req() req: { requestId?: string },
  ) {
    const appUrl = process.env.PUBLIC_APP_URL ?? 'https://portal.taskio.digital';
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_PORTAL_SESSION, {
        orgId: user.orgId,
        returnUrl: body.returnUrl ?? appUrl,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}
