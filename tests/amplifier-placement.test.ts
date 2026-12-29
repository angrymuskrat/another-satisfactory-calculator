import { beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { buildConstruction } from '../packages/domain/construction';
import { applyMachineMultiples } from '../packages/solver/machineMultiples';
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
    return { catalog, plan, result: solve(catalog, plan, highs) };
  };
  const order = (plan: Plan) => { plan.mode = 'target'; plan.targets[0].rate = 40; plan.settings.objective = 'buildings'; plan.sources[0].limit = 120; plan.somersloopBudget = 3; };
  const keptLine = (objective: Plan['settings']['objective'], somersloops = 0) => solved(plan => {
    plan.settings.objective = objective; plan.sources[0].limit = 60; plan.somersloopBudget = 1; plan.expansion = 'keep';
    plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops, duty: 1, locked: false }];
  });

  it('доказанный оптимум: один из трёх занят, остаток 2', () => {
    const { plan, result } = solved(order);
    expect(result.status).toBe('optimal');
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'optimal', left: 2 });
  });
  it('занятый целиком запас остатка не даёт', () => {
    const { plan, result } = solved(plan => { plan.somersloopBudget = 1; });
    expect(result.somersloops).toBe(1);
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'none' });
  });
  it('подбор частот завершён, но оптимум не доказан: остаток не списывается на недосчитанный расчёт', () => {
    const { plan, result } = solved(plan => { order(plan); plan.settings.objective = 'smooth-power'; });
    expect(result.status).toBe('approximate');
    expect(result.searchProgress).toBeUndefined();
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'unproven', left: 2 });
  });
  it('результат с отметкой прерванного поиска назван недосчитанным (отметка подставлена: фикстура не успевает прерваться)', () => {
    const { plan, result } = solved(order);
    expect(amplifierRemainder(plan, { ...result, status: 'approximate', searchProgress: { completedTiers: 1 } }, false)).toEqual({ kind: 'unfinished', left: 2 });
    expect(amplifierRemainder(plan, { ...result, status: 'approximate', searchProgress: { completedTiers: 1, stopped: 'numeric' } }, false)).toEqual({ kind: 'unfinished', left: 2 });
  });
  it('правка «две усиленные машины вместо одной» занимает второй петлевик и объясняет остаток сама', () => {
    const { catalog, plan, result } = solved(plan => { order(plan); plan.settings.objective = 'smooth-power'; });
    expect(result.somersloops).toBe(1);
    const edited = applyMachineMultiples(catalog, plan, result, { 'boost:plate:1': 2 }).result!;
    expect(edited.somersloops).toBe(2);
    expect(amplifierRemainder(plan, edited, true)).toEqual({ kind: 'edited', left: 1 });
  });
  it('в режиме «оставить» запас не ставится на линию при любом статусе: выпуск 20, с петлевиком на линии был бы 40', () => {
    const proven = keptLine('power');
    expect(proven.result.status).toBe('optimal');
    expect(proven.result.products[0].rate).toBeCloseTo(20, 5);
    expect(keptLine('power', 1).result.products[0].rate).toBeCloseTo(40, 5);
    expect(amplifierRemainder(proven.plan, proven.result, false)).toEqual({ kind: 'fixed-lines', left: 1 });
    const fitted = keptLine('smooth-power');
    expect(fitted.result.status).toBe('approximate');
    expect(amplifierRemainder(fitted.plan, fitted.result, false)).toEqual({ kind: 'fixed-lines', left: 1 });
  });
  it('режим «добавить» с такой же линией к линиям не отправляет: расчёт сам ставит петлевики', () => {
    const { plan, result } = solved(plan => {
      plan.settings.objective = 'power'; plan.sources[0].limit = 60; plan.somersloopBudget = 3; plan.expansion = 'add';
      plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops: 0, duty: 1, locked: false }];
    });
    expect(result.status).toBe('optimal');
    expect(result.somersloops).toBe(2);
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'optimal', left: 1 });
  });
  it('доказанный оптимум при поиске Парето причиной не служит: минимум энергии обходится без петлевиков, хотя цель плана — здания', () => {
    const { plan, result } = solved(plan => { order(plan); plan.settings.pareto = true; });
    expect(result.status).toBe('optimal');
    expect(result.somersloops ?? 0).toBe(0);
    expect(result.steps[0].installedMachines).toBe(2);
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'variant', left: 3 });
    expect(amplifierRemainder({ ...plan, mode: 'maximize' }, result, false)).toEqual({ kind: 'optimal', left: 3 });
  });
  it('отсутствующий запас при петлевиках в результате остатка не даёт', () => {
    const { plan, result } = solved(plan => { plan.somersloopBudget = 1; });
    delete plan.somersloopBudget;
    expect(amplifierRemainder(plan, result, false)).toEqual({ kind: 'none' });
  });
});
