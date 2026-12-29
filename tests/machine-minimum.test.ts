import { beforeAll, expect, it } from 'vitest';
import { hasSolution, type Catalog } from '../packages/domain/types';
import { createHighs, type HighsSolver } from '../packages/solver/highs';
import { confirmFirstTier, solve } from '../packages/solver/solve';
import { solveVariants } from '../packages/solver/variants';
import { validateResult } from '../packages/solver/validate';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import gameCatalog from '../packages/game-data/catalog.json';
import { largeOrder } from './largeOrderFixture';

const catalog = gameCatalog as Catalog;
let highs: HighsSolver;
beforeAll(async () => { highs = await createHighs(); });

// У контрольного заказа есть проверенный план на 218 машин, поэтому любой «доказанный»
// минимум выше него ложен. Зерно меняет только порядок перебора HiGHS, не модель.
it('доказанный минимум машин не выше найденного плана при другом порядке перебора', () => {
  const plan = largeOrder(catalog);
  plan.settings.objective = 'smooth-power';
  plan.settings.smoothPowerExtraMachines = 0;
  const proven: number[] = [];
  const reordered: HighsSolver = { ...highs, solve: (model, options, start) => {
    const solution = highs.solve(model, { ...options, random_seed: 1 }, start);
    if (solution.Status === 'Optimal') proven.push(Math.round(solution.ObjectiveValue));
    return solution;
  } };
  expect(confirmFirstTier(catalog, plan, reordered, performance.now() + 150_000)).toEqual({ proven: true });
  expect(proven[0]).toBe(218);
}, 180_000);

// При допуске целочисленной цели машина, которой нужно меньше 1e-9 штуки, считалась нулём:
// с утилизатором это он сам, без него — машина следового рецепта.
it.each([
  ['топливо с утилизатором', { fuel: 1e-6 }, 'smooth-power', true],
  ['топливо с утилизатором рядом с обычным продуктом', { fuel: 1e-6, 'iron-plate': 60 }, 'buildings', true],
  ['патроны без утилизатора', { 'turbo-rifle-ammo': 1e-6 }, 'smooth-power', false],
] as const)('выпуск 1e-6/мин остаётся с планом: %s', (_name, targets, objective, allowSink) => {
  const plan = largeOrder(catalog);
  plan.targets = Object.entries(targets).map(([itemId, rate]) => ({ itemId, rate, weight: 1, scale: 1 }));
  plan.settings.objective = objective;
  plan.settings.allowSink = allowSink;
  const result = solve(catalog, plan, highs, performance.now() + 25000);
  expect(hasSolution(result), renderMessage(result.message, ru)).toBe(true);
  expect(result.sinkPower > 0).toBe(allowSink);
  expect(validateResult(catalog, plan, result).errors).toEqual([]);
});

it('найденный план, в котором утилизатор округлён до нуля, не становится основой бюджета машин', () => {
  const plan = largeOrder(catalog);
  plan.targets = [{ itemId: 'fuel', rate: 1e-6, weight: 1, scale: 1 }];
  plan.settings.allowSink = true;
  const budgetsOf = (engine: HighsSolver) => Object.fromEntries(solveVariants(catalog, plan, engine, performance.now() + 20000).variants.map(v => [v.id, v.result]));
  const proven = budgetsOf(highs);
  const integerModels: string[] = [];
  solve(catalog, { ...plan, settings: { ...plan.settings, objective: 'smooth-power' } }, { ...highs, solve: (lp, options, start) => {
    if (lp.includes('\nGenerals\n')) integerModels.push(lp);
    return highs.solve(lp, options, start);
  } });
  // Ответ первой ступени при допуске 1e-9 держит утилизатор на 9,6e-10 штуки; срок «выходит» именно на нём.
  const interrupted: HighsSolver = { ...highs, solve: (lp, options, start) => {
    const solution = highs.solve(lp, options, start);
    return lp === integerModels[0] && options?.mip_feasibility_tolerance === 1e-9 ? ({ ...solution, Status: 'Time limit reached' } as typeof solution) : solution;
  } };
  const found = budgetsOf(interrupted);
  for (const id of ['economy', 'simple']) {
    expect(found[id].status, id).not.toBe('error');
    if (found[id].machineBudget?.unproven) expect(found[id].machineBudget!.minimum, id).toBeGreaterThanOrEqual(proven[id].machineBudget!.minimum);
  }
});
