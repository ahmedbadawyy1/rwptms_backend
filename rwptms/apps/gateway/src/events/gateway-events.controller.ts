import { Controller, Logger } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { EntitlementGuard } from '@rwptms/shared';
import { SearchIndexService } from '../services/search-index.service';

/**
 * Listens for NATS events that require the gateway's in-memory caches to be cleared.
 * This controller is registered as a NATS microservice listener on the gateway's
 * hybrid app connection (see app-bootstrap.ts → connectMicroservice).
 */
@Controller()
export class GatewayEventsController {
  private readonly logger = new Logger(GatewayEventsController.name);

  constructor(private readonly searchIndex: SearchIndexService) {}

  /** Emitted by billing-svc whenever a subscription changes (checkout, update, cancel). */
  @EventPattern('entitlements.invalidate')
  onEntitlementsInvalidate(@Payload() payload: { orgId?: string }): void {
    const orgId = payload?.orgId?.trim();
    if (!orgId) return;
    EntitlementGuard.invalidateCache(orgId);
    this.logger.debug(`Invalidated entitlement cache for org ${orgId}`);
  }

  /** Org deactivated — invalidate both entitlement and tenant-active caches. */
  @EventPattern('org.deactivated')
  onOrgDeactivated(@Payload() payload: { orgId?: string }): void {
    const orgId = payload?.orgId?.trim();
    if (!orgId) return;
    EntitlementGuard.invalidateCache(orgId);
    this.logger.debug(`Invalidated caches for deactivated org ${orgId}`);
  }

  /** Org reactivated — clear stale negative cache. */
  @EventPattern('org.activated')
  onOrgActivated(@Payload() payload: { orgId?: string }): void {
    const orgId = payload?.orgId?.trim();
    if (!orgId) return;
    EntitlementGuard.invalidateCache(orgId);
  }

  @EventPattern('task.created')
  onTaskCreated(
    @Payload()
    payload: {
      taskId?: string;
      orgId?: string;
      projectId?: string;
      title?: string;
      key?: string;
    },
  ): void {
    if (!payload.taskId || !payload.orgId) return;
    void this.searchIndex.upsert('tasks', {
      id: payload.taskId,
      orgId: payload.orgId,
      type: 'task',
      title: payload.title ?? payload.key ?? payload.taskId,
      subtitle: payload.key,
      projectId: payload.projectId,
    });
  }

  @EventPattern('task.updated')
  onTaskUpdated(
    @Payload()
    payload: {
      taskId?: string;
      orgId?: string;
      projectId?: string;
      title?: string;
      key?: string;
    },
  ): void {
    this.onTaskCreated(payload);
  }

  @EventPattern('project.updated')
  onProjectUpdated(
    @Payload()
    payload: { projectId?: string; orgId?: string; name?: string },
  ): void {
    if (!payload.projectId || !payload.orgId) return;
    void this.searchIndex.upsert('projects', {
      id: payload.projectId,
      orgId: payload.orgId,
      type: 'project',
      title: payload.name ?? payload.projectId,
    });
  }
}
