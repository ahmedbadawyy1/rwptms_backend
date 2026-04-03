import { S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import {
  getConfigValue,
  getConfigValueOrDefault,
  isProductionEnv,
} from './env';

export interface ResolvedS3Config {
  bucket: string;
  clientConfig: NonNullable<ConstructorParameters<typeof S3Client>[0]>;
  endpoint?: string;
  forcePathStyle: boolean;
}

function parseBoolean(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return undefined;
}

export function resolveS3Config(
  config: Pick<ConfigService, 'get'>,
  defaultBucket = 'rwptms-screenshots',
): ResolvedS3Config {
  const endpointUrl = getConfigValue(config, 'S3_ENDPOINT_URL');
  const endpointHost =
    getConfigValue(config, 'S3_ENDPOINT') ??
    getConfigValue(config, 'MINIO_ENDPOINT');
  const port = getConfigValueOrDefault(config, 'MINIO_PORT', '9000');
  const useSsl = parseBoolean(getConfigValue(config, 'S3_USE_SSL')) ?? false;
  const region =
    getConfigValue(config, 'AWS_REGION') ??
    getConfigValue(config, 'S3_REGION') ??
    'us-east-1';
  const accessKey =
    getConfigValue(config, 'AWS_ACCESS_KEY_ID') ??
    getConfigValue(config, 'MINIO_ACCESS_KEY');
  const secretKey =
    getConfigValue(config, 'AWS_SECRET_ACCESS_KEY') ??
    getConfigValue(config, 'MINIO_SECRET_KEY');
  const bucket =
    getConfigValue(config, 'S3_BUCKET') ??
    getConfigValue(config, 'MINIO_BUCKET') ??
    defaultBucket;

  const endpoint =
    endpointUrl ??
    (endpointHost
      ? `${useSsl ? 'https' : 'http'}://${endpointHost}:${port}`
      : undefined);
  const forcePathStyle =
    parseBoolean(getConfigValue(config, 'S3_FORCE_PATH_STYLE')) ??
    Boolean(endpointHost || endpointUrl);

  if (isProductionEnv(config) && !endpoint && !(accessKey && secretKey)) {
    throw new Error(
      'Storage credentials are incomplete. Set AWS_* or MINIO_* variables in production.',
    );
  }

  return {
    bucket,
    endpoint,
    forcePathStyle,
    clientConfig: {
      region,
      credentials:
        accessKey && secretKey
          ? { accessKeyId: accessKey, secretAccessKey: secretKey }
          : undefined,
      endpoint,
      forcePathStyle: endpoint ? forcePathStyle : undefined,
    },
  };
}

export function getScreenshotSigningKey(
  config: Pick<ConfigService, 'get'>,
): string {
  const signingKey = getConfigValue(config, 'SCREENSHOT_SIGNING_KEY');
  if (signingKey) return signingKey;

  if (isProductionEnv(config)) {
    throw new Error('SCREENSHOT_SIGNING_KEY must be set in production.');
  }

  return (
    getConfigValue(config, 'AWS_SECRET_ACCESS_KEY') ??
    getConfigValue(config, 'MINIO_SECRET_KEY') ??
    'development-only-signing-key'
  );
}
