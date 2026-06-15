import {
  Controller,
  Get,
  Inject,
  Param,
  Req,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import { NotionPublicPageResponseDto } from './dto';

@ApiTags('Notion — Public')
@Controller({ path: 'public/notion/pages', version: '1' })
export class NotionPublicPageController {
  constructor(
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get(':shareToken')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({
    summary: 'Read shared page (no auth)',
    description:
      'Public read-only access via share token. Returns sanitized page + block tree ' +
      '(no owner/org ids). Rate limited to 60 requests per minute per IP.',
  })
  @ApiParam({
    name: 'shareToken',
    example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5e',
    description: 'Token from POST /v1/notion/pages/:id/share',
  })
  @ApiResponse({ status: 200, type: NotionPublicPageResponseDto })
  @ApiNotFoundResponse({
    description: 'Invalid, disabled, or expired share token',
    type: ApiErrorEnvelopeDto,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  async getPublic(
    @Param('shareToken') shareToken: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.notionClient.send(NATS_PATTERNS.NOTION.PAGE_PUBLIC_GET, {
        shareToken,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
