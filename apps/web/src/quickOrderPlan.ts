import { createDefaultPlan } from '../../../packages/domain/defaults';
import { orderDependencies } from '../../../packages/domain/dependencies';
import type { ConstructionGroup } from '../../../packages/domain/construction';
import type { Catalog, Item, Plan } from '../../../packages/domain/types';

export function quickOrderPlan(catalog: Catalog, product: Item, rate: number, name = product.name): Plan {
  const defaults = createDefaultPlan(catalog, name);
  return {
    ...defaults,
    mode: 'target',
    targets: [{ itemId: product.id, rate, weight: 1, scale: 1 }],
    sources: [],
    settings: { ...defaults.settings, resourcePolicy: 'unlimited-unlisted' },
  };
}

export function productionBlocks(production: ConstructionGroup[]) {
  const active = production.filter(group => group.activeDuty > 0);
  return orderDependencies(active.map(group => ({
    recipeId: group.id, inputs: group.averageInputs, outputs: group.averageOutputs,
  }))).map(block => ({ cyclic: block.cyclic, groups: active.filter(group => block.recipeIds.includes(group.id)) }));
}

export function firstProductionBlock(production: ConstructionGroup[]) {
  return productionBlocks(production)[0] ?? null;
}
