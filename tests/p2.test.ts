import { beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';
import { buildConstruction } from '../packages/domain/construction';
import { analyze } from '../packages/solver/analysis';
import { solvePareto } from '../packages/solver/pareto';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import type { Catalog, Plan } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { createDefaultPlan } from '../packages/domain/defaults';
import { fixture } from './p2Fixture';
let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });
it('плавильня использует общий слот подсистемы: один Somersloop, 60 слитков из 30 руды, 16 МВт', () => {
  const catalog = gameCatalog as Catalog, plan = createDefaultPlan(catalog); plan.settings.objective = 'power';
  plan.targets = [{ itemId: 'iron-ingot', rate: 1, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 }];
  plan.settings.enabledRecipeIds = ['iron-ingot']; plan.somersloopBudget = 1;
  const result = solve(catalog, plan, highs);
  expect(result.status).toBe('optimal'); expect(result.products[0].rate).toBeCloseTo(60, 5);
  expect(result.somersloops).toBe(1); expect(result.power).toBeCloseTo(16, 5);
  expect(result.steps[0].installedMachines).toBe(1);
  expect(buildConstruction(catalog, plan, result).production[0].activeOutputs[0].rate).toBe(60);
  expect(validateResult(catalog, plan, result).errors).toEqual([]);
});
it('усилитель ограничен бюджетом физических машин и удваивает выход при ×4 MW', () => {
  const { catalog, plan } = fixture(); plan.somersloopBudget = 1;
  const r = solve(catalog, plan, highs);
  expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(40, 5);
  expect(r.power).toBeCloseTo(16, 5); expect(r.somersloops).toBe(1);
  const c = buildConstruction(catalog, plan, r); expect(c.averagePower).toBeCloseTo(16, 5);
  expect(c.production[0].activeOutputs[0].rate).toBeCloseTo(40, 5);
  expect(validateResult(catalog, { ...plan, somersloopBudget: 0 }, r).errors.length).toBeGreaterThan(0);
});
it('один усилитель нельзя распределить на две полные машины', () => {
  const { catalog, plan } = fixture(); plan.somersloopBudget = 1; plan.sources[0].limit = 60;
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(60, 5); expect(r.somersloops).toBe(1);
});
it('закреплённая линия сохраняет частоту, количество и выпуск при расширении', () => {
  const { catalog, plan } = fixture(); plan.sources[0].limit = 60;
  plan.lines = [{ id: 'old', name: 'Первый цех', recipeId: 'plate', count: 2, clock: 50, somersloops: 0, duty: 0.5, locked: true }]; plan.expansion = 'add';
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(40, 5);
  const old = r.steps.find(s => s.configurationId === 'line:old')!;
  expect(old.cycles).toBeCloseTo(5, 6); expect(old.installedMachines).toBe(2);
  const c = buildConstruction(catalog, plan, r); expect(c.production.find(g => g.id === 'line:old')?.clock).toBe(50);
  expect(validateResult(catalog, plan, { ...r, steps: r.steps.filter(s => s !== old) }).errors.length).toBeGreaterThan(0);
});
it('оставить использует свободную мощность, но не строит новые машины', () => {
  const { catalog, plan } = fixture(); plan.sources[0].limit = 60; plan.expansion = 'keep';
  plan.lines = [{ id: 'old', name: '', recipeId: 'plate', count: 1, clock: 100, somersloops: 0, duty: 0.5, locked: false }];
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(20, 5);
  expect(r.steps.reduce((s, x) => s + x.installedMachines, 0)).toBe(1);
});
it('резерв вычитается из доступного источника и учитывается заданная энергия импорта', () => {
  const { catalog, plan } = fixture(); plan.sources[0].reserve = 15; plan.sources[0].importPower = 2;
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(10, 5); expect(r.power).toBeCloseTo(32, 5);
});
it('полезный побочный продукт получает конечную отгрузку вместо исчезновения', () => {
  const { catalog, plan } = fixture(); catalog.recipes[0].outputs.push({ itemId: 'water', amount: 1 });
  plan.exports = [{ itemId: 'water', name: 'В соседнюю фабрику', limit: 5 }];
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(10, 5); expect(r.exports?.[0].rate).toBeCloseTo(5, 5);
  expect(validateResult(catalog, plan, { ...r, exports: [] }).errors.length).toBeGreaterThan(0);
});
it('скважина с двумя спутниками требует один компенсатор даже при малом потоке', () => {
  const { catalog, plan } = fixture(); plan.targets[0].itemId = 'water'; plan.mode = 'target'; plan.targets[0].rate = 10;
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.extractionPower).toBeCloseTo(150, 5); expect(r.installedPower).toBeCloseTo(150, 5);
  plan.settings.peakPowerLimit = 149; expect(solve(catalog, plan, highs).status).toBe('infeasible');
});
it('пропускная способность скважины ограничена отдельно на каждый спутник', () => {
  const { catalog, plan } = fixture(); plan.targets[0].itemId = 'water'; catalog.pipes[0].rate = 100;
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 250, well: { satellites: [{ purity: 2, count: 2 }] } }];
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(200, 5);
});
it('партия вычитает запас один раз, включая готовые позиции', () => {
  const { catalog, plan } = fixture(); plan.batch = { minutes: 30, items: [{ itemId: 'plate', required: 100, stock: 40 }, { itemId: 'water', required: 50, stock: 60 }] };
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products.map(p => p.rate)).toEqual([2, 0]);
  expect(validateResult(catalog, plan, r).errors).toEqual([]);
  plan.batch.items[0].stock = 100;
  const ready = solve(catalog, plan, highs); expect(ready.status).toBe('optimal'); expect(ready.steps).toEqual([]); expect(ready.power).toBe(0);
});
it('недостижимая партия показывает долю без рекурсии и деления на готовые позиции', () => {
  const { catalog, plan } = fixture(); plan.batch = { minutes: 1, items: [{ itemId: 'plate', required: 100, stock: 0 }, { itemId: 'water', required: 1, stock: 1 }] };
  const r = solve(catalog, plan, highs); expect(r.status).toBe('infeasible'); expect(r.feasibleAlternative?.fraction).toBeCloseTo(0.2, 5);
});
it('сравнение оставить / добавить / перестроить решает копии плана', () => {
  const { catalog, plan } = fixture(); plan.sources[0].limit = 60;
  plan.lines = [{ id: 'old', name: '', recipeId: 'plate', count: 1, clock: 100, somersloops: 0, duty: 0.5, locked: true }];
  const before = structuredClone(plan);
  const report = analyze(catalog, plan, highs, { kind: 'expansion' });
  expect(report.variants.map(v => v.result.status)).toEqual(['optimal', 'optimal', 'optimal']);
  expect(report.variants[0].result.products[0].rate).toBeCloseTo(10, 5);
  expect(report.variants[1].result.products[0].rate).toBeCloseTo(40, 5);
  expect(report.variants[2].result.products[0].rate).toBeCloseTo(40, 5); expect(plan).toEqual(before);
});
it('перестройка не требует открытий частоты и усилителей демонтируемой линии', () => {
  const { catalog, plan } = fixture(); plan.expansion = 'rebuild';
  plan.lines = [{ id: 'old', name: '', recipeId: 'plate', count: 1, clock: 250, duty: 1, somersloops: 1, locked: true }];
  plan.world = { id: 'w', revision: 1, unlockedRecipeIds: ['plate'], unlockedBuildingIds: ['constructor'], unlockedMilestoneIds: [], beltId: 'belt', pipeId: 'pipe', overclockUnlocked: false };
  const r = solve(catalog, plan, highs); expect(r.status).toBe('optimal'); expect(r.products[0].rate).toBeCloseTo(20, 5);
});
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
  it.each([[0.3, 1], [1.5, 5], [6, 20], [60, 200]])('игровой каталог: %f слитков/мин с запасом 3 — %i плавилен на 1%%, без усиленной плавильни и петлевиков', (rate, smelters) => {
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
  const chain = (itemId: string, objective: Plan['settings']['objective']) => {
    const catalog = gameCatalog as Catalog, plan = createDefaultPlan(catalog);
    plan.mode = 'target'; plan.targets = [{ itemId, rate: 1, weight: 1, scale: 1 }];
    plan.sources = []; plan.settings.resourcePolicy = 'unlimited-unlisted';
    plan.settings.objective = objective; plan.settings.pareto = true; plan.somersloopBudget = 4;
    const result = solve(catalog, plan, highs);
    return { result, errors: validateResult(catalog, plan, result).errors };
  };
  it.each([['modular-frame', 'power'], ['smart-plating', 'power'], ['cable', 'smooth-power'], ['rotor', 'power']] as const)(
    'игровой каталог, цепочка %s 1/мин при цели %s: план есть, усиленных машин с ничтожным потоком нет', (itemId, objective) => {
      const { result, errors } = chain(itemId, objective);
      expect(['optimal', 'approximate']).toContain(result.status);
      expect(errors).toEqual([]);
      const amplified = result.steps.filter(s => s.configurationId?.startsWith('boost:'));
      for (const step of amplified) expect(step.cycles, step.configurationId).toBeGreaterThan(1e-3);
      expect(result.somersloops).toBe(amplified.reduce((sum, s) => sum + s.installedMachines * Number(s.configurationId!.split(':')[2]), 0));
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
  it('обзор Парето целиком с запасом 3: отказов нет, каждая точка проходит проверку, петлевики совпадают с шагами', () => {
    const { catalog, plan } = order('smooth-power', 3);
    const report = solvePareto(catalog, plan, highs, performance.now() + 20000);
    expect(report.pareto?.failures).toEqual([]);
    expect(report.variants.length).toBeGreaterThan(0);
    for (const variant of report.variants) {
      expect(validateResult(catalog, variant.plan, variant.result).errors, variant.id).toEqual([]);
      const amplified = variant.result.steps.filter(s => s.configurationId?.startsWith('boost:'));
      for (const step of amplified) expect(step.cycles, variant.id).toBeGreaterThanOrEqual(0.1 - 1e-6);
      expect(variant.result.somersloops, variant.id).toBe(amplified.reduce((sum, s) => sum + s.installedMachines, 0));
    }
    expect(report.variants.some(v => (v.result.somersloops ?? 0) > 0)).toBe(true);
  });
  // An amplified constructor at the 1% minimum clock makes 0.4 plates/min from 0.15 ore.
  it('граница модели: при Парето усиленная машина несёт не меньше 1% своей скорости, меньший заказ на одной руде плана не получает', () => {
    const scarce = (rate: number, pareto: boolean, objective: Plan['settings']['objective'] = 'smooth-power') => {
      const { catalog, plan } = order(objective, 1);
      plan.targets[0].rate = rate; plan.sources[0].limit = rate * 0.75 + 1e-9; plan.settings.pareto = pareto;
      return solve(catalog, plan, highs);
    };
    const enough = scarce(0.4, true);
    expect(enough.status).toBe('approximate');
    expect(enough.steps.map(s => [s.configurationId ?? s.recipeId, s.installedMachines])).toEqual([['boost:plate:1', 1]]);
    const below = scarce(0.3, true);
    expect(below.status).toBe('error');
    expect(renderMessage(below.message, ru)).toContain('Невыполнимость точной нелинейной модели не доказана');
    expect(scarce(0.3, true, 'power').status).toBe('infeasible');
    expect(scarce(0.3, false).status).toBe('approximate');
  });
});
