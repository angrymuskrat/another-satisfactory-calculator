import type { Catalog, Plan } from '../domain/types';
import { productionConfigurations } from '../domain/production';
import { sourceCapacity } from '../domain/sourceCapacity';
import { add, type Expression, type Model } from './model';

/** Recipe flows with fractional, unbounded production. `available` is the external supply, not yet part of the balances. */
export function materialBalance(catalog: Catalog, plan: Plan, model: Model) {
  const balances = new Map<string, Expression>(catalog.items.map(i => [i.id, new Map()]));
  const recipes = productionConfigurations(catalog, plan).filter(c => c.duty !== 0).map(configuration => {
    const variable = model.variable();
    for (const i of configuration.recipe.inputs) add(balances.get(i.itemId)!, variable, -i.amount);
    for (const o of configuration.recipe.outputs) add(balances.get(o.itemId)!, variable, o.amount * configuration.boost);
    return { configuration, recipe: configuration.recipe, variable };
  });
  const supplied = new Map<string, number>();
  for (const s of plan.sources) supplied.set(s.itemId, (supplied.get(s.itemId) ?? 0) + (sourceCapacity(catalog, plan, s).limit ?? Infinity));
  const available = new Map(catalog.items.map(item => [item.id,
    Math.min(plan.settings.inputLimits?.[item.id] ?? Infinity, supplied.get(item.id) ?? (item.raw && plan.settings.resourcePolicy === 'unlimited-unlisted' ? Infinity : 0))]));
  return { balances, recipes, available };
}
