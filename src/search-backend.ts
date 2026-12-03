import type { Client } from '@opensearch-project/opensearch';
import type { FacetBucket, FieldDeclarations, SearchDocument } from 'arocapi';
import { OpenSearchBackend } from 'arocapi/search/opensearch';
import { config } from './configuration.ts';

const fields = {
  name: { type: 'text', label: 'Name', weight: 3, advanced: true, sort: true },
  description: { type: 'text', label: 'Description', advanced: true },
  text: { type: 'text', label: 'Text', advanced: true },
  entityType: { type: 'keyword', label: 'Entity Type', filter: true },
  recordType: { type: 'keyword', label: 'Record Type', facet: true },
  inLanguage: { type: 'labelled', label: 'Language', basic: true, weight: 1, advanced: true, facet: true },
  communicationMode: { type: 'labelled', label: 'Communication Mode', facet: true },
  linguisticGenre: { type: 'labelled', label: 'Linguistic Genre', facet: true },
  annotationType: { type: 'labelled', label: 'Annotation Type', facet: true },
  encodingFormat: { type: 'keyword', label: 'File Format', facet: true },
  rootCollection: { type: 'labelled', label: 'Collection', facet: true },
  subCollection: { type: 'labelled', label: 'Sub-Collection', facet: true },
  memberOf: { type: 'keyword', label: 'Member Of', filter: true },
  license: { type: 'labelled', label: 'Licence', facet: true },
  datePublished: { type: 'date', label: 'Date Published', filter: true, sort: true },
  dateCreated: { type: 'date', label: 'Date Created', filter: true, sort: true },
  temporalCoverage: { type: 'date', label: 'Temporal Coverage', filter: true },
  location: { type: 'geo' },
} as const satisfies FieldDeclarations;

export type Document = SearchDocument<typeof fields>;

/** A facet value labelled by itself, as a crate-local entity or a string is indexed, has no label */
const withoutOwnLabel = (bucket: FacetBucket): FacetBucket => (bucket.label === bucket.name ? { name: bucket.name, count: bucket.count } : bucket);

export const createSearchBackend = (client: Client) => {
  const backend = OpenSearchBackend({
    client,
    fields,
    indexName: config.search.entityIndex,
    indexSettings: { auto_expand_replicas: '0-1', max_result_window: 100000 },
    facetSize: { default: 20, max: 1000 },
  });
  return {
    ...backend,
    search: async (...args: Parameters<typeof backend.search>) => {
      const { facets, ...result } = await backend.search(...args);
      // OpenSearch always returns facets
      const buckets = Object.entries(facets as Record<string, FacetBucket[]>);
      return { ...result, facets: Object.fromEntries(buckets.map(([name, values]) => [name, values.map(withoutOwnLabel)])) };
    },
  };
};

export type SearchBackend = ReturnType<typeof createSearchBackend>;

/** Creates the search index if it is missing, as each worker does on starting */
export async function prepareSearchIndex(search: SearchBackend) {
  try {
    await search.createIndex();
  } catch (error) {
    // Another worker created it after this one found it missing: check its mapping instead
    if ((error as { meta?: { body?: { error?: { type?: string } } } }).meta?.body?.error?.type !== 'resource_already_exists_exception') {
      throw error;
    }
    await search.createIndex();
  }
}

/** Makes changes searchable now, rather than at OpenSearch's next periodic refresh */
export const refreshSearchIndex = (client: Client, index = config.search.entityIndex) => client.indices.refresh({ index, ignore_unavailable: true });

/** Deletes the search index and every document in it */
export const deleteSearchIndex = (client: Client, index = config.search.entityIndex) => client.indices.delete({ index, ignore_unavailable: true });
