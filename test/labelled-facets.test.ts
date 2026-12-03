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
const UNNAMED = 'arcp://name,labelled-unnamed';
const LOCAL = 'arcp://name,labelled-local';

const language = (id: string, name?: string): Part => ({ entity: { '@id': id, '@type': 'Language', ...(name && { name }) } });

/** A crate whose object's language and whose licence are crate-local, the language nameless */
const crateLocal = (id: string, name: string, licenceName: string) =>
  crate(collection(id, { name, hasMember: [`${id}/object`], licence: '#license' }), [
    object(`${id}/object`, { memberOf: id, inLanguage: { '@id': '#lang1' } }),
    language('#lang1'),
    licence('#license', { name: licenceName }),
  ]);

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
  crateLocal(UNNAMED, '', 'Unnamed Licence'),
  crateLocal(LOCAL, 'Local', 'Local Licence'),
);
const { search, capabilities, ids } = testbed;

type FacetValue = { name: string; label?: string; count: number };

let facets: Record<string, FacetValue[]>;

beforeAll(async () => {
  await testbed.indexOnly(FIRST, SECOND, NESTED, UNNAMED, LOCAL);
  ({ facets } = await search({ query: '' }));
});

const facet = (name: string) => (facets[name] as FacetValue[]).toSorted((a, b) => a.name.localeCompare(b.name));

describe('labelled facets', () => {
  it("label an absolute IRI value with the entity's name", () => {
    expect(facet('inLanguage')).toContainEqual({ name: KAURNA, label: 'Kaurna', count: 1 });
    expect(facet('communicationMode')).toEqual([{ name: SPOKEN, label: 'Spoken Language', count: 1 }]);
  });

  it("give a crate-local entity its name as the value, with no label, so two crates' `#english` are one value", () => {
    expect(facet('inLanguage')).toContainEqual({ name: 'English', count: 2 });
  });

  it("give a nameless crate-local entity its id under the crate root's as the value, labelled with its id, so two crates' `#lang1` are two values", () => {
    expect(facet('inLanguage')).toContainEqual({ name: `${UNNAMED}/#lang1`, label: '#lang1', count: 1 });
    expect(facet('inLanguage')).toContainEqual({ name: `${LOCAL}/#lang1`, label: '#lang1', count: 1 });
  });

  it('give a string itself as the value, with no label', () => {
    expect(facet('linguisticGenre')).toEqual([{ name: 'Narrative', count: 1 }]);
  });

  it('filter on the value', async () => {
    expect(await ids({ inLanguage: [KAURNA] })).toEqual([`${FIRST}/kaurna`]);
    expect(await ids({ inLanguage: ['English'] })).toEqual([`${FIRST}/english`, `${SECOND}/english`]);
  });
});

describe('the Collection facet', () => {
  it('labels a top collection with its name, read from its own crate by the crates below it', () => {
    expect(facet('rootCollection')).toEqual(
      [
        { name: FIRST, label: 'First Collection', count: 4 },
        { name: SECOND, count: 1 },
        { name: LOCAL, label: 'Local', count: 1 },
        { name: UNNAMED, count: 1 },
      ].toSorted((a, b) => a.name.localeCompare(b.name)),
    );
  });

  it('labels a top collection named with an empty string with its id, which leaves it unlabelled', async () => {
    expect(facet('rootCollection')).toContainEqual({ name: UNNAMED, count: 1 });
    expect(await ids({ rootCollection: [UNNAMED] })).toEqual([`${UNNAMED}/object`]);
  });
});

describe('the Licence facet', () => {
  it('is called Licence', async () => {
    expect((await capabilities()).facets.license.label).toBe('Licence');
  });

  it("labels a crate's licence with its name in the crate", () => {
    expect(facet('license')).toContainEqual({ name: OWN_LICENCE, label: 'Own Licence', count: 2 });
  });

  it("gives a crate-local licence its name as the value, so two crates' `#license` are two values", () => {
    expect(facet('license')).toContainEqual({ name: 'Unnamed Licence', count: 2 });
    expect(facet('license')).toContainEqual({ name: 'Local Licence', count: 2 });
  });

  it('labels the default licence of a crate with none with DEFAULT_LICENSE_NAME', () => {
    expect(facet('license')).toContainEqual({ name: DEFAULT_LICENCE, label: 'Default Licence', count: 2 });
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
    const { facets, filters } = await capabilities();

    expect(facets).not.toHaveProperty('memberOf');
    expect(filters).toHaveProperty('memberOf');
  });

  it("filters on an entity's parent", async () => {
    expect(await ids({ memberOf: [NESTED] })).toEqual([`${NESTED}/object`]);
  });
});

describe("an entity's aggregates", () => {
  const entity = async (id: string) =>
    (await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/entity/${encodeURIComponent(id)}` })).json();

  it('list communication modes as their Communication Mode facet values, so filtering on one finds the entity', async () => {
    const { communicationMode } = await entity(FIRST);

    expect(communicationMode).toEqual([SPOKEN]);
    expect(await ids({ communicationMode })).toEqual([`${FIRST}/kaurna`]);
  });

  it('list languages by name', async () => {
    expect((await entity(FIRST)).language).toEqual(['English', 'Kaurna']);
  });
});
