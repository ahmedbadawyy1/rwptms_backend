import { ConfigService } from '@nestjs/config';

type ConfigLike = Pick<ConfigService, 'get'> | undefined;

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function isProductionEnv(config?: ConfigLike): boolean {
  const nodeEnv = normalize(config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV);
  return nodeEnv === 'production';
}

export function getConfigValue(
  config: ConfigLike,
  key: string,
): string | undefined {
  return normalize(config?.get<string>(key) ?? process.env[key]);
}

export function getConfigValueOrDefault(
  config: ConfigLike,
  key: string,
  fallback: string,
): string {
  const value = getConfigValue(config, key);
  if (value) return value;
  return fallback;
}

export function getRequiredConfig(
  config: ConfigLike,
  key: string,
  options?: { productionOnly?: boolean; fallback?: string },
): string {
  const value = getConfigValue(config, key);
  if (value) return value;

  if (options?.fallback && !isProductionEnv(config)) {
    return options.fallback;
  }

  if (!options?.productionOnly || isProductionEnv(config)) {
    throw new Error(`${key} must be set${options?.productionOnly ? ' in production' : ''}.`);
  }

  return options?.fallback ?? '';
}

export function parseCsvList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function getConfigCsv(config: ConfigLike, key: string): string[] {
  return parseCsvList(getConfigValue(config, key));
}

/**
 * When the allowlist is exactly `*` (one CSV entry), callers should use CORS `origin: true`
 * so the response reflects the request `Origin` — required when `credentials: true` (wildcard `*` is invalid).
 */
export function isPermissiveCorsList(origins: string[]): boolean {
  return origins.length === 1 && origins[0] === '*';
}

export function getPublicAppUrl(config: ConfigLike): string | undefined {
  return (
    getConfigValue(config, 'PUBLIC_APP_URL') ??
    getConfigValue(config, 'FRONTEND_BASE_URL')
  );
}

export function joinUrl(baseUrl: string, pathname: string): string {
  const trimmedBase = baseUrl.replace(/\/+$/, '');
  const trimmedPath = pathname.replace(/^\/+/, '');
  return `${trimmedBase}/${trimmedPath}`;
}
