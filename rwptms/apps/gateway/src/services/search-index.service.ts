import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type SearchDoc = {
  id: string;
  orgId: string;
  type: 'task' | 'project' | 'page';
  title: string;
  subtitle?: string;
  projectId?: string;
  updatedAt?: string;
};

@Injectable()
export class SearchIndexService {
  private readonly logger = new Logger(SearchIndexService.name);
  private readonly host: string | undefined;
  private readonly apiKey: string | undefined;

  constructor(private readonly config: ConfigService) {
    this.host = this.config.get<string>('MEILI_HOST')?.replace(/\/$/, '');
    this.apiKey = this.config.get<string>('MEILI_MASTER_KEY');
  }

  enabled(): boolean {
    return Boolean(this.host && this.apiKey);
  }

  async upsert(index: string, doc: SearchDoc): Promise<void> {
    return this.upsertMany(index, [doc]);
  }

  async upsertMany(index: string, docs: SearchDoc[]): Promise<void> {
    if (!this.enabled() || docs.length === 0) return;
    try {
      await fetch(`${this.host}/indexes/${index}/documents`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(docs),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Meilisearch upsert failed: ${msg}`);
    }
  }

  async search(
    index: string,
    q: string,
    orgId: string,
    limit: number,
  ): Promise<SearchDoc[]> {
    if (!this.enabled()) return [];
    try {
      const res = await fetch(`${this.host}/indexes/${index}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          q,
          limit,
          filter: `orgId = "${orgId}"`,
        }),
      });
      if (!res.ok) return [];
      const body = (await res.json()) as { hits?: SearchDoc[] };
      return body.hits ?? [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Meilisearch search failed: ${msg}`);
      return [];
    }
  }
}
