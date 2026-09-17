import {
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  NATS_PATTERNS,
  CurrentUser,
  Roles,
  RolesGuard,
  UserRole,
  type IAuthUser,
  RequiresFeature,
  EntitlementGuard,
  FeatureKey,
} from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { PatchOrgMeetPolicyDto } from './dto/meet-hub.dto';

@ApiTags('Meetings — Admin')
@ApiBearerAuth('access-token')
@ApiEntitlementForbiddenResponse()
@Controller({ path: 'admin/meet', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard, RolesGuard)
@RequiresFeature(FeatureKey.COLLAB_MEETINGS)
export class MeetAdminController {
  constructor(
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('policy')
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Get organization Meet policy',
    description:
      'Returns stored org policy and effective flags (intersection with plan entitlements).',
  })
  @ApiOkResponse({ description: '{ policy, effectivePolicy }' })
  async getPolicy(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.GET_ORG_MEET_POLICY, {
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('policy')
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Update organization Meet policy',
    description: 'Org admin can lock/open instant meet, guest join, open links, and sub-features.',
  })
  async patchPolicy(
    @CurrentUser() user: IAuthUser,
    @Body() body: PatchOrgMeetPolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.PATCH_ORG_MEET_POLICY, {
        orgId: user.orgId,
        patch: body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
