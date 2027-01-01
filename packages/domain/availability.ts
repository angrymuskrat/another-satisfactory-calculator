import type { Catalog, Plan, Source } from './types';
import { extractorDisabled } from './extractors';
import { validatePlanSharedQuotas, validatePlanSharedResources } from './sharedResources';
import { DomainError } from './messages';

const withoutFlow = (sources: Source[], unavailable: (source: Source) => boolean) => sources.map(s => unavailable(s) ? { ...s, limit: 0 } : s);

/** A world snapshot only restricts local choices; it cannot silently unlock them. */
export function effectivePlan(catalog: Catalog, plan: Plan): Plan {
  validatePlanSharedResources(plan);
  validatePlanSharedQuotas(plan);
  const disabled = (source: Source) => extractorDisabled(plan.settings, source);
  if (!plan.world) return plan.sources.some(disabled) ? { ...plan, sources: withoutFlow(plan.sources, disabled) } : plan;
  const world = plan.world;
  const transport = (kind: 'belts' | 'pipes', localId: string, worldId: string) => {
    const local = catalog[kind].find(t => t.id === localId);
    const unlocked = catalog[kind].find(t => t.id === worldId);
    if (!local || !unlocked) throw new DomainError('availability.transportMissing');
    return local.rate <= unlocked.rate ? local.id : unlocked.id;
  };
  if (!world.overclockUnlocked && (plan.settings.clock > 100 || plan.sources.some(s => s.kind !== 'flow' && s.clock > 100) || (plan.expansion !== 'rebuild' && plan.lines?.some(l => l.clock > 100)))) {
    throw new DomainError('availability.overclockLocked');
  }
  if (plan.sources.some(s => s.kind === 'well') && !world.unlockedMilestoneIds.includes('p2:resource-wells')) throw new DomainError('availability.wellsLocked');
  if (((plan.somersloopBudget ?? 0) > 0 || (plan.expansion !== 'rebuild' && plan.lines?.some(l => l.somersloops > 0))) && !world.unlockedMilestoneIds.includes('p2:production-amplifier')) throw new DomainError('availability.amplifiersLocked');
  if (world.unlockedRecipeIds.some(id => !catalog.recipes.some(r => r.id === id))
    || world.unlockedBuildingIds.some(id => !catalog.buildings.some(b => b.id === id) && !catalog.miners.some(m => m.id === id))) {
    throw new DomainError('availability.unknownUnlocks');
  }
  return { ...plan,
    sources: withoutFlow(plan.sources, s => disabled(s) || s.kind === 'node' && !world.unlockedBuildingIds.includes(s.minerId)),
    settings: { ...plan.settings,
    enabledRecipeIds: plan.settings.enabledRecipeIds.filter(id => world.unlockedRecipeIds.includes(id)),
    enabledBuildingIds: plan.settings.enabledBuildingIds.filter(id => world.unlockedBuildingIds.includes(id)),
    beltId: transport('belts', plan.settings.beltId, world.beltId),
    pipeId: transport('pipes', plan.settings.pipeId, world.pipeId),
  } };
}
