import {
  Body,
  Controller,
  ForbiddenException,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  CurrentUser,
  EntitlementGuard,
  FeatureKey,
  NATS_PATTERNS,
  RequiresFeature,
  UserRole,
  type IAuthUser,
} from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ReportSuccessResponseDto } from '../report/dto';
import { GenerateStandupDto } from './dto/insights.dto';

@ApiTags('Insights')
@ApiBearerAuth('access-token')
@Controller({ path: 'insights', version: '1' })
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.REPORTS_PRODUCTIVITY)
export class InsightsController {
  constructor(
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post('standup/generate')
  @ApiOperation({
    summary: 'Generate on-demand standup summary',
    description:
      'Creates a standup summary from report/task signals. Uses LLM when OPENAI_API_KEY is configured, otherwise rule-based fallback.',
  })
  @ApiBody({ type: GenerateStandupDto })
  @ApiResponse({
    status: 200,
    description: 'Generated standup summary',
    type: ReportSuccessResponseDto,
  })
  async generateStandup(
    @CurrentUser() user: IAuthUser,
    @Body() body: GenerateStandupDto,
    @Req() req: { requestId?: string },
  ) {
    const targetUserId = body.targetUserId?.trim() || user.userId;
    if (targetUserId !== user.userId) {
      const elevated = [
        UserRole.MANAGER,
        UserRole.ORG_ADMIN,
        UserRole.SUPER_ADMIN,
      ].includes(user.role as UserRole);
      if (!elevated) {
        throw new ForbiddenException(
          'Only managers and admins can generate standups for other users',
        );
      }
    }

    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.GENERATE_STANDUP_SUMMARY, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId,
        date: body.date,
        timezone: body.timezone,
      }),
    );

    return wrapResponse(data, undefined, this.reqId(req));
  }
}
