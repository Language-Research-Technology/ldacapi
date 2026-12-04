import type { EntityVisibilityFilter, SearchVisibilityFilter } from 'arocapi';
import type { VisibilityRule } from './entity-meta.ts';
import { logger } from './logger.ts';
import type { searchFields } from './search-backend.ts';

const log = logger.child({ module: 'visibility' });

const crateVisibilityRules: readonly VisibilityRule[] = [
  { property: 'ards:gulyurr', crateValue: ['true'], searchValue: true },
  { property: "ards:dhaḻ'dhaḻ", crateValue: ['true'], searchValue: true },
  { property: 'ards:yuranhawuy', crateValue: ['false'], searchValue: false },
];

const personImage: VisibilityRule = {
  property: 'ards:personImage',
  crateValue: ['true'],
  searchValue: true,
  entityVisibility: false,
};

export const visibilityRules: readonly VisibilityRule[] = [...crateVisibilityRules, personImage];

export const entityVisibilityFilter: EntityVisibilityFilter = () => {
  const where = {
    NOT: {
      OR: visibilityRules
        .filter(({ entityVisibility = true }) => entityVisibility)
        .map(({ property, crateValue }) => ({
          meta: { path: ['visibility', property], array_contains: crateValue },
        })),
    },
  };
  log.debug({ where }, 'Applying entity visibility filter');
  return where;
};

export const searchVisibilityFilter: SearchVisibilityFilter<typeof searchFields> = () => ({
  NOT: visibilityRules.map(({ property, searchValue }) => ({ [property]: searchValue })),
});
