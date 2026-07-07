import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { SavedView } from './entities/saved-view.entity';
import { DashboardWidget } from './entities/dashboard-widget.entity';

@Controller()
export class ReportViewsController {
  constructor(
    @InjectRepository(SavedView)
    private readonly viewRepo: Repository<SavedView>,
    @InjectRepository(DashboardWidget)
    private readonly widgetRepo: Repository<DashboardWidget>,
  ) {}

  @MessagePattern(NATS_PATTERNS.REPORT.LIST_SAVED_VIEWS)
  async listViews(
    @Payload() payload: { orgId: string; userId: string; entityType?: string },
  ) {
    const qb = this.viewRepo
      .createQueryBuilder('v')
      .where('v.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('(v.user_id = :userId OR v.is_shared = true)', {
        userId: payload.userId,
      });
    if (payload.entityType) {
      qb.andWhere('v.entity_type = :entityType', {
        entityType: payload.entityType,
      });
    }
    return qb.orderBy('v.name', 'ASC').getMany();
  }

  @MessagePattern(NATS_PATTERNS.REPORT.CREATE_SAVED_VIEW)
  async createView(
    @Payload()
    payload: {
      orgId: string;
      userId: string;
      name: string;
      entityType: string;
      filterJson: Record<string, unknown>;
      isShared?: boolean;
    },
  ) {
    return this.viewRepo.save(
      this.viewRepo.create({
        organizationId: payload.orgId,
        userId: payload.userId,
        name: payload.name,
        entityType: payload.entityType,
        filterJson: payload.filterJson,
        isShared: payload.isShared ?? false,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.REPORT.UPDATE_SAVED_VIEW)
  async updateView(
    @Payload()
    payload: {
      orgId: string;
      userId: string;
      viewId: string;
      name?: string;
      filterJson?: Record<string, unknown>;
      isShared?: boolean;
    },
  ) {
    const view = await this.viewRepo.findOne({
      where: { id: payload.viewId, organizationId: payload.orgId },
    });
    if (!view || view.userId !== payload.userId) return null;
    if (payload.name !== undefined) view.name = payload.name;
    if (payload.filterJson !== undefined) view.filterJson = payload.filterJson;
    if (payload.isShared !== undefined) view.isShared = payload.isShared;
    return this.viewRepo.save(view);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.DELETE_SAVED_VIEW)
  async deleteView(
    @Payload() payload: { orgId: string; userId: string; viewId: string },
  ) {
    const result = await this.viewRepo.delete({
      id: payload.viewId,
      organizationId: payload.orgId,
      userId: payload.userId,
    });
    return { deleted: (result.affected ?? 0) > 0 };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.LIST_DASHBOARD_WIDGETS)
  async listWidgets(@Payload() payload: { orgId: string; userId: string }) {
    const row = await this.widgetRepo.findOne({
      where: { organizationId: payload.orgId, userId: payload.userId },
    });
    return { layout: row?.layoutJson ?? [] };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.UPSERT_DASHBOARD_WIDGETS)
  async upsertWidgets(
    @Payload()
    payload: {
      orgId: string;
      userId: string;
      layout: unknown[];
    },
  ) {
    let row = await this.widgetRepo.findOne({
      where: { organizationId: payload.orgId, userId: payload.userId },
    });
    if (!row) {
      row = this.widgetRepo.create({
        organizationId: payload.orgId,
        userId: payload.userId,
        layoutJson: payload.layout,
      });
    } else {
      row.layoutJson = payload.layout;
    }
    return this.widgetRepo.save(row);
  }
}
