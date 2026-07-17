import { getConfigValue, isProductionEnv, type ConfigLike } from './env';

export type CorsOriginCallback = (
  err: Error | null,
  allow?: boolean,
) => void;

export type CorsOriginOption =
  | true
  | ((origin: string | undefined, callback: CorsOriginCallback) => void);

/**
 * Apex + one subdomain label under a base host.
 * e.g. baseHost=staging.taskio.digital matches:
 *   https://staging.taskio.digital
 *   https://egypt-portal.staging.taskio.digital
 * but not nested labels like https://a.b.staging.taskio.digital
 */
export function buildCorsBaseHostPattern(baseHost: string): RegExp {
  const escaped = baseHost
    .trim()
    .toLowerCase()
    .replace(/\./g, '\\.');
  return new RegExp(
    `^https:\\/\\/([a-z0-9-]+\\.)?${escaped}$`,
    'i',
  );
}

/** Prefer CORS_BASE_HOST; fall back to ROOT_DOMAIN (tenant SaaS zone). */
export function resolveCorsBaseHost(config?: ConfigLike): string | undefined {
  return (
    getConfigValue(config, 'CORS_BASE_HOST') ??
    getConfigValue(config, 'ROOT_DOMAIN')
  );
}

/** Apex localhost, tenant subdomains (str.localhost), and 127.0.0.1. */
const LOCAL_ORIGIN =
  /^https?:\/\/(([a-z0-9-]+\.)*localhost|127\.0\.0\.1)(:\d+)?$/i;

/**
 * Dynamic CORS origin checker for HTTP (Nest enableCors) and Socket.IO gateways.
 *
 * - No Origin → allow (same-origin / non-browser)
 * - Non-production → allow localhost / *.localhost / 127.0.0.1
 * - Otherwise → https://{baseHost} or https://{slug}.{baseHost}
 *
 * Staging can set CORS_BASE_HOST=staging.taskio.digital.
 * Production should use a narrow base host (ideally validated org slugs later),
 * not an overly wide zone with credentials: true.
 */
export function createCorsOriginDelegate(options?: {
  config?: ConfigLike;
  baseHost?: string;
  isProduction?: boolean;
}): CorsOriginOption {
  const isProduction =
    options?.isProduction ?? isProductionEnv(options?.config);
  const baseHost =
    options?.baseHost?.trim() || resolveCorsBaseHost(options?.config);

  if (isProduction && !baseHost) {
    throw new Error(
      'CORS_BASE_HOST or ROOT_DOMAIN must be set in production (CORS_ORIGINS is no longer used).',
    );
  }

  const pattern = baseHost ? buildCorsBaseHostPattern(baseHost) : null;

  return (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }

    if (!isProduction && LOCAL_ORIGIN.test(origin)) {
      return callback(null, true);
    }

    if (pattern?.test(origin)) {
      return callback(null, true);
    }

    return callback(new Error('Not allowed by CORS'), false);
  };
}
