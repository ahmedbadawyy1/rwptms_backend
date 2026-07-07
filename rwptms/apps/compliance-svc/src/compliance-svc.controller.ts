import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ExportOrchestratorService } from './services/export-orchestrator.service';
import { DeleteSagaService } from './services/delete-saga.service';

@Controller()
export class ComplianceSvcController {
  constructor(
    private readonly exportOrchestrator: ExportOrchestratorService,
    private readonly deleteSaga: DeleteSagaService,
  ) {}

  @MessagePattern(NATS_PATTERNS.COMPLIANCE.REQUEST_EXPORT)
  async requestExport(@Payload() payload: { orgId: string; userId: string }) {
    const job = await this.exportOrchestrator.requestExport(payload.orgId, payload.userId);
    return {
      jobId: job.id,
      status: job.status,
      message: 'GDPR export queued — download link will be emailed when ready',
    };
  }

  @MessagePattern(NATS_PATTERNS.COMPLIANCE.REQUEST_DELETE)
  async requestDelete(
    @Payload() payload: { orgId: string; userId: string; confirm?: boolean },
  ) {
    const job = await this.deleteSaga.requestDelete(
      payload.orgId,
      payload.userId,
      payload.confirm === true,
    );
    return {
      jobId: job.id,
      status: job.status,
      message: job.result?.message ?? 'Deletion request submitted',
    };
  }

  @MessagePattern(NATS_PATTERNS.COMPLIANCE.GET_JOB)
  async getJob(@Payload() payload: { jobId: string; orgId: string }) {
    const job = await this.exportOrchestrator.getJob(payload.jobId, payload.orgId);
    if (!job) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Compliance job not found' });
    }
    return job;
  }

  @MessagePattern(NATS_PATTERNS.COMPLIANCE.APPROVE_DELETE)
  async approveDelete(
    @Payload() payload: { jobId: string; operatorId: string },
  ) {
    return this.deleteSaga.approveDelete(payload.jobId, payload.operatorId);
  }

  @MessagePattern(NATS_PATTERNS.COMPLIANCE.LIST_DELETION_REQUESTS)
  async listDeletionRequests(
    @Payload() payload: { page?: number; limit?: number; status?: string },
  ) {
    return this.deleteSaga.listDeletionRequests(
      payload.page ?? 1,
      payload.limit ?? 50,
      payload.status as Parameters<DeleteSagaService['listDeletionRequests']>[2],
    );
  }
}
