import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { CollabService } from './services/collab.service';

@Controller()
export class CollabSvcController {
  constructor(private readonly collabService: CollabService) {}

  @MessagePattern(NATS_PATTERNS.COLLAB.WHITEBOARD_CREATE)
  createWhiteboard(
    @Payload()
    p: { meetingId: string; organizationId: string; createdBy: string },
  ) {
    return this.collabService.createWhiteboard(p);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.WHITEBOARD_GET)
  getWhiteboard(
    @Payload() p: { whiteboardId: string; organizationId: string },
  ) {
    return this.collabService.getWhiteboard(p);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.WHITEBOARD_SNAPSHOT)
  async snapshot(
    @Payload() p: { whiteboardId: string; snapshotJson: string },
  ) {
    await this.collabService.saveWhiteboardSnapshot(
      p.whiteboardId,
      p.snapshotJson,
    );
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.LIVE_DOC_TOKEN)
  liveDocToken(
    @Payload()
    p: { meetingId: string; organizationId: string; createdBy?: string },
  ) {
    return this.collabService.ensureLiveDoc(p);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.LIVE_DOC_GET)
  liveDocGet(
    @Payload()
    p: { meetingId: string; organizationId: string; format?: string },
  ) {
    return this.collabService.getLiveDoc(p);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.LIVE_DOC_DISCARD)
  liveDocDiscard(
    @Payload() p: { meetingId: string; organizationId: string },
  ) {
    return this.collabService.discardLiveDoc(p);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.PURGE_MEETING)
  purgeMeeting(
    @Payload() p: { meetingId: string; organizationId: string },
  ) {
    return this.collabService.purgeMeeting(p);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.EXPORT_ORG_DATA)
  async exportOrgData(
    @Payload() payload: { orgId: string; callerService?: string },
  ) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    return this.collabService.exportOrgData(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.COLLAB.DELETE_ORG_DATA)
  async deleteOrgData(
    @Payload() payload: { orgId: string; callerService?: string },
  ) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    return this.collabService.deleteOrgData(payload.orgId);
  }
}
