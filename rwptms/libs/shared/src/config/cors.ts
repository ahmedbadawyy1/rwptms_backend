import {
  getConfigCsv,
  getConfigValue,
  isProductionEnv,
  parseCsvList,
  type ConfigLike,
} from './env';

export type CorsOriginCallback = (
  err: Error | null,
  allow?: boolean,
) => void;

export type CorsOriginOption =
  | true
  | ((origin: string | undefined, callback: CorsOriginCallback) => void);

/**
 * Strip scheme / path / trailing dots so env values like
 * `https://taskio.digital/` still become a usable host zone.
 */
export function normalizeCorsBaseHost(raw: string): string | undefined {
  let host = raw.trim().toLowerCase();
  if (!host) return undefined;
  host = host.replace(/^https?:\/\//i, '');
  host = host.split('/')[0] ?? host;
  host = host.replace(/\.+$/, '');
  return host || undefined;
}

/**
 * Apex + one subdomain label under a base host.
 * e.g. baseHost=staging.taskio.digital matches:
 *   https://staging.taskio.digital
 *   https://egypt-portal.staging.taskio.digital
 * but not nested labels like https://a.b.staging.taskio.digital
 *
 * When `allowHttp` is true (local/dev), also matches http://…
 */
export function buildCorsBaseHostPattern(
  baseHost: string,
  allowHttp = false,
): RegExp {
  const normalized = normalizeCorsBaseHost(baseHost);
  if (!normalized) {
    throw new Error('CORS base host must be a non-empty hostname');
  }
  const escaped = normalized.replace(/\./g, '\\.');
  const scheme = allowHttp ? 'https?' : 'https';
  return new RegExp(`^${scheme}:\\/\\/([a-z0-9-]+\\.)?${escaped}$`, 'i');
}

/**
 * Resolve one or more CORS host zones.
 * Prefer comma-separated CORS_BASE_HOST; always include ROOT_DOMAIN when set.
 *
 * Production: CORS_BASE_HOST=taskio.digital
 * Staging:    CORS_BASE_HOST=staging.taskio.digital
 * Both zones (single gateway): CORS_BASE_HOST=taskio.digital,staging.taskio.digital
 */
export function resolveCorsBaseHosts(config?: ConfigLike): string[] {
  const fromEnv = getConfigCsv(config, 'CORS_BASE_HOST');
  const root = getConfigValue(config, 'ROOT_DOMAIN');
  const hosts = [...fromEnv];
  if (root) hosts.push(root);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of hosts) {
    const host = normalizeCorsBaseHost(raw);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push(host);
  }
  return out;
}

/** @deprecated Prefer resolveCorsBaseHosts — kept for callers that need a single host. */
export function resolveCorsBaseHost(config?: ConfigLike): string | undefined {
  return resolveCorsBaseHosts(config)[0];
}

/** Exact origins from CORS_ORIGINS (and WS_CORS_ORIGINS as fallback for Socket.IO envs). */
export function resolveCorsExactOrigins(config?: ConfigLike): Set<string> {
  const origins = [
    ...getConfigCsv(config, 'CORS_ORIGINS'),
    ...getConfigCsv(config, 'WS_CORS_ORIGINS'),
  ];
  const set = new Set<string>();
  for (const raw of origins) {
    const origin = raw.trim().replace(/\/+$/, '');
    if (origin === '*') {
      // Reflecting "*" with credentials is invalid; treat as allow-all via zone check only.
      continue;
    }
    if (origin) set.add(origin);
  }
  return set;
}

/** Apex localhost, tenant subdomains (str.localhost), and 127.0.0.1 / ::1. */
const LOCAL_ORIGIN =
  /^https?:\/\/(([a-z0-9-]+\.)*localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Private LAN IPv4 (RFC1918) — used when the SPA is opened via the machine IP
 * while the gateway binds 0.0.0.0 (common local multi-device testing).
 */
const PRIVATE_LAN_ORIGIN =
  /^https?:\/\/(10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(:\d+)?$/i;

/**
 * Dynamic CORS origin checker for HTTP (Nest enableCors) and Socket.IO gateways.
 *
 * - No Origin → allow (same-origin / non-browser)
 * - Non-production → allow localhost / *.localhost / 127.0.0.1 / ::1 / private LAN
 * - Exact match against CORS_ORIGINS / WS_CORS_ORIGINS when set
 * - Otherwise → https://{baseHost} or https://{slug}.{baseHost} for each zone
 *   (http allowed for the base-host zone only in non-production)
 *
 * Staging:  CORS_BASE_HOST=staging.taskio.digital
 * Production: CORS_BASE_HOST=taskio.digital (or ROOT_DOMAIN=taskio.digital)
 */
export function createCorsOriginDelegate(options?: {
  config?: ConfigLike;
  /** Single host or comma-separated hosts (overrides env). */
  baseHost?: string;
  /** Extra exact origins (merged with CORS_ORIGINS from env). */
  exactOrigins?: string[];
  isProduction?: boolean;
}): CorsOriginOption {
  const isProduction =
    options?.isProduction ?? isProductionEnv(options?.config);

  const baseHosts =
    options?.baseHost !== undefined
      ? parseCsvList(options.baseHost)
          .map(normalizeCorsBaseHost)
          .filter((h): h is string => Boolean(h))
      : resolveCorsBaseHosts(options?.config);

  const exactOrigins = resolveCorsExactOrigins(options?.config);
  for (const raw of options?.exactOrigins ?? []) {
    const origin = raw.trim().replace(/\/+$/, '');
    if (origin) exactOrigins.add(origin);
  }

  if (isProduction && baseHosts.length === 0 && exactOrigins.size === 0) {
    throw new Error(
      'CORS_BASE_HOST, ROOT_DOMAIN, or CORS_ORIGINS must be set in production.',
    );
  }

  const patterns = baseHosts.map((host) =>
    buildCorsBaseHostPattern(host, !isProduction),
  );

  return (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }

    if (!isProduction && (LOCAL_ORIGIN.test(origin) || PRIVATE_LAN_ORIGIN.test(origin))) {
      return callback(null, true);
    }

    if (exactOrigins.has(origin) || exactOrigins.has(origin.replace(/\/+$/, ''))) {
      return callback(null, true);
    }

    if (patterns.some((pattern) => pattern.test(origin))) {
      return callback(null, true);
    }

    return callback(null, false);
  };
}
