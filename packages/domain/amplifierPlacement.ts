import type { ConstructionGroup } from './construction';
import type { Message } from './messages';
import type { Plan, Result } from './types';

export interface AmplifierRow { id: string; recipeId: string; buildingId: string; name: Message; count: number; perMachine: number; total: number }

export function amplifierPlacement(production: readonly ConstructionGroup[]): AmplifierRow[] {
  return production.filter(group => (group.somersloops ?? 0) > 0)
    .map(group => ({ id: group.id, recipeId: group.recipeId ?? '', buildingId: group.buildingId, name: group.name, count: group.count, perMachine: group.somersloops!, total: group.count * group.somersloops! }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

export type AmplifierGoal = 'maximize' | Plan['settings']['objective'];
export type AmplifierRemainder = { kind: 'none' }
  | { kind: 'edited' | 'unfinished' | 'unproven' | 'variant' | 'fixed-lines'; left: number }
  | { kind: 'goal'; left: number; goal: AmplifierGoal };

/**
 * Why part of the stock is unused. Only a proven optimum blames the goal; `approximate` alone does not mean an
 * interrupted search: fitted clocks and a manual machine count give the same status.
 */
export function amplifierRemainder(plan: Plan, result: Pick<Result, 'status' | 'searchProgress' | 'somersloops'>, edited: boolean): AmplifierRemainder {
  const left = (plan.somersloopBudget ?? 0) - (result.somersloops ?? 0);
  if (left <= 0) return { kind: 'none' };
  if (edited) return { kind: 'edited', left };
  if (result.searchProgress) return { kind: 'unfinished', left };
  if (result.status !== 'optimal') return { kind: 'unproven', left };
  if (plan.settings.pareto) return { kind: 'variant', left };
  if (plan.expansion === 'keep' && plan.lines?.length) return { kind: 'fixed-lines', left };
  return { kind: 'goal', left, goal: plan.batch || plan.mode === 'target' ? plan.settings.objective : 'maximize' };
}
