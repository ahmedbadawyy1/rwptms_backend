import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

/**
 * Resolves the workspace slug from the request hostname and attaches it to
 * the request so downstream controllers can read `req.workspaceSlug`.
 *
 * Examples:
 *   Host: str.taskio.digital         → workspaceSlug = "str"
 *   Host: portal.taskio.digital      → workspaceSlug = null  (login / signup portal)
 *   X-Workspace-Slug: str (Nginx)    → workspaceSlug = "str" (overrides host parsing)
 */
@Injectable()
export class TenantResolverMiddleware implements NestMiddleware {
  private readonly logger = new Logger(TenantResolverMiddleware.name);
  private readonly rootDomain: string;

  constructor() {
    this.rootDomain = process.env.ROOT_DOMAIN ?? 'taskio.digital';
  }

  use(req: Request & { workspaceSlug?: string | null }, _res: Response, next: NextFunction) {
    // Nginx can pass the pre-parsed slug via header (faster, no parsing overhead)
    const headerSlug = req.headers['x-workspace-slug'] as string | undefined;
    if (headerSlug?.trim()) {
      req.workspaceSlug = headerSlug.trim().toLowerCase();
      return next();
    }

    const host = req.hostname ?? '';
    const portalPrefixes = ['login', 'portal', 'api', 'ws', 'rtc', 'app', 'admin'];
    const regex = new RegExp(`^([a-z0-9-]+)\\.${this.rootDomain.replace('.', '\\.')}$`);
    const match = host.match(regex);

    if (match) {
      const slug = match[1].toLowerCase();
      req.workspaceSlug = portalPrefixes.includes(slug) ? null : slug;
    } else {
      req.workspaceSlug = null;
    }

    next();
  }
}
