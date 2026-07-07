import { Injectable, Inject } from '@nestjs/common';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, rethrowRpcClientError } from '@rwptms/shared';
import { PlatformAuditService } from './platform-audit.service';
import { v4 as uuidv4 } from 'uuid';

interface AuthProvisionResult {
  userId: string;
  email: string;
  linkedExistingAccount?: boolean;
  tempPassword?: string;
}

@Injectable()
export class PlatformProvisionService {
  constructor(
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    private readonly auditService: PlatformAuditService,
  ) {}

  async provisionTenant(dto: {
    orgName: string;
    adminEmail: string;
    adminFirstName: string;
    adminLastName: string;
    timezone?: string;
    planSlug?: string;
    seats?: number;
    billingInterval?: string;
    sendInviteEmail?: boolean;
    operatorId: string;
    operatorEmail?: string;
  }) {
    const orgName = dto.orgName?.trim();
    if (!orgName || orgName.length < 2) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Organization name must be at least 2 characters',
      });
    }

    let authResult: AuthProvisionResult;
    try {
      authResult = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH_PROVISION.PROVISION_TENANT_ADMIN, {
          email: dto.adminEmail,
          firstName: dto.adminFirstName,
          lastName: dto.adminLastName,
        }),
      );
    } catch (err) {
      rethrowRpcClientError(err, {
        code: 'PROVISION_FAILED',
        message: 'Could not create or resolve the tenant admin account',
      });
    }

    const linked = authResult.linkedExistingAccount === true;
    const authUserId = authResult.userId;
    const membershipUserId = linked ? uuidv4() : authResult.userId;

    let userResult: {
      orgId: string;
      slug: string;
      workspaceUrl: string;
    };

    try {
      userResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.PROVISION_TENANT, {
          userId: membershipUserId,
          authUserId,
          email: authResult.email,
          firstName: dto.adminFirstName,
          lastName: dto.adminLastName,
          orgName,
          timezone: dto.timezone ?? 'UTC',
          linkedExistingAccount: linked,
          activateImmediately: linked,
        }),
      );
    } catch (err) {
      if (!linked) {
        await firstValueFrom(
          this.authClient.send(NATS_PATTERNS.AUTH_PROVISION.ROLLBACK_TENANT_ADMIN, {
            userId: authUserId,
          }),
        ).catch(() => undefined);
      }
      rethrowRpcClientError(err, {
        code: 'PROVISION_FAILED',
        message: 'Organization could not be created — no tenant was provisioned',
      });
    }

    let inviteToken: string | null = null;
    if (!linked) {
      try {
        const invite = await firstValueFrom(
          this.authClient.send(NATS_PATTERNS.AUTH_PROVISION.CREATE_TENANT_INVITE, {
            orgId: userResult.orgId,
            email: authResult.email,
            sendInviteEmail: dto.sendInviteEmail !== false,
          }),
        );
        inviteToken = (invite as { inviteToken?: string })?.inviteToken ?? null;
      } catch (err) {
        rethrowRpcClientError(err, {
          code: 'PROVISION_FAILED',
          message:
            'Tenant was created but the admin invitation could not be issued — contact support',
        });
      }
    }

    if (dto.planSlug && dto.planSlug !== 'free') {
      await firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.UPDATE_ORG_SUBSCRIPTION, {
          orgId: userResult.orgId,
          planSlug: dto.planSlug,
          seatsPurchased: dto.seats ?? 1,
          billingInterval: (dto.billingInterval ?? 'monthly') as 'monthly' | 'annual',
        }),
      ).catch(() => undefined);
    } else {
      await firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_FREE_SUBSCRIPTION, {
          orgId: userResult.orgId,
          billingEmail: dto.adminEmail,
        }),
      ).catch(() => undefined);
    }

    await this.auditService.log({
      operatorId: dto.operatorId,
      operatorEmail: dto.operatorEmail ?? '',
      action: 'tenant.provision',
      targetOrgId: userResult.orgId,
      resourceType: 'org',
      resourceId: userResult.orgId,
      newValues: {
        orgName,
        adminEmail: dto.adminEmail,
        planSlug: dto.planSlug ?? 'free',
        seats: dto.seats ?? 1,
        linkedExistingAccount: linked,
      },
    });

    return {
      orgId: userResult.orgId,
      slug: userResult.slug,
      workspaceUrl: userResult.workspaceUrl,
      adminUserId: membershipUserId,
      authUserId,
      adminEmail: authResult.email,
      inviteToken,
      linkedExistingAccount: linked,
      message: linked
        ? 'Tenant created. The admin can sign in with their existing password and select this workspace.'
        : inviteToken
          ? 'Tenant created. Send the invite link to the admin to complete setup.'
          : 'Tenant created. The admin must complete invite acceptance before signing in.',
    };
  }
}
