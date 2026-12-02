import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from './app.ts';

type OniConfiguration = { ui: { aggregations: { name: string }[]; search: { sorting: { value: string }[] } } };

let search: { facets: Record<string, unknown>; sorts: Record<string, unknown> };

beforeAll(async () => {
  const { app, prisma, config } = await buildTestApp({ LOG_LEVEL: 'silent' });
  search = (await app.inject({ method: 'GET', url: `${config.prefix}/capabilities` })).json().search;
  await app.close();
  await prisma.$disconnect();
});

describe.each(['deploy/oni/configuration.json', 'docker/oni/configuration.json'])("Oni's configuration in %s", (path) => {
  let oni: OniConfiguration;

  beforeAll(async () => {
    oni = JSON.parse(await readFile(path, 'utf8'));
  });

  it('only offers facets the API declares', () => {
    expect(oni.ui.aggregations.map(({ name }) => name).filter((name) => !Object.hasOwn(search.facets, name))).toEqual([]);
  });

  it('only offers sorts the API declares', () => {
    const sorts = ['relevance', ...Object.keys(search.sorts)];

    expect(oni.ui.search.sorting.map(({ value }) => value).filter((value) => !sorts.includes(value))).toEqual([]);
  });
});
