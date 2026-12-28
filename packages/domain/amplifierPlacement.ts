import type { ConstructionGroup } from './construction';
import type { Message } from './messages';
import type { Plan, Result } from './types';

export interface AmplifierRow { id: string; recipeId: string; buildingId: string; name: Message; count: number; perMachine: number; total: number }

export function amplifierPlacement(production: readonly ConstructionGroup[]): AmplifierRow[] {
  return production.filter(group => (group.somersloops ?? 0) > 0)
    .map(group => ({ id: group.id, recipeId: group.recipeId ?? '', buildingId: group.buildingId, name: group.name, count: group.count, perMachine: group.somersloops!, total: group.count * group.somersloops! }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

export type AmplifierRemainder = { kind: 'none' } | { kind: 'fixed-lines' | 'edited' | 'unfinished' | 'unproven' | 'optimal'; left: number };

/**
 * Why part of the stock is unused. `approximate` alone does not mean an interrupted search: fitted clocks and
 * a manual machine count give the same status. "Keep" comes first because there the solver places none at all.
 */
export function amplifierRemainder(plan: Plan, result: Pick<Result, 'status' | 'searchProgress' | 'somersloops'>, edited: boolean): AmplifierRemainder {
  const left = (plan.somersloopBudget ?? 0) - (result.somersloops ?? 0);
  if (left <= 0) return { kind: 'none' };
  if (plan.expansion === 'keep' && plan.lines?.length) return { kind: 'fixed-lines', left };
  if (edited) return { kind: 'edited', left };
  if (result.searchProgress) return { kind: 'unfinished', left };
  return { kind: result.status === 'optimal' ? 'optimal' : 'unproven', left };
}
