import { beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { buildConstruction } from '../packages/domain/construction';
import { amplifierPlacement, amplifierRemainder } from '../packages/domain/amplifierPlacement';
import type { Plan } from '../packages/domain/types';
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
  const solved = (edit: (plan: Plan) => void) => {
    const { catalog, plan } = fixture(); edit(plan);
    const result = solve(catalog, plan, highs);
    return { plan, result };
  };
  const order = (plan: Plan) => { plan.mode = 'target'; plan.targets[0].rate = 40; plan.settings.objective = 'buildings'; plan.sources[0].limit = 120; plan.somersloopBudget = 3; };

  it('доказанный оптимум объясняет остаток целью плана', () => {
    const { plan, result } = solved(order);
    expect(result.status).toBe('optimal');
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'goal', left: 2, goal: 'buildings' });
  });
  it('максимум выпуска назван целью, занятый целиком запас остатка не даёт', () => {
    const limited = solved(plan => { plan.somersloopBudget = 3; });
    expect(limited.result.somersloops).toBe(1);
    expect(amplifierRemainder(limited.plan, limited.result, false)).toEqual({ kind: 'goal', left: 2, goal: 'maximize' });
    const exact = solved(plan => { plan.somersloopBudget = 1; });
    expect(amplifierRemainder(exact.plan, exact.result, false)).toEqual({ kind: 'none' });
  });
  it('подбор частот завершён, но оптимум не доказан: остаток не списывается на недосчитанный расчёт', () => {
    const { plan, result } = solved(plan => { order(plan); plan.settings.objective = 'smooth-power'; });
    expect(result.status).toBe('approximate');
    expect(result.searchProgress).toBeUndefined();
    expect(amplifierRemainder(plan, result, false)).toMatchObject({ kind: 'unproven' });
  });
  it('прерванный поиск назван недосчитанным', () => {
    const { plan, result } = solved(order);
    expect(amplifierRemainder(plan, { ...result, status: 'approximate', searchProgress: { completedTiers: 1 } }, false)).toEqual({ kind: 'unfinished', left: 2 });
  });
  it('ручная правка числа машин объясняет остаток сама', () => {
    const { plan, result } = solved(order);
    expect(amplifierRemainder(plan, { ...result, status: 'approximate' }, true)).toEqual({ kind: 'edited', left: 2 });
  });
  it('в режиме «оставить» запас не ставится на линии: выпуск 20, с петлевиком на линии был бы 40', () => {
    const keep = (somersloops: number) => solved(plan => {
      plan.sources[0].limit = 60; plan.somersloopBudget = 1; plan.expansion = 'keep';
      plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops, duty: 1, locked: false }];
    });
    const { plan, result } = keep(0);
    expect(result.status).toBe('optimal');
    expect(result.products[0].rate).toBeCloseTo(20, 5);
    expect(keep(1).result.products[0].rate).toBeCloseTo(40, 5);
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'fixed-lines', left: 1 });
  });
  it('партия решается как заказ: цель — выбранная цель плана, а не максимум выпуска', () => {
    const { plan, result } = solved(plan => {
      plan.settings.objective = 'buildings'; plan.sources[0].limit = 120; plan.somersloopBudget = 3;
      plan.batch = { minutes: 10, items: [{ itemId: 'plate', required: 400, stock: 0 }] };
    });
    expect(plan.mode).toBe('maximize');
    expect(result.status).toBe('optimal');
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'goal', left: 2, goal: 'buildings' });
  });
  it('вариант Парето цель не называет: варианты одного плана различаются не целью', () => {
    const { plan, result } = solved(order);
    plan.settings.pareto = true;
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'variant', left: 2 });
  });
  it('отсутствующий запас при петлевиках в результате остатка не даёт', () => {
    const { plan, result } = solved(plan => { plan.somersloopBudget = 1; });
    delete plan.somersloopBudget;
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'none' });
  });
});
