import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './configuration.ts';
import { generateCookieKey, generateSigningKey, publicJwks } from './oidc/keys.ts';

const ONI = { client_id: 'oni', redirect_uris: ['https://oni.example.org/callback'] };
const UPSTREAM = {
  OIDC_UPSTREAM_ISSUER: 'https://idp.example.org',
  OIDC_UPSTREAM_CLIENT_ID: 'huexolotl',
  OIDC_UPSTREAM_CLIENT_SECRET: 'secret',
  OIDC_CLIENTS: JSON.stringify([ONI]),
};
const SIGNING_KEY = generateSigningKey();
const OLD_SIGNING_KEY = generateSigningKey();
const COOKIE_KEY = generateCookieKey();
const KEYS = { OIDC_SIGNING_KEYS: JSON.stringify({ keys: [SIGNING_KEY] }), OIDC_COOKIE_KEYS: COOKIE_KEY };
const PRODUCTION = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://prod/huexolotl',
  OPENSEARCH_URL: 'http://search:9200',
  OCFL_ROOT: '/data/ocfl',
};
const OPEN = 'https://example.org/licenses/open';
const load = (env: Record<string, string | undefined>) => loadConfig({ OPEN_LICENSES: OPEN, ...env });

describe('loadConfig', () => {
  it('runs in development with no environment set', () => {
    const config = load({});

    expect(config.isDev).toBe(true);
    expect(config.databaseUrl).toBe('postgresql://huexolotl:huexolotl@localhost:5432/huexolotl');
    expect(config.opensearchUrl).toBe('http://localhost:9200');
    expect(config.port).toBe(8080);
    expect(config.ocfl).toEqual({ root: resolve('storage/ocfl') });
  });

  it('uses the test database and index, and logs nothing, in test', () => {
    const config = load({ NODE_ENV: 'test' });

    expect(config.databaseUrl).toBe('postgresql://huexolotl:huexolotl@localhost:5432/huexolotl_test');
    expect(config.search.entityIndex).toBe('entities_test');
    expect(config.logLevel).toBe('silent');
  });

  it('reads values from the environment', () => {
    const config = load({ HUEXOLOTL_PORT: '9000', ENTITY_INDEX: 'other' });

    expect(config.port).toBe(9000);
    expect(config.search.entityIndex).toBe('other');
  });

  it('treats empty values as unset', () => {
    expect(load({ OPENSEARCH_URL: '' }).opensearchUrl).toBe('http://localhost:9200');
  });

  it('requires connection details and OCFL root in production', () => {
    expect(() => load({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL[\s\S]*OPENSEARCH_URL[\s\S]*OCFL_ROOT/);
    expect(() => load({ NODE_ENV: 'production' })).not.toThrow(/TOKEN_ADMIN/);
  });

  it('starts in production once the required values are set', () => {
    const config = load(PRODUCTION);

    expect(config.isDev).toBe(false);
    expect(config.logLevel).toBe('info');
  });

  it('leaves sign-in off without an upstream issuer', () => {
    expect(load({}).auth).toBeUndefined();
  });

  it('turns sign-in on with complete upstream settings', () => {
    const config = load({ ...UPSTREAM, ...KEYS, OIDC_ISSUER: 'https://api.example.org/' });

    expect(config.auth).toEqual({
      issuer: 'https://api.example.org',
      audience: 'https://api.example.org/api',
      clients: [ONI],
      upstream: { issuer: 'https://idp.example.org', clientId: 'huexolotl', clientSecret: 'secret' },
      signingKeys: [SIGNING_KEY],
      cookieKeys: [COOKIE_KEY],
    });
  });

  it('signs in through the compose fake upstream provider with .env.example', () => {
    const config = loadConfig(parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8')));

    expect(config.auth?.upstream.issuer).toBe('http://localhost:8090/default');
    expect(config.auth?.clients).toEqual([
      { client_id: 'oni', redirect_uris: ['http://localhost:3000/auth/callback'], post_logout_redirect_uris: ['http://localhost:3000/'] },
      {
        client_id: 'downloader',
        client_secret: 'downloader',
        redirect_uris: ['http://localhost:7000/api/auth/callback'],
        post_logout_redirect_uris: ['http://localhost:7000/'],
      },
    ]);
    expect(config.adminUsers).toEqual(['admin']);
  });

  it('requires the upstream client ID and secret with an upstream issuer', () => {
    expect(() => load({ OIDC_UPSTREAM_ISSUER: 'https://idp.example.org' })).toThrow(/OIDC_UPSTREAM_CLIENT_ID[\s\S]*OIDC_UPSTREAM_CLIENT_SECRET/);
  });

  it('requires a client with an upstream issuer', () => {
    expect(() => load({ ...UPSTREAM, OIDC_CLIENTS: '[]' })).toThrow(/at least one client[\s\S]*OIDC_CLIENTS/);
    expect(() => load({ ...UPSTREAM, OIDC_CLIENTS: undefined })).toThrow(/OIDC_CLIENTS/);
  });

  it('requires OIDC_ISSUER in production only when sign-in is on', () => {
    expect(() => load(PRODUCTION)).not.toThrow();
    expect(() => load({ ...PRODUCTION, ...UPSTREAM })).toThrow(/OIDC_ISSUER/);
    expect(load({ ...PRODUCTION, ...UPSTREAM, ...KEYS, OIDC_ISSUER: 'https://api.example.org' }).auth?.issuer).toBe('https://api.example.org');
  });

  it('requires an https upstream issuer in production only', () => {
    const upstream = { ...UPSTREAM, ...KEYS, OIDC_ISSUER: 'https://api.example.org', OIDC_UPSTREAM_ISSUER: 'http://idp.example.org' };

    expect(() => load({ ...PRODUCTION, ...upstream })).toThrow(/OIDC_UPSTREAM_ISSUER/);
    expect(load(upstream).auth?.upstream.issuer).toBe('http://idp.example.org');
  });

  it('rejects an OIDC_ISSUER that is not a URL', () => {
    expect(() => load({ OIDC_ISSUER: 'api.example.org' })).toThrow(/OIDC_ISSUER/);
  });

  it('rejects an OIDC_ISSUER with a path, query or hash', () => {
    for (const issuer of ['https://api.example.org/oidc', 'https://api.example.org/?x=1', 'https://api.example.org/#x']) {
      expect(() => load({ OIDC_ISSUER: issuer })).toThrow(/origin[\s\S]*OIDC_ISSUER/);
    }
  });

  it('requires an https OIDC_ISSUER in production', () => {
    expect(() => load({ ...PRODUCTION, ...UPSTREAM, OIDC_ISSUER: 'http://api.example.org' })).toThrow(/https[\s\S]*OIDC_ISSUER/);
  });

  it('reads clients from OIDC_CLIENTS', () => {
    const config = load({
      ...UPSTREAM,
      OIDC_CLIENTS: JSON.stringify([
        { client_id: 'oni', redirect_uris: ['https://oni.example.org/callback'], post_logout_redirect_uris: ['https://oni.example.org/'] },
        { client_id: 'portal', client_secret: 'secret', redirect_uris: ['https://portal.example.org/callback'] },
      ]),
    });

    expect(config.auth?.clients).toEqual([
      { client_id: 'oni', redirect_uris: ['https://oni.example.org/callback'], post_logout_redirect_uris: ['https://oni.example.org/'] },
      { client_id: 'portal', client_secret: 'secret', redirect_uris: ['https://portal.example.org/callback'] },
    ]);
  });

  it('rejects OIDC_CLIENTS that is not JSON', () => {
    expect(() => load({ OIDC_CLIENTS: '[{client_id: oni}]' })).toThrow(/Invalid JSON[\s\S]*OIDC_CLIENTS/);
  });

  it('rejects clients without an ID or redirect URIs, or with unknown fields', () => {
    expect(() => load({ OIDC_CLIENTS: '{"client_id":"oni"}' })).toThrow(/OIDC_CLIENTS/);
    expect(() => load({ OIDC_CLIENTS: '[{"redirect_uris":["https://oni.example.org/callback"]}]' })).toThrow(/OIDC_CLIENTS[\s\S]*client_id/);
    expect(() => load({ OIDC_CLIENTS: '[{"client_id":"oni","redirect_uris":[]}]' })).toThrow(/OIDC_CLIENTS[\s\S]*redirect_uris/);
    expect(() => load({ OIDC_CLIENTS: '[{"client_id":"oni","redirect_uris":["not a url"]}]' })).toThrow(/OIDC_CLIENTS[\s\S]*redirect_uris/);
    expect(() => load({ OIDC_CLIENTS: '[{"client_id":"oni","redirect_uri":["https://oni.example.org/callback"]}]' })).toThrow(
      /OIDC_CLIENTS[\s\S]*redirect_uri/,
    );
  });

  describe('OIDC keys', () => {
    const withKeys = (keys: Record<string, string | undefined>) => load({ ...UPSTREAM, ...KEYS, ...keys }).auth;
    const signingKeys = (...keys: object[]) => JSON.stringify({ keys });

    it('signs with the first signing key and keeps the rest for verifying', () => {
      expect(withKeys({ OIDC_SIGNING_KEYS: signingKeys(SIGNING_KEY, OLD_SIGNING_KEY) })?.signingKeys).toEqual([SIGNING_KEY, OLD_SIGNING_KEY]);
    });

    it('reads comma-separated cookie keys in order', () => {
      const old = generateCookieKey();

      expect(withKeys({ OIDC_COOKIE_KEYS: `${COOKIE_KEY}, ${old}` })?.cookieKeys).toEqual([COOKIE_KEY, old]);
    });

    it('rejects signing keys that are not JSON', () => {
      expect(() => withKeys({ OIDC_SIGNING_KEYS: '{keys: []}' })).toThrow(/Invalid JSON[\s\S]*OIDC_SIGNING_KEYS/);
    });

    it('rejects a JWKS with no keys', () => {
      expect(() => withKeys({ OIDC_SIGNING_KEYS: signingKeys() })).toThrow(/at least one key[\s\S]*OIDC_SIGNING_KEYS/);
    });

    it('rejects a public key', () => {
      expect(() => withKeys({ OIDC_SIGNING_KEYS: signingKeys(...publicJwks([SIGNING_KEY]).keys) })).toThrow(/Not a valid RSA private key/);
    });

    it('rejects a key without a kid, or not for RS256', () => {
      const { kid: _kid, ...withoutKid } = SIGNING_KEY;

      expect(() => withKeys({ OIDC_SIGNING_KEYS: signingKeys(withoutKid) })).toThrow(/OIDC_SIGNING_KEYS\.keys\[0\]\.kid/);
      expect(() => withKeys({ OIDC_SIGNING_KEYS: signingKeys({ ...SIGNING_KEY, alg: 'RS512' }) })).toThrow(/OIDC_SIGNING_KEYS\.keys\[0\]\.alg/);
    });

    it('rejects a key whose private members do not form a key', () => {
      expect(() => withKeys({ OIDC_SIGNING_KEYS: signingKeys({ ...SIGNING_KEY, n: OLD_SIGNING_KEY.n }) })).toThrow(/Not a valid RSA private key/);
    });

    it('rejects a cookie key shorter than 32 characters', () => {
      expect(() => withKeys({ OIDC_COOKIE_KEYS: `${COOKIE_KEY},too-short` })).toThrow(/at least 32 characters[\s\S]*OIDC_COOKIE_KEYS/);
    });

    it('requires both in production when sign-in is on', () => {
      const production = { ...PRODUCTION, ...UPSTREAM, OIDC_ISSUER: 'https://api.example.org' };

      expect(() => load(production)).toThrow(/OIDC_SIGNING_KEYS[\s\S]*OIDC_COOKIE_KEYS/);
      expect(() => load({ ...production, OIDC_SIGNING_KEYS: KEYS.OIDC_SIGNING_KEYS })).toThrow(/OIDC_COOKIE_KEYS/);
      expect(load({ ...production, ...KEYS }).auth?.signingKeys).toEqual([SIGNING_KEY]);
    });

    it('generates throwaway keys when unset in test and development', () => {
      for (const NODE_ENV of ['test', 'development']) {
        const auth = load({ ...UPSTREAM, NODE_ENV }).auth;

        expect(auth?.signingKeys).toEqual([expect.objectContaining({ kty: 'RSA', alg: 'RS256', use: 'sig', kid: expect.any(String), d: expect.any(String) })]);
        expect(auth?.cookieKeys).toEqual([expect.stringMatching(/^[\w-]{43}$/)]);
      }
    });
  });

  it('reads admins from ADMIN_USERS as a comma-separated list, nobody when unset', () => {
    expect(load({ ADMIN_USERS: ' alice@upstream , ,bob@upstream ' }).adminUsers).toEqual(['alice@upstream', 'bob@upstream']);
    expect(load({}).adminUsers).toEqual([]);
  });

  describe('ENROLLMENT_URL', () => {
    const LICENCE = 'https://example.org/licenses/restricted#A';

    it('offers no enrolment URL when unset or empty', () => {
      expect(load({}).enrollmentUrl).toBeUndefined();
      expect(load({ ENROLLMENT_URL: '' }).enrollmentUrl).toBeUndefined();
    });

    it('fills every {licenseId} with the URL-encoded licence id', () => {
      const { enrollmentUrl } = load({ ENROLLMENT_URL: 'https://rems.example.org/apply-for?resource={licenseId}&return={licenseId}' });

      expect(enrollmentUrl?.(LICENCE)).toBe(
        'https://rems.example.org/apply-for?resource=https%3A%2F%2Fexample.org%2Flicenses%2Frestricted%23A&return=https%3A%2F%2Fexample.org%2Flicenses%2Frestricted%23A',
      );
    });

    it('rejects the old JavaScript template form, saying to use {licenseId}', () => {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the old form, literally
      expect(() => load({ ENROLLMENT_URL: 'https://rems.example.org/apply-for?resource=${licenseId}' })).toThrow(
        /Use \{licenseId\}, not \$\{licenseId\}[\s\S]*ENROLLMENT_URL/,
      );
    });

    it('rejects a value without {licenseId}', () => {
      expect(() => load({ ENROLLMENT_URL: 'https://rems.example.org/apply-for' })).toThrow(/\{licenseId\}[\s\S]*ENROLLMENT_URL/);
    });

    it('rejects a value that is not an absolute URL', () => {
      expect(() => load({ ENROLLMENT_URL: '/apply-for?resource={licenseId}' })).toThrow(/ENROLLMENT_URL/);
    });

    it('rejects {licenseId} where a licence id would not make a URL', () => {
      expect(() => load({ ENROLLMENT_URL: 'https://{licenseId}.rems.example.org/apply-for' })).toThrow(/ENROLLMENT_URL/);
    });

    it('keeps a literal ${ other than the old placeholder', () => {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal ${ in the URL
      const fragment = '#${x}';
      const { enrollmentUrl } = load({ ENROLLMENT_URL: `https://rems.example.org/apply-for?resource={licenseId}${fragment}` });

      expect(enrollmentUrl?.('A')).toBe(`https://rems.example.org/apply-for?resource=A${fragment}`);
    });

    it('requires an https ENROLLMENT_URL in production', () => {
      expect(() => load({ ...PRODUCTION, ENROLLMENT_URL: 'http://rems.example.org/apply-for?resource={licenseId}' })).toThrow(/https[\s\S]*ENROLLMENT_URL/);
    });
  });

  describe('ADMIN_ORIGIN', () => {
    const signIn = { ...UPSTREAM, ...KEYS, OIDC_ISSUER: 'https://api.example.org' };

    it('defaults to admin.localhost outside production', () => {
      expect(load({}).adminOrigin).toBe('http://admin.localhost:8080');
      expect(load({ NODE_ENV: 'test' }).adminOrigin).toBe('http://admin.localhost:8080');
    });

    it('is unset by default in production, and read as an origin', () => {
      expect(load({ ...PRODUCTION, ...signIn }).adminOrigin).toBeUndefined();
      expect(load({ ...PRODUCTION, ...signIn, ADMIN_ORIGIN: 'https://admin.example.org/' }).adminOrigin).toBe('https://admin.example.org');
    });

    it('rejects an ADMIN_ORIGIN that is not an origin, or not https in production', () => {
      expect(() => load({ ADMIN_ORIGIN: 'https://admin.example.org/admin' })).toThrow(/origin[\s\S]*ADMIN_ORIGIN/);
      expect(() => load({ ...PRODUCTION, ...signIn, ADMIN_ORIGIN: 'http://admin.example.org' })).toThrow(/https[\s\S]*ADMIN_ORIGIN/);
    });

    it('rejects an ADMIN_ORIGIN that is the issuer’s origin', () => {
      expect(() => load({ ...signIn, ADMIN_ORIGIN: 'https://api.example.org' })).toThrow(/OIDC_ISSUER[\s\S]*ADMIN_ORIGIN/);
    });
  });

  describe('OPEN_LICENSES', () => {
    it('is required in every environment, with no default', () => {
      for (const NODE_ENV of ['development', 'test', 'production']) {
        expect(() => load({ ...PRODUCTION, NODE_ENV, OPEN_LICENSES: undefined })).toThrow(/OPEN_LICENSES/);
      }
      expect(() => load({ OPEN_LICENSES: '' })).toThrow(/OPEN_LICENSES/);
      expect(() => load({ OPEN_LICENSES: ' , ' })).toThrow(/OPEN_LICENSES/);
    });

    it('reads the open licences as a comma-separated list', () => {
      const other = 'https://example.org/licenses/also-open';

      expect(load({ OPEN_LICENSES: ` ${OPEN} ,${other}` }).openLicenses).toEqual([OPEN, other]);
    });
  });

  describe('DEFAULT_LICENSE_NAME', () => {
    const DEFAULT_LICENSE = 'https://example.org/licenses/default';

    it('is required with DEFAULT_LICENSE', () => {
      expect(() => load({ DEFAULT_LICENSE })).toThrow(/DEFAULT_LICENSE_NAME/);
    });

    it('names the default licence', () => {
      const config = load({ DEFAULT_LICENSE, DEFAULT_LICENSE_NAME: 'Default' });

      expect(config.defaultLicense).toBe(DEFAULT_LICENSE);
      expect(config.defaultLicenseName).toBe('Default');
    });

    it('is not needed without DEFAULT_LICENSE', () => {
      expect(load({}).defaultLicenseName).toBe('');
    });
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => load({ NODE_ENV: 'staging' })).toThrow();
  });
});
