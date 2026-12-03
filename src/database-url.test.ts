import { describe, expect, it } from 'vitest';
import { loadDatabaseUrl } from './database-url.ts';

describe('loadDatabaseUrl', () => {
  it('needs no other configuration', () => {
    expect(loadDatabaseUrl({})).toBe('postgresql://huexolotl:huexolotl@localhost:5432/huexolotl');
    expect(loadDatabaseUrl({ NODE_ENV: 'test' })).toBe('postgresql://huexolotl:huexolotl@localhost:5432/huexolotl_test');
    expect(loadDatabaseUrl({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://prod/huexolotl' })).toBe('postgresql://prod/huexolotl');
  });

  it('requires DATABASE_URL in production, treating empty as unset', () => {
    expect(() => loadDatabaseUrl({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(() => loadDatabaseUrl({ NODE_ENV: 'production', DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
});
