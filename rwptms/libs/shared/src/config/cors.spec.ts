/// <reference types="jest" />

import {
  buildCorsBaseHostPattern,
  createCorsOriginDelegate,
  normalizeCorsBaseHost,
  resolveCorsBaseHosts,
} from './cors';

describe('normalizeCorsBaseHost', () => {
  it('strips scheme and path', () => {
    expect(normalizeCorsBaseHost('https://taskio.digital/')).toBe(
      'taskio.digital',
    );
    expect(normalizeCorsBaseHost('Staging.Taskio.Digital')).toBe(
      'staging.taskio.digital',
    );
  });
});

describe('buildCorsBaseHostPattern', () => {
  const pattern = buildCorsBaseHostPattern('staging.taskio.digital');

  it('allows apex and single-label subdomains', () => {
    expect(pattern.test('https://staging.taskio.digital')).toBe(true);
    expect(pattern.test('https://admin.staging.taskio.digital')).toBe(true);
    expect(pattern.test('https://egypt-portal.staging.taskio.digital')).toBe(
      true,
    );
  });

  it('rejects nested labels, http, and other hosts', () => {
    expect(pattern.test('https://a.b.staging.taskio.digital')).toBe(false);
    expect(pattern.test('http://admin.staging.taskio.digital')).toBe(false);
    expect(pattern.test('https://evil.com')).toBe(false);
    expect(pattern.test('https://staging.taskio.digital.evil.com')).toBe(
      false,
    );
  });

  it('allows http when allowHttp is true', () => {
    const httpPattern = buildCorsBaseHostPattern('taskio.digital', true);
    expect(httpPattern.test('http://admin.taskio.digital')).toBe(true);
    expect(httpPattern.test('https://acme.taskio.digital')).toBe(true);
  });
});

describe('resolveCorsBaseHosts', () => {
  it('merges CORS_BASE_HOST CSV with ROOT_DOMAIN and dedupes', () => {
    const config = {
      get: (key: string) => {
        if (key === 'CORS_BASE_HOST') {
          return 'taskio.digital, staging.taskio.digital';
        }
        if (key === 'ROOT_DOMAIN') return 'taskio.digital';
        return undefined;
      },
    };
    expect(resolveCorsBaseHosts(config)).toEqual([
      'taskio.digital',
      'staging.taskio.digital',
    ]);
  });
});

describe('createCorsOriginDelegate', () => {
  function check(
    origin: string | undefined,
    options?: Parameters<typeof createCorsOriginDelegate>[0],
  ): Promise<{ err: Error | null; allow?: boolean }> {
    const delegate = createCorsOriginDelegate(options);
    if (delegate === true) {
      return Promise.resolve({ err: null, allow: true });
    }
    return new Promise((resolve) => {
      delegate(origin, (err, allow) => resolve({ err, allow }));
    });
  }

  it('allows missing origin and localhost in development', async () => {
    await expect(
      check(undefined, { isProduction: false }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('http://localhost:5173', { isProduction: false }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('http://str.localhost:5173', { isProduction: false }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('http://127.0.0.1:5173', { isProduction: false }),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('allows private LAN origins in development', async () => {
    await expect(
      check('http://192.168.1.10:5173', { isProduction: false }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('http://10.0.0.5:5174', { isProduction: false }),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('rejects tenant localhost subdomain in production without base host match', async () => {
    const result = await check('http://str.localhost:5173', {
      isProduction: true,
      baseHost: 'taskio.digital',
    });
    expect(result.allow).toBe(false);
    expect(result.err).toBeNull();
  });

  it('allows staging zone origins', async () => {
    await expect(
      check('https://portal.staging.taskio.digital', {
        isProduction: true,
        baseHost: 'staging.taskio.digital',
      }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('https://admin.staging.taskio.digital', {
        isProduction: true,
        baseHost: 'staging.taskio.digital',
      }),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('allows production admin/portal under taskio.digital', async () => {
    await expect(
      check('https://admin.taskio.digital', {
        isProduction: true,
        baseHost: 'taskio.digital',
      }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('https://login.taskio.digital', {
        isProduction: true,
        baseHost: 'taskio.digital',
      }),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('allows both production and staging zones from one CSV baseHost', async () => {
    const opts = {
      isProduction: true,
      baseHost: 'taskio.digital,staging.taskio.digital',
    };
    await expect(
      check('https://admin.taskio.digital', opts),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('https://admin.staging.taskio.digital', opts),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('allows exact CORS_ORIGINS entries', async () => {
    await expect(
      check('https://admin.taskio.digital', {
        isProduction: true,
        baseHost: '',
        exactOrigins: ['https://admin.taskio.digital'],
      }),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('allows taskio.digital admin/portal in development when ROOT_DOMAIN set', async () => {
    await expect(
      check('https://admin.taskio.digital', {
        isProduction: false,
        baseHost: 'taskio.digital',
      }),
    ).resolves.toEqual({ err: null, allow: true });
    await expect(
      check('http://login.taskio.digital', {
        isProduction: false,
        baseHost: 'taskio.digital',
      }),
    ).resolves.toEqual({ err: null, allow: true });
  });

  it('rejects disallowed origins', async () => {
    const result = await check('https://evil.com', {
      isProduction: true,
      baseHost: 'staging.taskio.digital',
    });
    expect(result.allow).toBe(false);
    expect(result.err).toBeNull();
  });

  it('requires a base host or exact origins in production', () => {
    expect(() =>
      createCorsOriginDelegate({ isProduction: true, baseHost: '' }),
    ).toThrow(/CORS_BASE_HOST, ROOT_DOMAIN, or CORS_ORIGINS/);
  });
});
