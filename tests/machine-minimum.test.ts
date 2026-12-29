import { beforeAll, expect, it } from 'vitest';
import type { Catalog } from '../packages/domain/types';
import { createHighs, type HighsSolver } from '../packages/solver/highs';
import { confirmFirstTier } from '../packages/solver/solve';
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
