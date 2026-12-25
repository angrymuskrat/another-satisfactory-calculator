import type { Catalog, Plan } from './types';
import { extractors } from './extractors';
import { DomainError } from './messages';
import { parsePlan } from './validation';
import { validateWorldCatalog } from './worlds';

export function parseCatalogPlan(value: unknown, catalog: Catalog): Plan {
  return validateCatalogPlan(parsePlan(value), catalog);
}

export function validateCatalogPlan(plan: Plan, catalog: Catalog): Plan {
  if (plan.catalogVersion !== catalog.version) throw new DomainError('worldPlanValidation.catalogVersion');
  if (plan.recipeProgress?.unlockIds.some(id => !catalog.unlocks?.some(u => u.id === id))) throw new DomainError('worldPlanValidation.unknownSchemes');
  const items = new Set(catalog.items.map(item => item.id));
  if (Object.keys(plan.settings.inputLimits ?? {}).some(id => !items.has(id))) throw new DomainError('worldPlanValidation.unknownLimitItem');
  const recipes = new Set(catalog.recipes.map(recipe => recipe.id));
  const buildings = new Set(catalog.buildings.map(building => building.id));
  const extractorIds = new Set(extractors(catalog).map(extractor => extractor.id));
  if (plan.targets.some(target => !items.has(target.itemId)) || plan.sources.some(source => !items.has(source.itemId)) ||
      plan.batch?.items.some(item => !items.has(item.itemId)) || plan.exports?.some(item => !items.has(item.itemId)) ||
      plan.lines?.some(line => !recipes.has(line.recipeId)) || plan.settings.enabledRecipeIds.some(id => !recipes.has(id)) ||
      plan.settings.enabledBuildingIds.some(id => !buildings.has(id)) || plan.settings.disabledExtractorIds?.some(id => !extractorIds.has(id)) ||
      Object.keys(plan.settings.resourceWeights).some(id => !catalog.items.some(item => item.id === id && item.raw))) {
    throw new DomainError('worldPlanValidation.unknownIds');
  }
  if (!catalog.belts.some(belt => belt.id === plan.settings.beltId) || !catalog.pipes.some(pipe => pipe.id === plan.settings.pipeId)) throw new DomainError('worldPlanValidation.unknownTransport');
  if (plan.sources.some(source => source.kind === 'node' && !catalog.miners.some(miner => miner.id === source.minerId && miner.resourceIds.includes(source.itemId)))) throw new DomainError('worldPlanValidation.minerMismatch');
  if (plan.world) validateWorldCatalog(plan.world, catalog);
  return plan;
}
