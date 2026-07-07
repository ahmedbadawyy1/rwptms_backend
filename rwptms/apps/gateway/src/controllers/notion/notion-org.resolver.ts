import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';

@Injectable()
export class NotionOrgResolver {
  constructor(@Inject('USER_SERVICE') private readonly userClient: ClientProxy) {}

  async resolveOrgId(user: IAuthUser): Promise<string> {
    let orgId = user.orgId ?? '';
    if (!orgId) {
      const orgResult = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.GET_ORG_ID_FOR_USER, {
          userId: user.userId,
        }),
      );
      orgId = (orgResult as { orgId?: string | null })?.orgId ?? '';
    }
    if (!orgId) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Organization not found for user' });
    }
    return orgId;
  }
}
