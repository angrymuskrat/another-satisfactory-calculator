import { beforeAll, describe, expect, it } from 'vitest';
import { hasSolution, type Catalog, type Plan } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createHighs, type HighsSolver, type HighsStart } from '../packages/solver/highs';
import { memoizedHighs } from '../packages/solver/memoizedHighs';
import { solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';
import gameCatalog from '../packages/game-data/catalog.json';
import { largeOrder } from './largeOrderFixture';

const catalog = gameCatalog as Catalog;
let highs: HighsSolver;
beforeAll(async () => { highs = await createHighs(); });

// Минимум 3x + 2y при x + y >= 3: оптимум 6 в точке (0, 3).
const lp = 'Minimize\n obj: 3 x + 2 y\nSubject To\n c0: x + y >= 3\nBounds\n 0 <= x <= 5\n 0 <= y <= 5\nGenerals\n x y\nEnd';

describe('стартовое решение HiGHS', () => {
  it('возвращает переданный план, если времени на поиск нет', () => {
    const solution = highs.solve(lp, { time_limit: 0, output_flag: false }, { x: 4, y: 1 });
    expect(solution.Status).toBe('Time limit reached');
    expect(solution.Columns).toMatchObject({ x: { Primal: 4 }, y: { Primal: 1 } });
  });

  it('недопустимый старт не меняет оптимум, а следующий вызов его не видит', () => {
    const options = { output_flag: false };
    expect(highs.solve(lp, options, { x: 0, y: 0 })).toMatchObject({ Status: 'Optimal', ObjectiveValue: 6 });
    const cold = highs.solve(lp, { ...options, time_limit: 0 });
    expect(cold.Columns).toEqual({});
  });

  it('memoizedHighs передаёт старт решателю, но не решает ту же модель заново из-за другого старта', () => {
    const starts: (HighsStart | undefined)[] = [];
    const memo = memoizedHighs({ ...highs, solve: (model, options, start) => { starts.push(start); return highs.solve(model, options, start); } });
    const first = memo.solve(lp, { output_flag: false }, { x: 4, y: 1 });
    expect(memo.solve(lp, { output_flag: false }, { x: 0, y: 3 })).toBe(first);
    expect(memo.solve(lp, { output_flag: false })).toBe(first);
    expect(starts).toEqual([{ x: 4, y: 1 }]);
  });

  it('memoizedHighs не доказывает невыполнимость той же модели повторно', () => {
    let calls = 0;
    const memo = memoizedHighs({ ...highs, solve: (...args) => { calls++; return highs.solve(...args); } });
    const impossible = lp.replace('>= 3', '>= 30');
    expect(memo.solve(impossible, { output_flag: false, time_limit: 5 }).Status).toBe('Infeasible');
    expect(memo.solve(impossible, { output_flag: false, time_limit: 9 }).Status).toBe('Infeasible');
    expect(calls).toBe(1);
  });
  it('memoizedHighs повторяет прерванную модель, только если времени стало больше', () => {
    const limits: unknown[] = [];
    const memo = memoizedHighs({ ...highs, solve: (model, options) => {
      limits.push(options?.time_limit);
      return { ...highs.solve(model, { output_flag: false }), Status: 'Time limit reached' } as ReturnType<HighsSolver['solve']>;
    } });
    const first = memo.solve(lp, { time_limit: 5 });
    expect(memo.solve(lp, { time_limit: 5 })).toBe(first);
    expect(memo.solve(lp, { time_limit: 2 })).toBe(first);
    memo.solve(lp, { time_limit: 6 });
    memo.solve(lp, { time_limit: 5.5 });
    expect(limits).toEqual([5, 6]);
  });
});

describe('ступени после подтверждённого плана', () => {
  function turboRifleAmmo(): Plan {
    const plan = largeOrder(catalog);
    plan.targets = plan.targets.filter(t => t.itemId === 'turbo-rifle-ammo');
    plan.settings.objective = 'smooth-power';
    return plan;
  }

  it('минимум энергии при минимуме машин не объявляется невыполнимым', () => {
    const plan = turboRifleAmmo();
    const statuses: string[] = [];
    const engine: HighsSolver = { ...highs, solve: (...args) => {
      const solution = highs.solve(...args);
      statuses.push(solution.Status);
      return solution;
    } };
    const result = solve(catalog, plan, engine, performance.now() + 25000, { retainConfirmed: true });
    expect(hasSolution(result)).toBe(true);
    expect(validateResult(catalog, plan, result).errors).toEqual([]);
    expect(statuses.slice(0, 3)).toEqual(['Optimal', 'Optimal', 'Optimal']);
  });

  it('первая ступень решается без старта, следующие — с полным планом предыдущей', () => {
    const starts: (HighsStart | undefined)[] = [];
    const engine: HighsSolver = { ...highs, solve: (model, options, start) => {
      const solution = highs.solve(model, options, start);
      starts.push(start);
      if (start) expect(Object.keys(start).sort()).toEqual(Object.keys(solution.Columns).sort());
      return solution;
    } };
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.settings.objective = 'smooth-power';
    plan.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate', 'iron-rod', 'screw', 'reinforced-iron-plate', 'alt-bolted-iron-plate'];
    plan.targets = [{ itemId: 'reinforced-iron-plate', rate: 10, scale: 1, weight: 1 }];
    for (const recipesFirst of [undefined, { extraPercent: 10 }]) {
      starts.length = 0;
      plan.settings.recipesFirst = recipesFirst;
      expect(hasSolution(solve(catalog, plan, engine, performance.now() + 25000))).toBe(true);
      expect(starts.length).toBeGreaterThan(2);
      expect(starts.slice(0, 2)).toEqual([undefined, undefined]);
      expect(starts.slice(2).every(Boolean)).toBe(true);
    }
  });
});
