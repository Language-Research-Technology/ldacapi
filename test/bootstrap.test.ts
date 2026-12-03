import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@opensearch-project/opensearch';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/configuration.ts';
import { prisma } from '../src/prisma.ts';
import { emptyEverything as emptyIndexes } from './app.ts';
import { collection, crate, writeCrates } from './crate-builder.ts';

const crateIds = [
  'arcp://name,bundled',
  'arcp://name,distributed_root',
  'arcp://name,distributed_content_restricted',
  'arcp://name,distributed_metadata_restricted',
];

const opensearch = new Client({ node: config.opensearchUrl });

const emptyEverything = () => emptyIndexes(prisma, opensearch);

/**
 * A new OCFL repository, imported by `pnpm crates:import --mode sync` from `source` (test-data by default) with `args`,
 * and how to run `pnpm index` over it
 */
const repository = () => {
  let storage: string;
  const env = () => ({ ...process.env, OCFL_ROOT: join(storage, 'ocfl'), LOG_LEVEL: 'silent', DEFAULT_LICENSE: '' });
  /** Returns the import's exit status, run with exactly `args` */
  const importWith = async (args: string[], source?: (scratch: string) => Promise<string>) => {
    storage = await mkdtemp(join(tmpdir(), 'huexolotl-'));
    const sources = source ? [await source(storage)] : [];
    return spawnSync('node', ['scripts/crates-import.ts', ...args, ...sources], { env: env(), stdio: 'ignore' }).status;
  };
  return {
    importWith,
    /** Returns the import's exit status */
    create: (source?: (scratch: string) => Promise<string>, ...args: string[]) => importWith(['--mode', 'sync', ...args], source),
    /** Whether an import created the repository */
    exists: () => existsSync(join(storage, 'ocfl')),
    index: (...args: string[]) => spawnSync('node', ['scripts/index.ts', ...args], { env: env(), stdio: 'ignore' }).status,
    remove: () => rm(storage, { recursive: true, force: true }),
  };
};

afterAll(async () => {
  await emptyEverything();
  await Promise.all([prisma.$disconnect(), opensearch.close()]);
});

describe('import', () => {
  const testData = repository();
  let status: number | null;

  beforeAll(async () => {
    await emptyEverything();
    status = await testData.create();
  });

  afterAll(() => testData.remove());

  it('exits successfully', () => {
    expect(status).toBe(0);
  });

  it('indexes every crate into the database', async () => {
    const entities = await prisma.entity.findMany({ where: { id: { in: crateIds } }, select: { id: true } });

    expect(entities.map((entity) => entity.id).sort()).toEqual([...crateIds].sort());
  });

  it('indexes every crate into OpenSearch', async () => {
    const rows = await prisma.entity.findMany({ select: { id: true } });
    const ids = rows.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(crateIds));

    // Documents are searchable after OpenSearch's next refresh
    await vi.waitFor(async () => {
      const { body } = await opensearch.count({ index: config.search.entityIndex, body: { query: { ids: { values: ids } } } });
      expect(body.count).toBe(ids.length);
    });
  });

  it('records each crate as indexed at its head version', async () => {
    const records = await prisma.crateRecord.findMany({ where: { id: { in: crateIds } } });

    expect(records.map(({ indexedVersion }) => indexedVersion)).toEqual(crateIds.map(() => 1));
  });

  it('leaves indexed crates alone when every crate is indexed, unless forced to reindex them', async () => {
    const indexedAt = async () => (await prisma.crateRecord.findUniqueOrThrow({ where: { id: 'arcp://name,bundled' } })).indexedAt;
    const before = await indexedAt();

    expect(testData.index()).toBe(0);
    expect(await indexedAt()).toEqual(before);

    expect(testData.index('--force')).toBe(0);
    expect(await indexedAt()).not.toEqual(before);
  });
});

describe('import without a mode', () => {
  const unmoded = repository();

  afterEach(() => unmoded.remove());

  it.each([[[]], [['--mode', 'merge']]])('exits with an error before writing anything, given %j', async (args) => {
    expect(await unmoded.importWith(args)).not.toBe(0);

    expect(unmoded.exists()).toBe(false);
  });
});

describe('when a crate fails to index', () => {
  const FAILING = 'arcp://name,no-licence';
  const failing = repository();
  const crates = async (scratch: string) => {
    const source = join(scratch, 'crates');
    await writeCrates(source, [crate(collection(FAILING, { licence: null })), crate(collection('arcp://name,licensed'))]);
    return source;
  };
  const indexedVersions = async () => (await prisma.crateRecord.findMany({ orderBy: { id: 'asc' } })).map(({ id, indexedVersion }) => [id, indexedVersion]);

  beforeEach(emptyEverything);

  afterEach(() => failing.remove());

  it('import exits with an error, once it has indexed the rest', async () => {
    expect(await failing.create(crates)).toBe(1);

    expect(await indexedVersions()).toEqual([
      ['arcp://name,licensed', 1],
      [FAILING, null],
    ]);
  });

  it('indexing the repository in place exits with an error, once it has indexed the rest', async () => {
    expect(await failing.create(crates, '--no-index')).toBe(0);
    expect(await prisma.crateRecord.count()).toBe(0);

    expect(failing.index()).toBe(1);

    expect(await indexedVersions()).toEqual([
      ['arcp://name,licensed', 1],
      [FAILING, null],
    ]);
  });
});
