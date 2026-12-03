import { beforeAll, describe, expect, it } from 'vitest';
import { ocflTestbed } from './app.ts';
import { collection, crate, object } from './crate-builder.ts';

const TOP = 'arcp://name,sub-top';
const A = 'arcp://name,sub-a';
const C = 'arcp://name,sub-c';

const testbed = ocflTestbed(
  crate(collection(TOP, { name: 'Top', hasMember: [`${TOP}/direct`] }), [object(`${TOP}/direct`, { memberOf: TOP })]),
  crate(collection(A, { name: 'Part A', memberOf: TOP, hasMember: [`${A}/b`] }), [
    collection(`${A}/b`, { memberOf: A, hasMember: [`${A}/b/item`] }),
    object(`${A}/b/item`, { memberOf: `${A}/b` }),
  ]),
  crate(collection(C, { memberOf: A, hasMember: [`${C}/item`] }), [object(`${C}/item`, { memberOf: C })]),
);
const { search } = testbed;

beforeAll(async () => {
  await testbed.indexOnly(C, A, TOP);
});

const ids = async (filters: Record<string, string[]>) => (await search({ query: '', filters })).entities.map(({ id }: { id: string }) => id).sort();

describe('the Sub-Collection facet', () => {
  it('is declared', async () => {
    const { facets } = (await testbed.started.app.inject({ method: 'GET', url: `${testbed.started.config.prefix}/capabilities` })).json().search;

    expect(facets).toHaveProperty('subCollection');
  });

  it('finds what is below a collection directly under the top collection, in its crate and in crates below it, but not the collection', async () => {
    expect(await ids({ subCollection: [A] })).toEqual([`${A}/b`, `${A}/b/item`, C, `${C}/item`].sort());
  });

  it('gives the top collection and what is directly under it none', async () => {
    const values = (await search({ query: '', filters: { rootCollection: [TOP] } })).facets.subCollection;

    expect(values).toEqual([{ name: A, label: 'Part A', count: 4 }]);
    expect(await ids({ rootCollection: [TOP] })).toContain(`${TOP}/direct`);
  });
});
