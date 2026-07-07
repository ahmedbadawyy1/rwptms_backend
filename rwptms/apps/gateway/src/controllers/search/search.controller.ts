import {
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { WorkspaceOrApiKeyGuard } from '../../auth/workspace-or-api-key.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { SearchIndexService } from '../../services/search-index.service';

@ApiTags('Search')
@ApiBearerAuth()
@UseGuards(WorkspaceOrApiKeyGuard)
@Controller({ path: 'search', version: '1' })
export class SearchController {
  constructor(
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    private readonly searchIndex: SearchIndexService,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get()
  @ApiOperation({
    summary: 'Unified search across tasks and projects (Meilisearch with ILIKE fallback)',
  })
  @ApiQuery({ name: 'q', required: true })
  @ApiQuery({ name: 'types', required: false, example: 'task,project' })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'limit', required: false, example: '20' })
  @ApiResponse({ status: 200, description: 'Search hits grouped by type' })
  async search(
    @CurrentUser() user: IAuthUser,
    @Query('q') q: string,
    @Query('types') types?: string,
    @Query('projectId') projectId?: string,
    @Query('limit') limit?: string,
    @Req() req?: { requestId?: string },
  ) {
    const query = q?.trim();
    if (!query) {
      return wrapResponse({ tasks: [], projects: [] }, undefined, this.reqId(req ?? {}));
    }
    const typeSet = new Set(
      (types ?? 'task,project')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    );
    const max = Math.min(50, Math.max(1, Number(limit) || 20));
    const results: { tasks: unknown[]; projects: unknown[]; source: string } = {
      tasks: [],
      projects: [],
      source: 'meilisearch',
    };

    if (this.searchIndex.enabled()) {
      if (typeSet.has('task')) {
        results.tasks = await this.searchIndex.search('tasks', query, user.orgId, max);
      }
      if (typeSet.has('project')) {
        results.projects = await this.searchIndex.search(
          'projects',
          query,
          user.orgId,
          max,
        );
      }
    }

    if (!results.tasks.length && typeSet.has('task') && projectId) {
      results.source = 'fallback';
      const raw = await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.SEARCH_ISSUES, {
          userId: user.userId,
          orgId: user.orgId,
          authRole: user.role,
          projectId,
          q: query,
          page: 1,
          limit: max,
        }),
      );
      results.tasks = (raw as { data?: unknown[] })?.data ?? [];
    }

    if (!results.projects.length && typeSet.has('project')) {
      results.source = results.source === 'meilisearch' ? 'fallback' : results.source;
      const raw = await firstValueFrom(
        this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
          userId: user.userId,
          orgId: user.orgId,
          authRole: user.role,
          search: query,
          page: 1,
          limit: max,
        }),
      );
      results.projects = (raw as { data?: unknown[] })?.data ?? [];
    }

    return wrapResponse(results, undefined, this.reqId(req ?? {}));
  }

  @Post('reindex')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({
    summary: 'Backfill Meilisearch indexes for this org (projects + tasks)',
  })
  @ApiResponse({ status: 200, description: 'Reindex summary' })
  async reindex(
    @CurrentUser() user: IAuthUser,
    @Req() req?: { requestId?: string },
  ) {
    if (!this.searchIndex.enabled()) {
      return wrapResponse(
        { enabled: false, projectsIndexed: 0, tasksIndexed: 0 },
        undefined,
        this.reqId(req ?? {}),
      );
    }

    const projectsRaw = await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.LIST, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        page: 1,
        limit: 100,
      }),
    );
    const projects = ((projectsRaw as { data?: unknown[] })?.data ?? []) as Array<{
      id: string;
      name?: string;
    }>;

    await this.searchIndex.upsertMany(
      'projects',
      projects.map((p) => ({
        id: p.id,
        orgId: user.orgId,
        type: 'project' as const,
        title: p.name ?? p.id,
      })),
    );

    let tasksIndexed = 0;
    for (const project of projects) {
      const tasksRaw = await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.SEARCH_ISSUES, {
          userId: user.userId,
          orgId: user.orgId,
          authRole: user.role,
          projectId: project.id,
          q: '',
          page: 1,
          limit: 200,
        }),
      ).catch(() => ({ data: [] }));
      const tasks = ((tasksRaw as { data?: unknown[] })?.data ?? []) as Array<{
        id: string;
        title?: string;
        key?: string;
      }>;
      await this.searchIndex.upsertMany(
        'tasks',
        tasks.map((t) => ({
          id: t.id,
          orgId: user.orgId,
          type: 'task' as const,
          title: t.title ?? t.key ?? t.id,
          subtitle: t.key,
          projectId: project.id,
        })),
      );
      tasksIndexed += tasks.length;
    }

    return wrapResponse(
      {
        enabled: true,
        projectsIndexed: projects.length,
        tasksIndexed,
      },
      undefined,
      this.reqId(req ?? {}),
    );
  }
}
