import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { solvePareto } from '../packages/solver/pareto';
import { validateResult } from '../packages/solver/validate';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import { fixture } from './p2Fixture';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });
// The solves are synchronous; on a loaded machine, without a turn of the event loop between them, the test worker stopped answering Vitest.
afterEach(() => new Promise(resolve => setTimeout(resolve)));

describe('поиск Парето с запасом петлевиков', () => {
  function order(objective: Plan['settings']['objective'], budget: number) {
    const { catalog, plan } = fixture();
    plan.mode = 'target'; plan.targets[0].rate = 40; plan.sources[0].limit = 120;
    plan.settings.objective = objective; plan.settings.pareto = true; plan.somersloopBudget = budget;
    return { catalog, plan };
  }
  it.each([['power', 1], ['power', 3], ['buildings', 1], ['buildings', 3], ['resources', 1], ['resources', 3]] as const)(
    'минимум энергии при цели %s и запасе %i: два обычных конструктора, 8 MW, петлевики не заняты', (objective, budget) => {
      const { catalog, plan } = order(objective, budget);
      const r = solve(catalog, plan, highs);
      expect(r.status).toBe('optimal');
      expect(r.steps.map(s => [s.configurationId ?? s.recipeId, s.installedMachines])).toEqual([['plate', 2]]);
      expect(r.power).toBeCloseTo(8, 5);
      expect(r.somersloops ?? 0).toBe(0);
      expect(validateResult(catalog, plan, r).errors).toEqual([]);
    });
  it('направление «меньше руды» ставит один петлевик: 30 руды вместо 60 при 16 MW', () => {
    const { catalog, plan } = order('power', 3);
    const r = solve(catalog, plan, highs, undefined, { primary: 'ore' });
    expect(r.status).toBe('optimal');
    expect(r.steps.map(s => [s.configurationId ?? s.recipeId, s.installedMachines])).toEqual([['boost:plate:1', 1]]);
    expect(r.resources[0].rate).toBeCloseTo(30, 5);
    expect(r.power).toBeCloseTo(16, 5);
    expect(r.somersloops).toBe(1);
    expect(validateResult(catalog, plan, r).errors).toEqual([]);
  });
  it('ровная нагрузка: запас не добавляет усиленную машину без потока, мощность та же, что без запаса', () => {
    const without = order('smooth-power', 0), stocked = order('smooth-power', 3);
    const base = solve(without.catalog, without.plan, highs), r = solve(stocked.catalog, stocked.plan, highs);
    expect(r.status).toBe('approximate');
    expect(r.steps.map(s => s.configurationId ?? s.recipeId)).toEqual(['plate']);
    expect(r.somersloops ?? 0).toBe(0);
    expect(r.power).toBeCloseTo(base.power, 5);
    expect(validateResult(stocked.catalog, stocked.plan, r).errors).toEqual([]);
  });
  const smelting = (rate: number, budget: number) => {
    const catalog = gameCatalog as Catalog, plan = createDefaultPlan(catalog);
    plan.mode = 'target'; plan.targets = [{ itemId: 'iron-ingot', rate, weight: 1, scale: 1 }];
    plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 120, count: 1, purity: 1, minerId: '', clock: 100 }];
    plan.settings.enabledRecipeIds = ['iron-ingot']; plan.settings.pareto = true; plan.somersloopBudget = budget;
    expect(plan.settings.objective).toBe('smooth-power');
    const result = solve(catalog, plan, highs);
    expect(validateResult(catalog, plan, result).errors).toEqual([]);
    return result;
  };
  // A smelter makes 30 ingots/min at 4 MW; at the 1% minimum clock it makes 0.3, so `rate / 0.3` smelters draw 4 · n · 0.01^log2(2.5) MW.
  it.each([[0.3, 1], [1.5, 5], [6, 20], [60, 200]])('игровой каталог: %f слитков/мин с запасом 3 — энергия %i плавилен на 1%%, без усиленной плавильни и петлевиков', (rate, smelters) => {
    const stocked = smelting(rate, 3);
    expect(stocked.status).toBe('approximate');
    expect(stocked.steps.map(s => s.configurationId ?? s.recipeId)).toEqual(['iron-ingot']);
    expect(stocked.somersloops).toBe(0);
    expect(stocked.resources[0].rate).toBeCloseTo(rate, 6);
    expect(stocked.steps[0].clock).toBeCloseTo(1, 6);
    expect(stocked.steps[0].installedMachines).toBeGreaterThanOrEqual(smelters);
    expect(stocked.steps[0].installedMachines).toBeLessThanOrEqual(smelters + 1);
    expect(stocked.power).toBeCloseTo(4 * smelters * 0.01 ** Math.log2(2.5), 4);
    expect(stocked.steps[0].installedMachines).toBe(smelting(rate, 0).steps[0].installedMachines);
  });
  const chain = (itemId: string, objective: Plan['settings']['objective'], rate = 1, change: (plan: Plan) => void = () => {}, primary?: string) => {
    const catalog = gameCatalog as Catalog, plan = createDefaultPlan(catalog);
    plan.mode = 'target'; plan.targets = [{ itemId, rate, weight: 1, scale: 1 }];
    plan.sources = []; plan.settings.resourcePolicy = 'unlimited-unlisted';
    plan.settings.objective = objective; plan.settings.pareto = true; plan.somersloopBudget = 4;
    change(plan);
    const result = solve(catalog, plan, highs, undefined, primary ? { primary } : {});
    return { result, errors: validateResult(catalog, plan, result).errors };
  };
  const sound = ({ result, errors }: ReturnType<typeof chain>) => {
    expect(['optimal', 'approximate']).toContain(result.status);
    expect(errors).toEqual([]);
    for (const step of result.steps) expect(step.installedMachines, step.configurationId ?? step.recipeId).toBeGreaterThan(0);
    for (const step of result.steps.filter(s => s.configurationId?.startsWith('boost:'))) expect(step.cycles, step.configurationId).toBeGreaterThan(1e-3);
    expect(result.somersloops).toBeLessThanOrEqual(4);
  };
  it.each([['modular-frame', 'power'], ['smart-plating', 'power'], ['rotor', 'power'], ['iron-ingot', 'smooth-power']] as const)(
    'игровой каталог, цепочка %s 1/мин при цели %s: план есть, нет шагов без машин и усиленных машин с ничтожным потоком', (itemId, objective) => {
      sound(chain(itemId, objective));
    });
  it('игровой каталог, направление «меньше железной руды» у smart-plating: подтверждение числа машин не срывается на округлении', () => {
    sound(chain('smart-plating', 'power', 1, () => {}, 'iron-ore'));
  });
  it('игровой каталог, кабель 0,01/мин при фиксированной частоте 50%: направление «меньше медной руды» даёт план', () => {
    const solved = chain('cable', 'power', 0.01, plan => { plan.settings.clock = 50; }, 'copper-ore');
    expect(solved.result.status).toBe('optimal');
    expect(solved.errors).toEqual([]);
    for (const step of solved.result.steps) expect(step.installedMachines, step.configurationId ?? step.recipeId).toBeGreaterThan(0);
  });
  it('построенная усиленная линия при Парето сохраняет свой петлевик, запас сверх неё не занят', () => {
    const { catalog, plan } = order('power', 3);
    plan.expansion = 'add';
    plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops: 1, duty: 1, locked: true }];
    const r = solve(catalog, plan, highs);
    expect(r.status).toBe('optimal');
    expect(r.steps.map(s => [s.configurationId ?? s.recipeId, s.installedMachines])).toEqual([['line:old', 1]]);
    expect(r.products[0].rate).toBeCloseTo(40, 5);
    expect(r.power).toBeCloseTo(16, 5);
    expect(r.somersloops).toBe(1);
    expect(validateResult(catalog, plan, r).errors).toEqual([]);
  });
  it('обзор Парето целиком с запасом 3: отказов нет, каждая точка проходит проверку, петлевики в пределах запаса', () => {
    const { catalog, plan } = order('smooth-power', 3);
    const report = solvePareto(catalog, plan, highs, performance.now() + 20000);
    expect(report.pareto?.failures).toEqual([]);
    expect(report.variants.length).toBeGreaterThan(0);
    for (const variant of report.variants) {
      expect(validateResult(catalog, variant.plan, variant.result).errors, variant.id).toEqual([]);
      const amplified = variant.result.steps.filter(s => s.configurationId?.startsWith('boost:'));
      for (const step of amplified) expect(step.cycles, variant.id).toBeGreaterThan(1e-3);
      expect(variant.result.somersloops, variant.id).toBeLessThanOrEqual(3);
    }
    expect(report.variants.some(v => (v.result.somersloops ?? 0) > 0)).toBe(true);
  });
  // An amplified constructor at the 1% minimum clock makes 0.4 plates/min from 0.3 ore; 1% of that load is 0.004 plates/min.
  it('граница модели: при Парето усиленная машина несёт не меньше сотой доли своей нагрузки на 1%, меньший заказ на одной руде плана не получает', () => {
    const scarce = (rate: number, pareto: boolean, objective: Plan['settings']['objective'] = 'smooth-power') => {
      const { catalog, plan } = order(objective, 1);
      plan.targets[0].rate = rate; plan.sources[0].limit = rate * 0.75 + 1e-9; plan.settings.pareto = pareto;
      return solve(catalog, plan, highs);
    };
    for (const rate of [0.4, 0.3, 0.004]) {
      const enough = scarce(rate, true);
      expect(enough.status, String(rate)).toBe('approximate');
      expect(enough.steps.map(s => [s.configurationId ?? s.recipeId, s.installedMachines]), String(rate)).toEqual([['boost:plate:1', 1]]);
    }
    const below = scarce(0.003, true);
    expect(below.status).toBe('error');
    expect(renderMessage(below.message, ru)).toContain('Невыполнимость точной нелинейной модели не доказана');
    expect(scarce(0.003, true, 'power').status).toBe('infeasible');
    expect(scarce(0.003, false).status).toBe('approximate');
  });
  // Two amplified constructors at 1% make 0.8 plates/min at 2 · 16 · 0.01^log2(2.5) MW; 0.79 plates/min is that with 0.79 / 0.8 of the time working.
  it('усиленные машины стоят на 1% с простоем, как обычные: 0,79 пластины/мин на двух машинах, а не на одной с большей частотой', () => {
    const { catalog, plan } = order('smooth-power', 3);
    plan.targets[0].rate = 0.79;
    const r = solve(catalog, plan, highs, undefined, { primary: 'ore' });
    expect(r.status).toBe('approximate');
    expect(r.steps.map(s => [s.configurationId ?? s.recipeId, s.installedMachines])).toEqual([['boost:plate:1', 2]]);
    expect(r.resources[0].rate).toBeCloseTo(0.79 * 0.75, 6);
    expect(r.power).toBeCloseTo(2 * 16 * 0.01 ** Math.log2(2.5) * (0.79 / 0.8), 5);
    expect(validateResult(catalog, plan, r).errors).toEqual([]);
  });
  // At a fixed 1% clock a plain constructor turns 0.3 ore into 0.2 plates and an amplified one into 0.4: 0.6 plates within 0.5 ore need two amplified machines.
  it('фиксированная частота 1%: 0,6 пластины/мин при 0,5 руды выполнимы только с петлевиками, и Парето их ставит', () => {
    const fixed = (budget: number) => {
      const { catalog, plan } = order('power', budget);
      plan.settings.clock = 1; plan.targets[0].rate = 0.6; plan.sources[0].limit = 0.5;
      const result = solve(catalog, plan, highs);
      return { result, errors: validateResult(catalog, plan, result).errors };
    };
    expect(fixed(0).result.status).toBe('infeasible');
    const { result, errors } = fixed(2);
    expect(result.status).toBe('optimal');
    expect(errors).toEqual([]);
    expect(result.products[0].rate).toBeCloseTo(0.6, 6);
    expect(result.resources[0].rate).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(result.somersloops).toBe(2);
  });
});
