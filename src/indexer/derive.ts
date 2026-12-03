import type { GeoPoint, LabelledValue } from 'arocapi';
import { type Entity, type RawEntity, ROCrate, Utils } from 'ro-crate';
import type { AccessControl } from '../access/access-control.ts';
import type { EntityMeta } from '../entity-meta.ts';
import { entityId, isAbsoluteIri } from '../repository/entity-id.ts';
import type { Document } from '../search-backend.ts';

/** A crate's root as the crates below it see it, and the collection it is a member of */
export type ParentCrate = { id: string; name?: string | undefined; collection: boolean; parent?: string | undefined };

/** What derivation needs besides the crate, looked up beforehand */
export type DeriveFacts = {
  /** The collections above the crate's root, each a parent crate's root, nearest first: the last is its top collection */
  parentCrates: readonly ParentCrate[];
  defaultLicense: string;
  defaultLicenseName: string;
  defaultMetadataLicense: string;
  isOpenLicence: (licenseId: string) => boolean;
  /** The size of each file the repository holds for the crate, by its path in the crate */
  heldFiles: ReadonlyMap<string, number>;
};

export type EntityRow = {
  id: string;
  name: string;
  description: string;
  entityType: string;
  memberOf: string | null;
  rootCollection: string | null;
  metadataLicenseId: string;
  contentLicenseId: string;
  meta: EntityMeta;
};

type FileRow = {
  id: string;
  filename: string;
  mediaType: string;
  /** Held: its size in the repository; described but not held: the leading integer of the stated `contentSize`, or 0 */
  size: number;
  /** Where the file is in the crate, when the crate holds it */
  path?: string;
};

export type DerivedEntity = {
  row: EntityRow;
  /** A person, organisation or software entity, which other crates may contain too; anything else this crate alone holds */
  shared: boolean;
  file?: FileRow;
  document: Document;
  /** The file whose text belongs in the document */
  textPath?: string;
};

/** Something odd in the crate that doesn't stop it being indexed */
type Warning = { msg: string } & Record<string, unknown>;

/** What the crate adds to Oni's aggregates for one entity: what is below it, and the values at or below it */
type Aggregate = {
  entityId: string;
  collections: number;
  objects: number;
  subCollections: number;
  files: number;
  language: string[];
  communicationMode: string[];
  mediaType: string[];
};

export type Derivation = {
  crateId: string;
  name: string | null;
  /** Whether the crate's metadata licence is open, so its copy of a shared entity wins over a restricted one */
  openMetadata: boolean;
  entities: DerivedEntity[];
  aggregates: Aggregate[];
  warnings: Warning[];
};

/** The LDaC profile each indexed type must conform to; a File needs none */
const PROFILES: Record<string, string> = {
  RepositoryCollection: 'https://w3id.org/ldac/profile#Collection',
  RepositoryObject: 'https://w3id.org/ldac/profile#Object',
  File: '',
  Person: 'https://w3id.org/ldac/profile#Person',
  Organization: 'https://w3id.org/ldac/profile#Organization',
  SoftwareApplication: 'https://w3id.org/ldac/profile#SoftwareApplication',
};

/** Types of shared entities, whose root collection is always null */
const UNPLACED = new Set(['Person', 'Organization', 'SoftwareApplication']);

const CLASS_LABELS: Record<string, string> = {
  'http://pcdm.org/models#Collection': 'Collection',
  'http://pcdm.org/models#Object': 'Object',
  'http://schema.org/MediaObject': 'File',
  'http://schema.org/Person': 'Person',
  'http://schema.org/Organization': 'Organisation',
  'http://schema.org/SoftwareApplication': 'Software Application',
};

/** The first string or `@id` of a JSON-LD value, which may be a single value or an array */
function firstStringOrId(values: unknown): string | undefined {
  for (const value of [values ?? []].flat()) {
    if (typeof value === 'string') {
      return value;
    } else if (typeof value === 'object' && value !== null && '@id' in value && typeof value['@id'] === 'string') {
      return value['@id'];
    }
  }
}

/** The entity's first type that we index, if it conforms to that type's profile */
function recordType(entity: Entity): string | undefined {
  const type = entity['@type'].find((t: string) => t in PROFILES);
  const profile = type && PROFILES[type];
  if (profile && !entity.conformsTo?.some((c: unknown) => firstStringOrId(c) === profile)) {
    return;
  }
  return type;
}

/** A readable label for a class URI, either schema.org scheme alike, falling back to its last segment */
const classLabel = (uri: string) =>
  CLASS_LABELS[uri.replace(/^https:\/\/schema\.org\//, 'http://schema.org/')] ?? uri.slice(Math.max(uri.lastIndexOf('#'), uri.lastIndexOf('/')) + 1);

/** A linked entity's name, falling back to its id; a literal as it is */
function labelOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'string' && value ? value : undefined;
  }
  const { name, '@id': id, '@value': literal } = value as { name?: unknown[]; '@id'?: string; '@value'?: unknown };
  return [name?.[0], literal, id].find((v): v is string => typeof v === 'string' && v !== '');
}

const labels = (entity: Entity, property: string) => [...new Set(((entity[property] ?? []) as unknown[]).map(labelOf).filter((v) => v !== undefined))];

/** The first non-empty string of an entity's names */
const nameOf = (entity: unknown) =>
  [(entity as { name?: unknown } | undefined)?.name ?? []].flat().find((name): name is string => typeof name === 'string' && name !== '');

/** arocapi's MAX_EXACT_LENGTH, which it doesn't export */
const MAX_LABELLED_LENGTH = 8191;

/** `value` as the search index holds it: its label cut short to fit, or none if the value itself doesn't fit */
const fitted = ({ value, label }: LabelledValue): LabelledValue | undefined =>
  value.length > MAX_LABELLED_LENGTH ? undefined : { value, label: label.slice(0, MAX_LABELLED_LENGTH) };

/**
 * An entity as a facet value: one with an absolute IRI as its id is that id, labelled by its name; a crate-local one its
 * name, labelled the same, so each crate's `#english` is one value, or if nameless its id under the crate root's
 */
function entityValue(crateId: string, id: string, name: string | undefined, namelessLabel = id): LabelledValue | undefined {
  if (isAbsoluteIri(id)) {
    return fitted({ value: id, label: name ?? namelessLabel });
  }
  return fitted(name ? { value: name, label: name } : { value: entityId(crateId, id), label: namelessLabel });
}

/** A facet value: a linked entity's (see `entityValue`), or a literal itself, labelled the same */
function labelledValue(crateId: string, value: unknown): LabelledValue | undefined {
  const id = linkId(value);
  if (typeof id === 'string') {
    return entityValue(crateId, id, nameOf(value));
  }
  const literal = labelOf(value);
  return literal ? fitted({ value: literal, label: literal }) : undefined;
}

const labelled = (crateId: string, entity: Entity, property: string) => {
  const found = new Map<string, LabelledValue>();
  for (const value of (entity[property] ?? []) as unknown[]) {
    const labelledAs = labelledValue(crateId, value);
    if (labelledAs && !found.has(labelledAs.value)) {
      found.set(labelledAs.value, labelledAs);
    }
  }
  return [...found.values()];
};

const DATE = /^\d{4}(-\d{2}(-\d{2}([Tt ]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})?)?)?)?$/;

/** The start of each date or date range (`2001/2005`) */
const dates = (entity: Entity, property: string) =>
  labels(entity, property)
    .map((value) => value.replace(/\/.*/, '').trim())
    .filter((value) => DATE.test(value));

const WKT_POINT = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/;

function pointOf(place: Record<string, unknown[] | undefined>): GeoPoint | undefined {
  const lat = Number(place.latitude?.[0]);
  const lng = Number(place.longitude?.[0]);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return { lat, lng };
  }
  for (const geo of [...(place.geo ?? []), ...(place.asWKT ?? [])]) {
    if (typeof geo === 'string') {
      const match = WKT_POINT.exec(geo);
      if (match) {
        return { lat: Number(match[2]), lng: Number(match[1]) };
      }
    } else if (geo && typeof geo === 'object') {
      const point = pointOf(geo as Record<string, unknown[] | undefined>);
      if (point) {
        return point;
      }
    }
  }
}

/** The first point of the entity's first place: the search backend holds one per entity */
function location(entity: Entity) {
  for (const place of [...(entity.contentLocation ?? []), ...(entity.spatialCoverage ?? [])]) {
    const point = typeof place === 'object' && place !== null ? pointOf(place as Record<string, unknown[] | undefined>) : undefined;
    if (point) {
      return point;
    }
  }
}

const isText = (entity: Entity) => entity.encodingFormat?.some((format: unknown) => typeof format === 'string' && format.startsWith('text/'));

/** A URI reference relative to the crate root as a decoded path, dropping any query or fragment */
function crateRelativePath(ref: string) {
  const path = new URL(ref, 'file:///').pathname.slice(1);
  if (!path) {
    return;
  }
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** The leading integer of a schema.org contentSize, which is text such as "14384 bytes", or 0 */
function statedSize(contentSize: unknown) {
  const size = Number.parseInt(String(contentSize), 10);
  return Number.isNaN(size) ? 0 : size;
}

const typed = (entity: Entity, type: string) => (entity['@type'] as string[]).includes(type);

const isFile = (entity: Entity) => typed(entity, 'File');

const isMember = (entity: Entity) => typed(entity, 'RepositoryCollection') || typed(entity, 'RepositoryObject');

/**
 * The entity's candidate parents, as raw ids: a collection or object's by `pcdm:memberOf`, else reverse `pcdm:hasMember`;
 * a file's by `isPartOf` or reverse `hasPart`, objects first. Others have none
 */
function parentCandidates(entity: Entity): string[] {
  const ids = (entities: Entity[]) => entities.map((e) => firstStringOrId(e)).filter((id): id is string => !!id);
  if (isFile(entity)) {
    const linked: Entity[] = [...(entity.isPartOf ?? []), ...entity['@reverse'].hasPart];
    const objects = linked.filter((e) => e['@type']?.includes('RepositoryObject'));
    return [...new Set(ids(objects.length > 0 ? objects : linked))];
  }
  if (isMember(entity)) {
    const memberOf = ids(entity['pcdm:memberOf'] ?? []);
    return [...new Set(memberOf.length > 0 ? memberOf : ids(entity['@reverse']['pcdm:hasMember']))];
  }
  return [];
}

/** The collection a crate's root is a member of, if any other */
export function parentCollection(crate: ROCrate): string | undefined {
  const [parent] = parentCandidates(crate.root).map((id) => entityId(crate.rootId, id));
  return parent && parent !== crate.rootId ? parent : undefined;
}

export const asParentCrate = (crate: ROCrate): ParentCrate => ({
  id: crate.rootId,
  name: nameOf(crate.root),
  collection: recordType(crate.root) === 'RepositoryCollection',
  parent: parentCollection(crate),
});

/** An entity as plain JSON-LD, every value but its id an array */
function asArrays(entity: Entity): RawEntity {
  return Object.fromEntries(Object.entries(entity.toJSON()).map(([key, value]) => [key, key === '@id' ? value : Utils.asArray(value)])) as RawEntity;
}

const STUB_KEYS = ['@id', '@type', 'name', 'description'];

/** A linked record as a virtual crate holds it: enough to show it, and the id to fetch the rest by */
function stub(entity: Entity) {
  const json = asArrays(entity);
  const keys = isFile(entity) ? [...STUB_KEYS, 'filename'] : STUB_KEYS;
  return Object.fromEntries(keys.filter((key) => key in json).map((key) => [key, json[key]])) as RawEntity;
}

/** The id a JSON-LD value links to, if it is a reference */
const linkId = (value: unknown) => (value as { '@id'?: unknown } | null | undefined)?.['@id'];

/** `value` linking to the indexed id of what it links to */
const indexedLink = (crateId: string, value: unknown) => {
  const id = linkId(value);
  return typeof id === 'string' ? { ...(value as object), '@id': entityId(crateId, id) } : value;
};

/** `entity` with its own id and every id it links to as the entity's indexed id */
function withIndexedIds(crateId: string, entity: RawEntity): RawEntity {
  return Object.fromEntries(
    Object.entries(entity).map(([key, value]) => [
      key,
      key === '@id' ? entityId(crateId, value as string) : (value as unknown[]).map((v) => indexedLink(crateId, v)),
    ]),
  ) as RawEntity;
}

/** How a virtual crate holds an entity that is linked to: a stub if it's a record, else a copy */
type LinkedForm = {
  /** Under the crate's own ids, to follow its links by */
  deposited: RawEntity;
  /** Under indexed ids, as it is served */
  served: RawEntity;
};

/** What every virtual crate of one crate draws on */
type Source = {
  crate: ROCrate;
  /** The crate root's `conformsTo`, as references to indexed ids */
  conformsTo: unknown[];
  /** The crate's content licence, as an indexed id */
  license: string;
  linkedForm: (entity: Entity) => LinkedForm;
};

/** The source of a crate's virtual crates, each linked entity's form made once however many entities link to it */
function sourceOf(crate: ROCrate, license: string): Source {
  const made = new Map<string, LinkedForm>();
  const linkedForm = (entity: Entity) => {
    let forms = made.get(entity['@id']);
    if (!forms) {
      const deposited = recordType(entity) ? stub(entity) : asArrays(entity);
      forms = { deposited, served: withIndexedIds(crate.rootId, deposited) };
      made.set(entity['@id'], forms);
    }
    return forms;
  };
  const conformsTo = Utils.asArray(crate.root.toJSON().conformsTo).map((value) => indexedLink(crate.rootId, value));
  return { crate, conformsTo, license: entityId(crate.rootId, license), linkedForm };
}

/** The entities in the crate that `values` link to, other than `selfId` and the crate's descriptor */
function linkedEntities(crate: ROCrate, selfId: string, values: unknown[]) {
  const found = new Map<string, Entity>();
  for (const value of values) {
    const linkedId = linkId(value);
    const linked = typeof linkedId === 'string' && linkedId !== selfId && linkedId !== crate.descriptor['@id'] && crate.getEntity(linkedId);
    if (linked) {
      found.set(linkedId, linked);
    }
  }
  return [...found.values()];
}

/**
 * What the virtual crate of `entity` holds besides it, as served: everything it links to, directly or through entities
 * that aren't records. A record is held as a stub, and what it links to is left out
 */
function reachable({ crate, linkedForm }: Source, entity: RawEntity) {
  const selfId = entity['@id'];
  const held = new Map<string, RawEntity>();
  const toFollow = [entity];
  for (const at of toFollow) {
    for (const linked of linkedEntities(crate, selfId, Object.values(at).flat())) {
      if (!held.has(linked['@id'])) {
        const { deposited, served } = linkedForm(linked);
        held.set(linked['@id'], served);
        if (!recordType(linked)) {
          toFollow.push(deposited);
        }
      }
    }
  }
  return held.values();
}

/** The virtual crate: a new crate with the entity, under its indexed id, as its root, and what it reaches up to records */
function virtualCrate(source: Source, entity: Entity, id: string, hidden: boolean) {
  const newCrate = new ROCrate({ '@context': source.crate['@context'] }, { array: true, duplicate: true });
  const json = asArrays(entity);
  for (const [key, value] of Object.entries(withIndexedIds(source.crate.rootId, json))) {
    if (key !== '@id') {
      newCrate.root[key] = value;
    }
  }
  for (const linked of reachable(source, json)) {
    newCrate.addEntity(linked);
  }
  newCrate.rootId = id;
  if (!entity['@type'].includes('Dataset')) {
    newCrate.root['@type'].push('Dataset');
  }
  if (!entity.conformsTo) {
    newCrate.root.conformsTo = source.conformsTo;
  }
  if (!entity.license) {
    newCrate.root.license = source.license;
  }
  if (hidden) {
    newCrate.root.display = false;
  }
  return newCrate.toJSON();
}

/** Every entity row, file row and search document a crate gives, by the derivation rules */
export function derive(crate: ROCrate, facts: DeriveFacts): Derivation {
  const crateId = crate.rootId;
  if (!isAbsoluteIri(crateId)) {
    throw new Error(`The crate's root id, ${crateId}, isn't an absolute IRI`);
  }
  const metadataLicense = firstStringOrId(crate.descriptor.license) || facts.defaultMetadataLicense;
  const crateLicense = firstStringOrId(crate.root.license) || facts.defaultLicense;
  if (!metadataLicense || !crateLicense) {
    throw new Error(`The crate has no ${metadataLicense ? 'licence' : 'metadata licence'}, and none is configured as the default`);
  }
  const idOf = (rawId: string) => entityId(crateId, rawId);
  const descriptorId = crate.descriptor['@id'];
  const parentCrates = new Map(facts.parentCrates.map((parent) => [parent.id, parent]));
  const warnings: Warning[] = [];
  const byId = new Map<string, Entity>();
  for (const entity of crate.entities()) {
    if (entity['@id'] === descriptorId) {
      continue;
    }
    const id = idOf(entity['@id']);
    if (parentCrates.has(id)) {
      const type = recordType(entity);
      if (type) {
        warnings.push({ msg: 'Describes a collection above it, which its own crate holds; left out', entityId: id, recordType: type });
      }
      continue;
    }
    byId.set(id, entity);
  }

  /** Each entity's candidate parents, the first its parent */
  const parentsOf = new Map([...byId].map(([id, entity]) => [id, parentCandidates(entity).map(idOf)]));
  const parentIds = facts.parentCrates.map(({ id }) => id);
  const aboveCrate = new Map(parentIds.map((id, i) => [id, parentIds[i + 1]]));
  const parentOf = (id: string) => (byId.has(id) ? (parentsOf.get(id) as string[])[0] : aboveCrate.get(id));

  const contentLicense = (id: string) => {
    const seen = new Set<string>();
    for (let at: string | undefined = id; at !== undefined && byId.has(at) && !seen.has(at); at = parentOf(at)) {
      seen.add(at);
      const own = firstStringOrId((byId.get(at) as Entity).license);
      if (own) {
        return own;
      }
    }
    return crateLicense;
  };

  const topCollection = parentIds.at(-1) ?? crateId;
  const collectionName = (id: string) => nameOf(byId.get(id)) ?? parentCrates.get(id)?.name ?? id;
  const isCollection = (id: string) => {
    const entity = byId.get(id);
    return entity ? recordType(entity) === 'RepositoryCollection' : (parentCrates.get(id) as ParentCrate).collection;
  };
  /** The collection directly below the top collection on each entity's chain of first parents, if the chain reaches it */
  const belowTop = new Map<string, string | undefined>();
  const belowTopOf = (id: string): string | undefined => {
    if (!belowTop.has(id)) {
      // Until found, so a cycle ends with none
      belowTop.set(id, undefined);
      const parent = parentOf(id);
      belowTop.set(id, parent === topCollection ? id : parent && belowTopOf(parent));
    }
    return belowTop.get(id);
  };
  /** The collection directly below the top collection on the entity's chain of first parents, if not the entity itself */
  const subCollectionOf = (id: string): LabelledValue | undefined => {
    const at = belowTopOf(id);
    if (!at || at === id || !isCollection(at)) {
      return;
    }
    return fitted({ value: at, label: collectionName(at) });
  };
  const licenceValues = new Map<string, LabelledValue | undefined>();
  const licenceValue = (licenseId: string) => {
    if (!licenceValues.has(licenseId)) {
      const namelessLabel = (licenseId === facts.defaultLicense && facts.defaultLicenseName) || licenseId;
      licenceValues.set(licenseId, entityValue(crateId, licenseId, nameOf(crate.getEntity(licenseId)), namelessLabel));
    }
    return licenceValues.get(licenseId);
  };
  const source = sourceOf(crate, crateLicense);
  const entities: DerivedEntity[] = [];
  const prefix = `${crateId}/`;
  const placed: Placed[] = [];
  let notHeld = 0;
  for (const [id, entity] of byId) {
    const type = recordType(entity);
    if (!type) {
      continue;
    }
    const parents = parentsOf.get(id) as string[];
    if (parents.length > 1) {
      warnings.push({ msg: 'Several candidate parents; using the first', entityId: id, parents });
    }
    const memberOf = parents[0] ?? null;
    const rootCollection = UNPLACED.has(type) || id === topCollection ? null : topCollection;
    const rootValue = rootCollection ? fitted({ value: rootCollection, label: collectionName(topCollection) }) : undefined;
    const subCollection = rootCollection ? subCollectionOf(id) : undefined;
    const contentLicenseId = contentLicense(id);
    const licence = licenceValue(contentLicenseId);
    const accessControl: AccessControl = facts.isOpenLicence(contentLicenseId) ? 'Public' : 'AuthorizationByApplication';
    const entityType: string = crate.getContextDefinition(type) || PROFILES[type];
    const name = entity.name?.join('; ') || id;
    const [datePublished] = dates(entity, 'datePublished');
    const [dateCreated] = dates(entity, 'dateCreated').sort();
    const point = location(entity);
    const language = labelled(crateId, entity, 'inLanguage');
    const communicationMode = labelled(crateId, entity, 'ldac:communicationMode');
    const mediaType = labels(entity, 'encodingFormat');
    if (!UNPLACED.has(type)) {
      // Oni shows the languages, and filters the Communication Mode facet on the modes
      const values = { language: language.map(({ label }) => label), communicationMode: communicationMode.map(({ value }) => value), mediaType };
      placed.push({ id, counted: COUNTED[type] as Counted, memberOf, values });
    }
    const cratePath = (id.startsWith(prefix) && crateRelativePath(id.slice(prefix.length))) || undefined;
    const heldSize = cratePath === undefined ? undefined : facts.heldFiles.get(cratePath);
    const path = heldSize === undefined ? undefined : cratePath;
    const unheldFile = type === 'File' && path === undefined;
    if (unheldFile) {
      notHeld++;
    }
    entities.push({
      row: {
        id,
        name,
        description: entity.description?.join('; ') || '',
        entityType,
        memberOf,
        rootCollection,
        metadataLicenseId: metadataLicense,
        contentLicenseId,
        meta: { rocrate: virtualCrate(source, entity, id, unheldFile), accessControl },
      },
      shared: UNPLACED.has(type),
      ...(type === 'File' && {
        file: {
          id,
          filename: (cratePath ?? id).split('/').pop() as string,
          mediaType: entity.encodingFormat?.find((v: unknown) => typeof v === 'string') || 'application/octet-stream',
          size: heldSize ?? statedSize(entity.contentSize?.[0]),
          ...(path && { path }),
        },
      }),
      document: {
        id,
        name,
        description: labels(entity, 'description'),
        entityType,
        recordType: classLabel(entityType),
        inLanguage: language,
        communicationMode,
        linguisticGenre: labelled(crateId, entity, 'ldac:linguisticGenre'),
        annotationType: labelled(crateId, entity, 'ldac:annotationType'),
        encodingFormat: mediaType,
        ...(rootValue && { rootCollection: rootValue }),
        ...(subCollection && { subCollection }),
        ...(memberOf && { memberOf }),
        ...(licence && { license: licence }),
        ...(datePublished && { datePublished }),
        ...(dateCreated && { dateCreated }),
        temporalCoverage: dates(entity, 'temporalCoverage'),
        ...(point && { location: point }),
      },
      ...(path && isText(entity) && { textPath: path }),
    });
  }
  if (notHeld > 0) {
    warnings.push({ msg: 'Files described but not held', count: notHeld });
  }
  return {
    crateId,
    name: nameOf(crate.root) ?? null,
    openMetadata: facts.isOpenLicence(metadataLicense),
    entities,
    aggregates: aggregates(placed, aboveCrate),
    warnings,
  };
}

type Counted = 'collections' | 'objects' | 'files';

type Listed = 'language' | 'communicationMode' | 'mediaType';

const COUNTED: Record<string, Counted> = { RepositoryCollection: 'collections', RepositoryObject: 'objects', File: 'files' };

/** A collection, object or file, as aggregates need it */
type Placed = { id: string; counted: Counted; memberOf: string | null; values: Record<Listed, string[]> };

type Totals = { counts: Record<Counted | 'subCollections', number>; lists: Record<Listed, Set<string>> };

/**
 * What the crate adds below each of its collections, objects and files, and below the ancestors it names outside
 * itself, following each entity's parent up through the parent crates
 */
function aggregates(placed: Placed[], aboveCrate: ReadonlyMap<string, string | undefined>): Aggregate[] {
  const parents = new Map<string, string | null | undefined>(aboveCrate);
  for (const { id, memberOf } of placed) {
    parents.set(id, memberOf);
  }
  const totals = new Map<string, Totals>();
  const totalsOf = (id: string) => {
    let found = totals.get(id);
    if (!found) {
      found = {
        counts: { collections: 0, objects: 0, subCollections: 0, files: 0 },
        lists: { language: new Set(), communicationMode: new Set(), mediaType: new Set() },
      };
      totals.set(id, found);
    }
    return found;
  };
  for (const { id, counted, memberOf, values } of placed) {
    const seen = new Set<string>();
    for (let at: string | null | undefined = id; at && !seen.has(at); at = parents.get(at)) {
      seen.add(at);
      const { counts, lists } = totalsOf(at);
      if (at !== id) {
        counts[counted]++;
        if (counted === 'collections' && at === memberOf) {
          counts.subCollections++;
        }
      }
      for (const listed of ['language', 'communicationMode', 'mediaType'] as const) {
        for (const value of values[listed]) {
          lists[listed].add(value);
        }
      }
    }
  }
  const sorted = (values: Set<string>) => [...values].sort();
  return [...totals].map(([entityId, { counts, lists }]) => ({
    entityId,
    ...counts,
    language: sorted(lists.language),
    communicationMode: sorted(lists.communicationMode),
    mediaType: sorted(lists.mediaType),
  }));
}
