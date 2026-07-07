import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  ApiErrorEnvelopeDto,
  EntitlementErrorEnvelopeDto,
} from '../dto/api-envelope.dto';

const ENTITLEMENT_FORBIDDEN_DESCRIPTION =
  'Access denied. SaaS entitlement codes: `FEATURE_NOT_AVAILABLE`, `SUBSCRIPTION_INACTIVE`, ' +
  '`TENANT_SUSPENDED`, `SEAT_LIMIT_REACHED`, `MISSING_ORG_CONTEXT`. Role/ACL denials use `FORBIDDEN`.';

const ENTITLEMENT_EXAMPLES = {
  featureNotAvailable: {
    summary: 'Plan does not include the required feature',
    value: {
      success: false,
      error: {
        code: 'FEATURE_NOT_AVAILABLE',
        message: 'Your current plan does not include "monitor.agent".',
        feature: 'monitor.agent',
        upgradeUrl: 'https://portal.taskio.digital/billing/upgrade',
        request_id: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
      },
    },
  },
  subscriptionInactive: {
    summary: 'Subscription canceled or unpaid',
    value: {
      success: false,
      error: {
        code: 'SUBSCRIPTION_INACTIVE',
        message: 'Subscription is inactive. Please update your billing.',
        upgradeUrl: 'https://portal.taskio.digital/billing/upgrade',
        request_id: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
      },
    },
  },
  tenantSuspended: {
    summary: 'Workspace deactivated by platform admin',
    value: {
      success: false,
      error: {
        code: 'TENANT_SUSPENDED',
        message: 'This workspace has been deactivated. Contact Taskio support.',
        request_id: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
      },
    },
  },
  seatLimitReached: {
    summary: 'No seats available for new invites',
    value: {
      success: false,
      error: {
        code: 'SEAT_LIMIT_REACHED',
        message:
          'You have reached your seat limit. Upgrade your plan or purchase more seats.',
        upgradeUrl: 'https://portal.taskio.digital/billing/upgrade',
        request_id: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
      },
    },
  },
  roleForbidden: {
    summary: 'Authenticated but insufficient role or ACL',
    value: {
      success: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Insufficient permissions for this operation.',
        request_id: 'req_01J0Z8QH3KTV1S3G3K8V5Y2K9P',
      },
    },
  },
};

/** Documents SaaS entitlement and role-based 403 responses. Use on `@RequiresFeature` / `@RequiresSeat` controllers. */
export function ApiEntitlementForbiddenResponse() {
  return applyDecorators(
    ApiExtraModels(EntitlementErrorEnvelopeDto, ApiErrorEnvelopeDto),
    ApiForbiddenResponse({
      description: ENTITLEMENT_FORBIDDEN_DESCRIPTION,
      content: {
        'application/json': {
          schema: {
            oneOf: [
              { $ref: getSchemaPath(EntitlementErrorEnvelopeDto) },
              { $ref: getSchemaPath(ApiErrorEnvelopeDto) },
            ],
          },
          examples: ENTITLEMENT_EXAMPLES,
        },
      },
    }),
  );
}

/** Standard client/auth/validation errors for authenticated API routes. */
export function ApiStandardErrorResponses(options?: { includeNotFound?: boolean }) {
  const decorators = [
    ApiExtraModels(ApiErrorEnvelopeDto),
    ApiBadRequestResponse({
      description:
        'Invalid request payload or query (`VALIDATION_ERROR`). Check `error.details` for field-level issues.',
      type: ApiErrorEnvelopeDto,
    }),
    ApiUnauthorizedResponse({
      description:
        'Missing or invalid JWT (`UNAUTHORIZED`, `TOKEN_EXPIRED`, `TOKEN_REVOKED`).',
      type: ApiErrorEnvelopeDto,
    }),
  ];
  if (options?.includeNotFound !== false) {
    decorators.push(
      ApiNotFoundResponse({
        description: 'Resource not found (`NOT_FOUND`).',
        type: ApiErrorEnvelopeDto,
      }),
    );
  }
  return applyDecorators(...decorators);
}

/** Full error contract for entitlement-gated controllers. */
export function ApiGatedControllerErrors(options?: { includeNotFound?: boolean }) {
  return applyDecorators(
    ApiStandardErrorResponses(options),
    ApiEntitlementForbiddenResponse(),
  );
}
