import { Client } from '@opensearch-project/opensearch';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from './configuration.ts';
import { createSearchBackend, deleteSearchIndex, prepareSearchIndex, type SearchBackend } from './search-backend.ts';

const opensearch = new Client({ node: config.opensearchUrl });
const search = createSearchBackend(opensearch);

/** Search whose first attempt to create the index fails with `error`, once another worker has created it */
const raced = (error: Error): SearchBackend => {
  let tries = 0;
  return {
    ...search,
    createIndex: async () => {
      await search.createIndex();
      if (tries++ === 0) {
        throw error;
      }
    },
  };
};

beforeEach(async () => {
  await deleteSearchIndex(opensearch);
});

afterAll(async () => {
  await opensearch.close();
});

const settingsOf = async () => {
  const { body } = await opensearch.indices.getSettings({ index: config.search.entityIndex, flat_settings: true });
  return body[config.search.entityIndex]?.settings;
};

describe('preparing the search index', () => {
  it('creates the index with its replica and result window settings, putting no index template', async () => {
    await opensearch.indices.deleteIndexTemplate({ name: config.search.entityIndex }).catch(() => {});

    await prepareSearchIndex(search);

    expect(await settingsOf()).toMatchObject({ 'index.auto_expand_replicas': '0-1', 'index.max_result_window': '100000' });
    const { body: templated } = await opensearch.indices.existsIndexTemplate({ name: config.search.entityIndex });
    expect(templated).toBe(false);
  });

  it('accepts an index created with the index template it used to put', async () => {
    const name = config.search.entityIndex;
    const settings = { index: { auto_expand_replicas: '0-1', max_result_window: 100000 } };
    await opensearch.indices.putIndexTemplate({ name, body: { index_patterns: [name], template: { settings } } });
    await prepareSearchIndex(search);
    await opensearch.indices.deleteIndexTemplate({ name });

    await expect(prepareSearchIndex(search)).resolves.toBeUndefined();
  });

  it('succeeds when another worker creates the index first', async () => {
    const exists = Object.assign(new Error('exists'), { meta: { body: { error: { type: 'resource_already_exists_exception' } } } });

    await expect(prepareSearchIndex(raced(exists))).resolves.toBeUndefined();
  });

  it('fails when creating the index fails for another reason', async () => {
    await expect(prepareSearchIndex(raced(new Error('Refused')))).rejects.toThrow('Refused');
  });
});
