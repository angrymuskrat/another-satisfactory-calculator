import { beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { buildConstruction } from '../packages/domain/construction';
import { amplifierPlacement, amplifierRemainder } from '../packages/domain/amplifierPlacement';
import { fixture } from './p2Fixture';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

function placement(edit: (plan: ReturnType<typeof fixture>['plan']) => void) {
  const { catalog, plan } = fixture(); edit(plan);
  const result = solve(catalog, plan, highs);
  expect(result.status).toBe('optimal');
  return { result, rows: amplifierPlacement(buildConstruction(catalog, plan, result).production) };
}

describe('размещение петлевиков', () => {
  it('один петлевик из запаса стоит на одном конструкторе', () => {
    const { result, rows } = placement(plan => { plan.somersloopBudget = 1; });
    expect(rows).toMatchObject([{ recipeId: 'plate', buildingId: 'constructor', count: 1, perMachine: 1, total: 1 }]);
    expect(rows.reduce((sum, row) => sum + row.total, 0)).toBe(result.somersloops);
  });
  it('без запаса список пуст', () => {
    const { result, rows } = placement(() => {});
    expect(rows).toEqual([]);
    expect(result.somersloops ?? 0).toBe(0);
  });
  it('построенная линия занимает петлевик на каждой из двух машин', () => {
    const { result, rows } = placement(plan => {
      plan.sources[0].limit = 120; plan.somersloopBudget = 2; plan.expansion = 'keep';
      plan.lines = [{ id: 'old', name: 'Первый цех', recipeId: 'plate', count: 2, clock: 100, somersloops: 1, duty: 1, locked: true }];
    });
    expect(rows).toMatchObject([{ id: 'line:old', count: 2, perMachine: 1, total: 2 }]);
    expect(result.somersloops).toBe(2);
  });
  it('строки идут по убыванию общего числа петлевиков', () => {
    const group = (id: string, count: number, somersloops: number) => ({ id, recipeId: id, buildingId: 'b', name: { key: 'construction.name' as const }, count, somersloops });
    const rows = amplifierPlacement([group('a', 1, 2), group('b', 3, 4), group('c', 5, 0)] as never);
    expect(rows.map(row => [row.id, row.total])).toEqual([['b', 12], ['a', 2]]);
  });
});

describe('остаток запаса петлевиков', () => {
  it('оптимальное решение называет остаток оптимальным', () => {
    expect(amplifierRemainder('optimal', 6, 10)).toEqual({ kind: 'optimal', left: 4 });
  });
  it('приближение называет остаток приближённым', () => {
    expect(amplifierRemainder('approximate', 6, 10)).toEqual({ kind: 'approximate', left: 4 });
  });
  it('занятый целиком запас и линии сверх нулевого запаса остатка не дают', () => {
    expect(amplifierRemainder('optimal', 10, 10)).toEqual({ kind: 'none' });
    expect(amplifierRemainder('approximate', 2, 0)).toEqual({ kind: 'none' });
  });
});
