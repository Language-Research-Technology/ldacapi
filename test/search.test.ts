import { beforeAll, describe, expect, it } from 'vitest';
import { ocflTestbed } from './app.ts';
import { collection, crate, file, object } from './crate-builder.ts';

const OBJECT = 'http://pcdm.org/models#Object';
const MEDIA = 'http://schema.org/MediaObject';
const ROOT = 'arcp://name,search';
const FORMATS = Array.from({ length: 25 }, (_, i) => `text/x-format-${i}`);

const testbed = ocflTestbed(
  crate(collection(ROOT, { dateCreated: ['1950', '1900'] }), [
    object(`${ROOT}/object`, { memberOf: ROOT, dateCreated: '1920', hasPart: ['data.txt', ...FORMATS.map((_, i) => `format-${i}.txt`)] }),
    file('data.txt', { content: 'Some text', encodingFormat: 'text/plain', isPartOf: `${ROOT}/object` }),
    ...FORMATS.map((encodingFormat, i) => file(`format-${i}.txt`, { content: 'Formatted', encodingFormat, isPartOf: `${ROOT}/object` })),
  ]),
);
const { search } = testbed;

beforeAll(async () => {
  await testbed.indexOnly(ROOT);
});

const capabilities = async () => (await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/capabilities` })).json().search;

describe('facet sizes', () => {
  it('declares 20 values per facet by default, and up to 1000 on request', async () => {
    expect((await capabilities()).facetSize).toEqual({ default: 20, max: 1000 });
  });

  it('returns the default number of values for a facet with more', async () => {
    const { facets } = await search({ query: '' });

    expect(facets.encodingFormat).toHaveLength(20);
  });

  it('returns more values of one facet when asked', async () => {
    const { facets } = await search({ query: '', facetSize: { encodingFormat: 1000 } });

    expect(facets.encodingFormat.map(({ name }: { name: string }) => name)).toEqual(expect.arrayContaining([...FORMATS, 'text/plain']));
  });
});

describe('sorts', () => {
  it('declares name, datePublished and dateCreated, besides relevance', async () => {
    expect(Object.keys((await capabilities()).sorts).sort()).toEqual(['dateCreated', 'datePublished', 'name']);
  });

  it('sorts by dateCreated', async () => {
    const { entities } = await search({ query: '', sort: 'dateCreated', order: 'desc', limit: 2 });

    expect(entities.map(({ id }: { id: string }) => id)).toEqual([`${ROOT}/object`, ROOT]);
  });

  it('sorts and filters on the earliest of several dates created', async () => {
    const { entities } = await search({ query: '', sort: 'dateCreated', order: 'asc', limit: 1 });
    const { entities: in1900 } = await search({ query: '', filters: { dateCreated: { gte: '1900-01-01', lte: '1900-12-31' } } });

    expect(entities.map(({ id }: { id: string }) => id)).toEqual([ROOT]);
    expect(in1900.map(({ id }: { id: string }) => id)).toEqual([ROOT]);
  });
});

describe('basic search', () => {
  it('finds an entity by its id, first', async () => {
    const { entities } = await search({ query: `${ROOT}/object` });

    expect(entities[0].id).toBe(`${ROOT}/object`);
  });
});

describe('search by recordType and entityType', () => {
  it('declares a recordType facet, and entityType as a filter only', async () => {
    const response = await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/capabilities` });

    const { facets, filters } = response.json().search;
    expect(facets).toHaveProperty('recordType');
    expect(facets).not.toHaveProperty('entityType');
    expect(facets).not.toHaveProperty('type');
    expect(filters).toHaveProperty('entityType');
  });

  it("facets on a readable label for each entity's class", async () => {
    const { facets } = await search({ query: '' });

    expect(facets).not.toHaveProperty('entityType');
    const names = facets.recordType.map(({ name }: { name: string }) => name);
    expect(names).toEqual(expect.arrayContaining(['Collection', 'Object', 'File']));
    expect(names.some((name: string) => name.includes('://'))).toBe(false);
  });

  it('filters on recordType', async () => {
    const { total, entities } = await search({ query: '', filters: { recordType: ['File'] }, limit: 100 });

    expect(total).toBeGreaterThan(0);
    expect(entities.every(({ entityType }: { entityType: string }) => entityType === MEDIA)).toBe(true);
  });

  it('filters on entityType, agreeing with listing entities by entityType', async () => {
    const { total, entities } = await search({ query: '', filters: { entityType: [OBJECT] }, limit: 100 });
    const listed = (
      await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/entities?entityType=${encodeURIComponent(OBJECT)}&limit=100` })
    ).json();

    expect(total).toBeGreaterThan(0);
    expect(entities.every(({ entityType }: { entityType: string }) => entityType === OBJECT)).toBe(true);
    expect(entities.map(({ id }: { id: string }) => id).sort()).toEqual(listed.entities.map(({ id }: { id: string }) => id).sort());
  });
});
