import type { ConstructionGroup } from './construction';
import type { Message } from './messages';
import { usesPareto } from './searchDuration';
import type { Plan, Result } from './types';

export interface AmplifierRow { id: string; recipeId: string; buildingId: string; name: Message; count: number; perMachine: number; total: number }

export function amplifierPlacement(production: readonly ConstructionGroup[]): AmplifierRow[] {
  return production.filter(group => (group.somersloops ?? 0) > 0)
    .map(group => ({ id: group.id, recipeId: group.recipeId ?? '', buildingId: group.buildingId, name: group.name, count: group.count, perMachine: group.somersloops!, total: group.count * group.somersloops! }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

export type AmplifierRemainder = { kind: 'none' } | { kind: 'fixed-lines' | 'edited' | 'unfinished' | 'unproven' | 'variant' | 'optimal'; left: number };

/**
 * Why part of the stock is unused. `approximate` alone does not mean an interrupted search: fitted clocks and
 * a manual machine count give the same status. "Keep" comes first because there the solver places none at all.
 * A Pareto variant is optimal along its own direction, not for the plan's goal, so its optimum explains nothing.
 */
export function amplifierRemainder(plan: Plan, result: Pick<Result, 'status' | 'searchProgress' | 'somersloops'>, edited: boolean): AmplifierRemainder {
  const left = (plan.somersloopBudget ?? 0) - (result.somersloops ?? 0);
  if (left <= 0) return { kind: 'none' };
  if (plan.expansion === 'keep' && plan.lines?.length) return { kind: 'fixed-lines', left };
  if (edited) return { kind: 'edited', left };
  if (result.searchProgress) return { kind: 'unfinished', left };
  if (result.status !== 'optimal') return { kind: 'unproven', left };
  return { kind: usesPareto(plan) ? 'variant' : 'optimal', left };
}
