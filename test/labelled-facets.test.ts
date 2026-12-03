import { beforeAll, describe, expect, it } from 'vitest';
import { ocflTestbedWith } from './app.ts';
import { collection, crate, licence, object, type Part } from './crate-builder.ts';

const FIRST = 'arcp://name,labelled-first';
const SECOND = 'arcp://name,labelled-second';
const KAURNA = 'https://glottolog.org/resource/languoid/id/kaur1267';
const SPOKEN = 'https://w3id.org/ldac/terms#SpokenLanguage';
const NESTED = 'arcp://name,labelled-nested';
const OWN_LICENCE = 'https://example.org/licences/own';
const DEFAULT_LICENCE = 'https://example.org/licences/default';

const language = (id: string, name: string): Part => ({ entity: { '@id': id, '@type': 'Language', name } });

const testbed = ocflTestbedWith(
  { DEFAULT_LICENSE: DEFAULT_LICENCE, DEFAULT_LICENSE_NAME: 'Default Licence' },
  crate(collection(FIRST, { name: 'First Collection', hasMember: [`${FIRST}/kaurna`, `${FIRST}/english`] }), [
    object(`${FIRST}/kaurna`, {
      name: 'A story',
      memberOf: FIRST,
      inLanguage: { '@id': KAURNA },
      'ldac:communicationMode': { '@id': SPOKEN },
      'ldac:linguisticGenre': 'Narrative',
    }),
    object(`${FIRST}/english`, { name: 'A song', memberOf: FIRST, inLanguage: { '@id': '#english' } }),
    language(KAURNA, 'Kaurna'),
    language('#english', 'English'),
    { entity: { '@id': SPOKEN, '@type': 'DefinedTerm', name: 'Spoken Language' } },
  ]),
  crate(collection(SECOND, { hasMember: [`${SECOND}/english`], licence: OWN_LICENCE }), [
    object(`${SECOND}/english`, { name: 'A letter', memberOf: SECOND, inLanguage: { '@id': '#english' } }),
    language('#english', 'English'),
    licence(OWN_LICENCE, { name: 'Own Licence' }),
  ]),
  crate(collection(NESTED, { name: 'Nested Collection', memberOf: FIRST, hasMember: [`${NESTED}/object`], licence: null }), [
    object(`${NESTED}/object`, { name: 'A diary', memberOf: NESTED }),
  ]),
);
const { search } = testbed;

beforeAll(async () => {
  await testbed.indexOnly(FIRST, SECOND, NESTED);
});

type FacetValue = { name: string; label?: string; count: number };

const facet = async (name: string) => ((await search({ query: '' })).facets[name] as FacetValue[]).sort((a, b) => a.name.localeCompare(b.name));

describe('labelled facets', () => {
  it("label an absolute IRI value with the entity's name", async () => {
    expect(await facet('inLanguage')).toContainEqual({ name: KAURNA, label: 'Kaurna', count: 1 });
    expect(await facet('communicationMode')).toEqual([{ name: SPOKEN, label: 'Spoken Language', count: 1 }]);
  });

  it("give a crate-local entity its name as the value, with no label, so two crates' `#english` are one value", async () => {
    expect(await facet('inLanguage')).toContainEqual({ name: 'English', count: 2 });
  });

  it('give a string itself as the value, with no label', async () => {
    expect(await facet('linguisticGenre')).toEqual([{ name: 'Narrative', count: 1 }]);
  });

  it('filter on the value', async () => {
    const ids = async (filters: Record<string, string[]>) => (await search({ query: '', filters })).entities.map(({ id }: { id: string }) => id).sort();

    expect(await ids({ inLanguage: [KAURNA] })).toEqual([`${FIRST}/kaurna`]);
    expect(await ids({ inLanguage: ['English'] })).toEqual([`${FIRST}/english`, `${SECOND}/english`]);
  });
});

describe('the Collection facet', () => {
  it('labels a top collection with its name, read from its own crate by the crates below it', async () => {
    expect(await facet('rootCollection')).toEqual([
      { name: FIRST, label: 'First Collection', count: 4 },
      { name: SECOND, count: 1 },
    ]);
  });
});

describe('the Licence facet', () => {
  it("labels a crate's licence with its name in the crate", async () => {
    expect(await facet('license')).toContainEqual({ name: OWN_LICENCE, label: 'Own Licence', count: 2 });
  });

  it('labels the default licence of a crate with none with DEFAULT_LICENSE_NAME', async () => {
    expect(await facet('license')).toContainEqual({ name: DEFAULT_LICENCE, label: 'Default Licence', count: 2 });
  });
});

describe('basic search', () => {
  it("finds entities by their language's name", async () => {
    const { entities } = await search({ query: 'Kaurna' });

    expect(entities.map(({ id }: { id: string }) => id)).toEqual([`${FIRST}/kaurna`]);
  });
});

describe('Member Of', () => {
  it('is a filter, not a facet', async () => {
    const { facets, filters } = (await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/capabilities` })).json().search;

    expect(facets).not.toHaveProperty('memberOf');
    expect(filters).toHaveProperty('memberOf');
  });

  it("filters on an entity's parent", async () => {
    const { entities } = await search({ query: '', filters: { memberOf: [NESTED] } });

    expect(entities.map(({ id }: { id: string }) => id)).toEqual([`${NESTED}/object`]);
  });
});

describe("an entity's aggregates", () => {
  const entity = async (id: string) =>
    (await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/entity/${encodeURIComponent(id)}` })).json();

  it('list communication modes as their Communication Mode facet values, so filtering on one finds the entity', async () => {
    const { communicationMode } = await entity(FIRST);
    const { entities } = await search({ query: '', filters: { communicationMode } });

    expect(communicationMode).toEqual([SPOKEN]);
    expect(entities.map(({ id }: { id: string }) => id)).toEqual([`${FIRST}/kaurna`]);
  });

  it('list languages by name', async () => {
    expect((await entity(FIRST)).language).toEqual(['English', 'Kaurna']);
  });
});
