import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import Redis from 'ioredis';
import { AppClassification } from '../entities/app-classification.entity.js';
import type { AppCategory } from '../entities/activity-log.entity.js';

const CACHE_TTL = 3600; // 1 hour
const CACHE_KEY_PREFIX = 'appcat:';

export interface ClassifiableRecord {
  appName: string;
  appCategory?: AppCategory;
}

@Injectable()
export class ClassifierService {
  constructor(
    @InjectRepository(AppClassification)
    private readonly classificationRepo: Repository<AppClassification>,
    @Inject('REDIS') private readonly redis: Redis,
  ) {}

  /**
   * Classify app: Redis cache first, then DB.
   * Org-level overrides global.
   */
  async classifyApp(orgId: string, appName: string): Promise<AppCategory> {
    const cacheKey = `${CACHE_KEY_PREFIX}${orgId}:${appName}`;
    const cached = await this.redis.get(cacheKey);
    if (cached != null) {
      return cached as AppCategory;
    }

    const rule = await this.classificationRepo
      .createQueryBuilder('c')
      .where('c.app_name = :appName', { appName })
      .andWhere(
        '(c.organization_id = :orgId OR (c.organization_id IS NULL AND c.is_global = true))',
        { orgId },
      )
      .orderBy('c.is_global', 'ASC') // org-level first (false before true)
      .limit(1)
      .getOne();

    let category: AppCategory | undefined = rule?.category;
    if (category == null) {
      const fromPattern = await this.matchCategoryByPattern(orgId, appName);
      if (fromPattern != null) category = fromPattern;
    }

    const resolved: AppCategory = category ?? 'uncategorized';
    await this.redis.setex(cacheKey, CACHE_TTL, resolved);
    return resolved;
  }

  /**
   * ILIKE rules: org overrides global; longer patterns win (more specific).
   */
  private async matchCategoryByPattern(
    orgId: string,
    appName: string,
  ): Promise<AppCategory | null> {
    const rows = await this.classificationRepo
      .createQueryBuilder('c')
      .where('c.match_pattern IS NOT NULL')
      .andWhere("TRIM(c.match_pattern) != ''")
      .andWhere(
        '(c.organization_id = :orgId OR (c.organization_id IS NULL AND c.is_global = true))',
        { orgId },
      )
      .orderBy('c.is_global', 'ASC')
      .addOrderBy('LENGTH(c.match_pattern)', 'DESC')
      .getMany();

    for (const row of rows) {
      const pat = row.matchPattern?.trim();
      if (!pat) continue;
      const r = await this.classificationRepo.query(
        `SELECT $1::text ILIKE $2::text AS ok`,
        [appName, pat],
      );
      if (r[0]?.ok === true) return row.category;
    }
    return null;
  }

  /**
   * Batch classify all unique app names, update records in-place.
   */
  async classifyBatch<T extends ClassifiableRecord>(
    records: T[],
    orgId: string,
  ): Promise<void> {
    const uniqueApps = [...new Set(records.map((r) => r.appName))];
    for (const appName of uniqueApps) {
      const category = await this.classifyApp(orgId, appName);
      for (const r of records) {
        if (r.appName === appName) {
          (r as T & { appCategory: AppCategory }).appCategory = category;
        }
      }
    }
  }

  /**
   * Invalidate Redis cache for org (all appcat:{orgId}:* keys).
   */
  async invalidateOrgCache(orgId: string): Promise<void> {
    const pattern = `${CACHE_KEY_PREFIX}${orgId}:*`;
    const keys = await this.redis.keys(pattern);
    if (keys.length > 0) {
      await this.redis.del(...keys);
    }
  }
}
