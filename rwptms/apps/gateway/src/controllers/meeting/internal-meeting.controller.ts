import { timingSafeEqual } from 'crypto';
import {
  Body,
  Controller,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiHeader, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { TranscriptSegmentDto } from './dto/meeting-features.dto';

@ApiTags('Meetings — Internal')
@Controller({ path: 'internal/meetings', version: '1' })
export class InternalMeetingController {
  constructor(
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
    private readonly config: ConfigService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private readServiceKey(
    headerKey: string | undefined,
    authorization: string | undefined,
  ): string | undefined {
    if (headerKey?.trim()) return headerKey.trim();
    const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    return bearer || undefined;
  }

  private assertServiceKey(provided: string | undefined): string {
    const expected = this.config
      .get<string>('MEET_TRANSCRIPTION_SERVICE_KEY')
      ?.trim();
    if (!expected || !provided) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Invalid transcription service key',
      });
    }
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Invalid transcription service key',
      });
    }
    return provided;
  }

  @Post(':id/transcript-segments')
  @ApiOperation({
    summary: 'Ingest a caption segment from the STT worker',
    description:
      'Requires `MEET_TRANSCRIPTION_SERVICE_KEY` via `x-meet-transcription-key` or `Authorization: Bearer`. Final segments are persisted; interim segments are broadcast only.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiHeader({ name: 'x-meet-transcription-key', required: false })
  async ingestTranscriptSegment(
    @Param('id', ParseUUIDPipe) meetingId: string,
    @Body() body: TranscriptSegmentDto,
    @Headers('x-meet-transcription-key') headerKey: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const serviceKey = this.assertServiceKey(
      this.readServiceKey(headerKey, authorization),
    );
    const data = await firstValueFrom(
      this.meetingClient.send(NATS_PATTERNS.MEETING.TRANSCRIPT_INGEST, {
        meetingId,
        serviceKey,
        speakerIdentity: body.speakerIdentity,
        speakerName: body.speakerName,
        participantId: body.participantId,
        startMs: body.startMs,
        endMs: body.endMs,
        language: body.language,
        text: body.text,
        isFinal: body.isFinal,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
