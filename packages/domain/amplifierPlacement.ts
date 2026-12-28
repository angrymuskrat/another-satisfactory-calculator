import type { ConstructionGroup } from './construction';
import type { Message } from './messages';

export interface AmplifierRow { id: string; recipeId: string; buildingId: string; name: Message; count: number; perMachine: number; total: number }

export function amplifierPlacement(production: readonly ConstructionGroup[]): AmplifierRow[] {
  return production.filter(group => (group.somersloops ?? 0) > 0)
    .map(group => ({ id: group.id, recipeId: group.recipeId ?? '', buildingId: group.buildingId, name: group.name, count: group.count, perMachine: group.somersloops!, total: group.count * group.somersloops! }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

export type AmplifierRemainder = { kind: 'none' } | { kind: 'optimal' | 'approximate'; left: number };

export function amplifierRemainder(status: 'optimal' | 'approximate', used: number, budget: number): AmplifierRemainder {
  return used >= budget ? { kind: 'none' } : { kind: status, left: budget - used };
}
