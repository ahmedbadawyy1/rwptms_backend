import {
  LIVEKIT_DEV_KEY,
  LIVEKIT_DEV_SECRET,
  pickLivekitConfigFromEnv,
} from './livekit';

describe('pickLivekitConfigFromEnv', () => {
  it('throws in production when LiveKit keys are missing', () => {
    expect(() =>
      pickLivekitConfigFromEnv({ NODE_ENV: 'production' }),
    ).toThrow(/LIVEKIT_API_KEY/);
  });

  it('throws in production when the secret is the development default', () => {
    expect(() =>
      pickLivekitConfigFromEnv({
        NODE_ENV: 'production',
        LIVEKIT_API_KEY: 'prod-key',
        LIVEKIT_API_SECRET: LIVEKIT_DEV_SECRET,
      }),
    ).toThrow(/LIVEKIT_API_SECRET/);
  });

  it('throws in production when the key is the development default', () => {
    expect(() =>
      pickLivekitConfigFromEnv({
        NODE_ENV: 'production',
        LIVEKIT_API_KEY: LIVEKIT_DEV_KEY,
        LIVEKIT_API_SECRET: 'real-secret',
      }),
    ).toThrow(/LIVEKIT_API_KEY/);
  });

  it('falls back to dev defaults outside production', () => {
    const cfg = pickLivekitConfigFromEnv({ NODE_ENV: 'development' });
    expect(cfg.apiKey).toBe(LIVEKIT_DEV_KEY);
    expect(cfg.apiSecret).toBe(LIVEKIT_DEV_SECRET);
  });

  it('returns the same resolved credentials used for signing and webhooks', () => {
    const env = {
      NODE_ENV: 'production',
      LIVEKIT_API_KEY: 'lk-prod-key',
      LIVEKIT_API_SECRET: 'lk-prod-secret',
    };
    const signing = pickLivekitConfigFromEnv(env);
    const webhook = pickLivekitConfigFromEnv(env);
    expect(webhook.apiKey).toBe(signing.apiKey);
    expect(webhook.apiSecret).toBe(signing.apiSecret);
    expect(signing.apiKey).toBe('lk-prod-key');
  });
});
