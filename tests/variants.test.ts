import { beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { confirmFirstTier, solve } from '../packages/solver/solve';
import { parsePlan } from '../packages/domain/validation';
import { validateResult } from '../packages/solver/validate';
import { createDefaultPlan } from '../packages/domain/defaults';
import gameCatalog from '../packages/game-data/catalog.json';
import { hasSolution, type Catalog, type Plan, type ProductionVariants } from '../packages/domain/types';
import { solveVariants } from '../packages/solver/variants';
import { prepareRecipeSetup } from '../packages/domain/recipeProgress';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import { rendered } from './renderError';

const catalog = gameCatalog as Catalog;
let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });
function ingots(): Plan {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'iron-ingot', rate: 30, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'iron', itemId: 'iron-ore', kind: 'flow', limit: 120, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }];
  plan.settings.enabledRecipeIds = ['iron-ingot'];
  plan.settings.clock = 100;
  plan.settings.objective = 'smooth-power';
  return plan;
}

describe('бюджет машин вариантов', () => {
  it('снижает энергию за счёт одной дополнительной физической плавильни', () => {
    const plan = ingots();
    const compact = solve(catalog, plan, highs);
    expect(compact.status, renderMessage(compact.message, ru)).toBe('approximate');
    Object.assign(plan.settings, { smoothPowerExtraMachines: 1 });
    const economy = solve(catalog, plan, highs);
    expect(economy.status, renderMessage(economy.message, ru)).toBe('approximate');
    expect(economy.products[0].rate).toBeCloseTo(30, 5);
    expect(economy.steps[0].installedMachines).toBe(2);
    expect(economy.steps[0].clock).toBeCloseTo(50, 5);
    expect(economy.power).toBeCloseTo(3.2, 5);
    expect(economy.power).toBeLessThan(compact.power);
    expect(validateResult(catalog, plan, economy).errors).toEqual([]);
  });
  it('сохраняет новые настройки при чтении плана без изменения старых файлов', () => {
    const plan = ingots();
    expect(parsePlan(plan)).toEqual(plan);
    Object.assign(plan.settings, { variantOptions: { outputLoss: 10, extraMachines: 2 }, smoothPowerExtraMachines: 2 });
    expect(parsePlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });
  it.each([
    { variantOptions: { outputLoss: -1, extraMachines: 0 } },
    { variantOptions: { outputLoss: 100, extraMachines: 0 } },
    { variantOptions: { outputLoss: 10, extraMachines: 0.5 } },
    { variantOptions: { outputLoss: 10, extraMachines: 1001 } },
    { smoothPowerExtraMachines: -1 }, { smoothPowerExtraMachines: 0.5 }, { smoothPowerExtraMachines: 1001 },
  ])('отклоняет недопустимые настройки %j', settings => {
    const plan = ingots(); Object.assign(plan.settings, settings);
    expect(rendered(() => parsePlan(plan))).toContain('Некорректный план');
  });
  it('возвращает конечный бюджет с целыми количествами', () => {
    const plan = ingots(); plan.settings.smoothPowerExtraMachines = 1;
    expect(solve(catalog, plan, highs).machineBudget).toEqual({ minimum: 1, limit: 2, used: 2 });
  });
  it('учитывает добытчик и утилизатор в общем бюджете', () => {
    const local = structuredClone(catalog);
    local.recipes.find(r => r.id === 'iron-ingot')!.outputs.push({ itemId: 'iron-plate', amount: 1 });
    const plan = ingots(); plan.sources[0].kind = 'node'; plan.settings.allowSink = true;
    plan.settings.smoothPowerExtraMachines = 1;
    const result = solve(local, plan, highs);
    expect(result.status, renderMessage(result.message, ru)).toBe('approximate');
    expect(result.machineBudget).toEqual({ minimum: 3, limit: 4, used: 4 });
    expect(result.resources[0].installedMachines).toBe(1);
    expect(result.sinkPower).toBe(30);
    expect(result.steps[0].installedMachines).toBe(2);
    expect(validateResult(local, plan, result).errors).toEqual([]);
  });
  it('независимая проверка обнаруживает подмену бюджета и итогового количества', () => {
    const plan = ingots(); plan.settings.smoothPowerExtraMachines = 1;
    const result = solve(catalog, plan, highs);
    for (const budget of [{ minimum: 1, limit: 100, used: 2 }, { minimum: 1, limit: 2, used: 1 }, { minimum: 0, limit: 1, used: 2 }]) {
      expect(validateResult(catalog, plan, { ...result, machineBudget: budget }).errors.map(e => renderMessage(e, ru)).join(' ')).toContain('бюджет');
    }
  });
  it('недоказанный бюджет допускает план меньше найденного числа машин, остальные правила прежние', () => {
    const plan = ingots(); plan.settings.smoothPowerExtraMachines = 1;
    const result = solve(catalog, plan, highs);
    const errors = (machineBudget: NonNullable<typeof result.machineBudget>) =>
      validateResult(catalog, plan, { ...result, machineBudget }).errors.map(e => e.code);
    expect(errors({ minimum: 3, limit: 4, used: 2 })).toEqual(['validate.machineBudget']);
    expect(errors({ minimum: 3, limit: 4, used: 2, unproven: true })).toEqual([]);
    expect(errors({ minimum: 3, limit: 5, used: 2, unproven: true })).toEqual(['validate.machineBudget']);
    expect(errors({ minimum: 0, limit: 1, used: 2, unproven: true })).toEqual(['validate.machineBudget']);
    expect(errors({ minimum: 3, limit: 4, used: 3, unproven: true })).toEqual(['validate.machineBudget']);
  });
  it('бюджет скважины включает компенсатор и все настроенные спутники', () => {
    const plan = ingots();
    plan.targets = [{ itemId: 'water', rate: 10, weight: 1, scale: 1 }];
    plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1,
      minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
    plan.settings.smoothPowerExtraMachines = 0;
    const result = solve(catalog, plan, highs);
    expect(['optimal', 'approximate'], renderMessage(result.message, ru)).toContain(result.status);
    expect(result.machineBudget).toEqual({ minimum: 3, limit: 3, used: 3 });
    expect(result.resources[0].installedMachines).toBe(1);
    expect(result.power).toBeCloseTo(150, 5);
    expect(validateResult(catalog, plan, result).errors).toEqual([]);
  });
});

describe('два проверенных варианта', () => {
  it('на каркасе 120 железа / 60 меди экономичный вариант меняет рецепт и снижает энергию', () => {
    let plan = ingots(); plan.mode = 'maximize';
    plan.targets = [{ itemId: 'modular-frame', rate: 1, weight: 1, scale: 1 }];
    plan.sources.push({ ...plan.sources[0], id: 'copper', itemId: 'copper-ore', limit: 60 });
    const milestones = ['Schematic_StartingRecipes_C', ...catalog.unlocks!.filter(u => u.kind === 'hub' && u.tier !== undefined && u.tier <= 2).map(u => u.id)];
    plan = prepareRecipeSetup(catalog, plan, milestones, 'replace', 'all').plan;
    const { variants } = solveVariants(catalog, plan, highs);
    for (const variant of variants) {
      expect(variant.result.status, renderMessage(variant.result.message, ru)).toBe('approximate');
      expect(validateResult(catalog, variant.plan, variant.result).errors).toEqual([]);
    }
    const [maximum, economy] = variants.map(v => v.result);
    expect(maximum.products[0].rate).toBeCloseTo(8.88888889, 5);
    expect(economy.products[0].rate).toBeCloseTo(maximum.products[0].rate * 0.9, 5);
    expect(maximum.steps.some(s => s.recipeId === 'modular-frame')).toBe(true);
    expect(economy.steps.some(s => s.recipeId === 'alt-modular-frame2')).toBe(true);
    expect(economy.power).toBeLessThan(maximum.power * 0.8);
  });
  it('применяет потерю ровно один раз к исходному максимуму и не меняет вход', () => {
    const plan = ingots(); plan.mode = 'maximize'; plan.settings.outputSlack = 50;
    plan.settings.smoothPowerExtraMachines = 100;
    const before = structuredClone(plan);
    const { variants, equivalent } = solveVariants(catalog, plan, highs);
    expect(plan).toEqual(before);
    expect(variants.map(v => v.id)).toEqual(['maximum', 'economy', 'resources', 'simple']);
    expect(variants[0].result.products[0].rate).toBeCloseTo(120, 5);
    expect(variants[1].result.products[0].rate).toBeCloseTo(108, 5);
    expect(variants[1].result.machineBudget).toEqual({ minimum: 4, limit: 4, used: 4 });
    expect(variants[1].plan.settings.outputSlack).toBe(10);
    expect(variants[0].plan.settings.smoothPowerExtraMachines).toBeUndefined();
    expect(equivalent).toBe(false);
    for (const variant of variants) expect(validateResult(catalog, variant.plan, variant.result).errors).toEqual([]);
  });
  it.each(['proportional', 'priority', 'weighted'] as const)('сохраняет минимумы/максимумы и политику %s', policy => {
    const plan = ingots(); plan.mode = 'maximize'; plan.policy = policy;
    plan.settings.enabledRecipeIds.push('iron-plate');
    plan.targets = [{ itemId: 'iron-ingot', rate: 1, weight: 2, scale: 1, minRate: 30, maxRate: 60 },
      { itemId: 'iron-plate', rate: 1, weight: 1, scale: 1, minRate: 10, maxRate: 40 }];
    plan.settings.variantOptions = { outputLoss: 20, extraMachines: 1 };
    for (const variant of solveVariants(catalog, plan, highs).variants) {
      expect(variant.result.status, renderMessage(variant.result.message, ru)).toBe('approximate');
      expect(validateResult(catalog, variant.plan, variant.result).errors).toEqual([]);
      expect(variant.plan.policy).toBe(policy);
      expect(variant.result.products[0].rate).toBeGreaterThanOrEqual(30 - 1e-6);
      expect(variant.result.products[0].rate).toBeLessThanOrEqual(60 + 1e-6);
      expect(variant.result.products[1].rate).toBeGreaterThanOrEqual(10 - 1e-6);
      expect(variant.result.products[1].rate).toBeLessThanOrEqual(40 + 1e-6);
    }
  });
  it.each([false, true])('не уменьшает заказ; партия=%s', batch => {
    const plan = ingots();
    if (batch) { plan.mode = 'maximize'; plan.batch = { minutes: 2, items: [{ itemId: 'iron-ingot', required: 80, stock: 20 }] }; }
    plan.settings.variantOptions = { outputLoss: 99, extraMachines: 1 };
    const result = solveVariants(catalog, plan, highs);
    for (const variant of result.variants) {
      expect(variant.result.status, renderMessage(variant.result.message, ru)).toBe('approximate');
      expect(variant.result.products[0].rate).toBeCloseTo(30, 5);
      expect(variant.plan.settings.outputSlack).toBe(0);
      expect(variant.plan.batch).toEqual(plan.batch);
    }
    expect(result.variants[1].result.power).toBeLessThan(result.variants[0].result.power);
  });
  it('объединяет только совпавшие допустимые конфигурации', () => {
    const result = solveVariants(catalog, ingots(), highs);
    expect(result.equivalent).toBe(true);
    expect(result.variants).toHaveLength(4);
    expect(result.variants.map(v => v.sameAs)).toEqual([undefined, 'maximum', 'maximum', 'maximum']);
  });
  it('не объединяет разные малые потоки из-за абсолютного допуска', () => {
    const plan = ingots(); plan.mode = 'maximize'; plan.sources[0].limit = 0.000001;
    const result = solveVariants(catalog, plan, highs);
    for (const variant of result.variants) expect(variant.result.status, renderMessage(variant.result.message, ru)).toBe('approximate');
    expect(result.variants[0].result.products[0].rate).toBeGreaterThan(result.variants[1].result.products[0].rate * 1.05);
    expect(result.equivalent).toBe(false);
  });
  it('не выдаёт тайм-аут или ошибки за эквивалентные варианты', () => {
    const timeout = solveVariants(catalog, ingots(), highs, performance.now() - 1);
    expect(timeout.variants.map(v => v.result.status)).toEqual(['timeout', 'timeout', 'timeout', 'timeout']);
    expect(timeout.equivalent).toBe(false);
    const plan = ingots(); plan.catalogVersion = 'unknown';
    const error = solveVariants(catalog, plan, highs);
    expect(error.variants.map(v => v.result.status)).toEqual(['error', 'error', 'error', 'error']);
    expect(error.equivalent).toBe(false);
  });
  it('сохраняет максимум при исчерпании общего срока экономичным вариантом', () => {
    let expired = false;
    // Первую модель «Экономии» берёт из кеша; срок истекает на следующей новой модели.
    const timedHighs: typeof highs = { ...highs, solve: (...args) => {
      const result = highs.solve(...args);
      return expired && result.Status === 'Optimal' ? { ...result, Status: 'Time limit reached' as const } : result;
    } };
    const result = solveVariants(catalog, ingots(), timedHighs, performance.now() + 25000,
      (_partial, pending) => { expired = !pending.includes('maximum'); });
    expect(result.variants[0].result.status).toBe('approximate');
    expect(result.variants[1].result.status).toBe('approximate');
    expect(result.variants[1].result.searchProgress).toBeDefined();
    expect(result.equivalent).toBe(false);
  });
});

describe('прогресс вариантов', () => {
  it('сообщает решённые варианты по одному, в заказе начиная с сырья', () => {
    const calls: { solved: string[]; pending: string[] }[] = [];
    const report = solveVariants(catalog, ingots(), highs, undefined, (partial, pending) => {
      calls.push({ solved: partial.variants.filter(v => !pending.includes(v.id)).map(v => v.id), pending: [...pending] });
    });
    expect(calls).toEqual([
      { solved: ['resources'], pending: ['maximum', 'economy', 'simple'] },
      { solved: ['maximum', 'resources'], pending: ['economy', 'simple'] },
      { solved: ['maximum', 'economy', 'resources'], pending: ['simple'] },
      { solved: ['maximum', 'economy', 'resources', 'simple'], pending: [] },
    ]);
    expect(report.variants[0].result.status).toBe('approximate');
  });
  it('не объявляет варианты одинаковыми, пока решены не все', () => {
    const partial: boolean[] = [];
    const report = solveVariants(catalog, ingots(), highs, undefined, (progress, pending) => { if (pending.length) partial.push(progress.equivalent); });
    expect(partial).toEqual([false, false, false]);
    expect(report.variants.slice(1).some(v => v.sameAs === 'maximum')).toBe(true);
  });
  it('не вызывает прогресс при некорректном плане', () => {
    const plan = ingots(); plan.settings.clock = -1;
    let calls = 0;
    const report = solveVariants(catalog, plan, highs, undefined, () => { calls++; });
    expect(report.variants[0].result.status).toBe('error');
    expect(calls).toBe(0);
  });
});

function ironPlates(): Plan {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate'];
  plan.targets = [{ itemId: 'iron-plate', rate: 60, scale: 1, weight: 1 }];
  plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 200, count: 1, purity: 1, clock: 100, minerId: '' }];
  return plan;
}

/** Только для заказа и партии: при максимизации первая целочисленная модель ищет выпуск, а не минимум машин. */
function machineMinimumModel(plan: Plan): string {
  const integerModels: string[] = [];
  solve(catalog, { ...plan, settings: { ...plan.settings, objective: 'smooth-power' } }, { ...highs, solve: (lp, options, start) => {
    if (lp.includes('\nGenerals\n')) integerModels.push(lp);
    return highs.solve(lp, options, start);
  } });
  return integerModels[0];
}

function interruptedAfterMachineCount(plan: Plan): typeof highs {
  const machineCountObjective = machineMinimumModel(plan).split('\n')[1];
  return { ...highs, solve: (lp, options) => {
    const solution = highs.solve(lp, options);
    if (!lp.includes('\nGenerals\n')) return solution;
    return lp.split('\n')[1] === machineCountObjective ? solution : ({ ...solution, Status: 'Time limit reached' } as typeof solution);
  } };
}

describe('повторные модели вариантов', () => {
  it('не решает одну целочисленную модель повторно', () => {
    const integerModels: string[] = [];
    const counting: typeof highs = { ...highs, solve: (lp, options) => {
      if (lp.includes('\nGenerals\n')) integerModels.push(lp);
      return highs.solve(lp, options);
    } };
    const report = solveVariants(catalog, ironPlates(), counting, performance.now() + 20000);
    for (const v of report.variants) {
      expect(v.result.steps.reduce((sum, s) => sum + s.installedMachines, 0)).toBe(6);
      expect(validateResult(catalog, v.plan, v.result).errors).toEqual([]);
    }
    expect(integerModels.length - new Set(integerModels).size).toBe(0);
  });
  it('показывает одинаковые незавершённые планы один раз', () => {
    const report = solveVariants(catalog, ironPlates(), interruptedAfterMachineCount(ironPlates()), performance.now() + 20000);
    const [maximum, economy] = report.variants;
    expect(maximum.result.searchProgress).toBeDefined();
    expect(economy.result.searchProgress).toBeDefined();
    expect(economy.sameAs).toBe('maximum');
  });
  it('не объявляет равными варианты, у которых все планы незавершённые', () => {
    const plan = ingots();
    plan.settings.buildingLimits = { smelter: 1 };
    const report = solveVariants(catalog, plan, interruptedAfterMachineCount(plan), performance.now() + 20000);
    expect(report.variants.every(v => v.result.searchProgress)).toBe(true);
    expect(report.variants.slice(1).map(v => v.sameAs)).toEqual(['maximum', 'maximum', 'maximum']);
    expect(report.equivalent).toBe(false);
  });
});

describe('общая первая ступень заказа', () => {
  function slowMachineMinimum(seconds: number, plan = ironPlates()): typeof highs {
    const machineMinimum = machineMinimumModel(plan);
    return { ...highs, solve: (lp, options, start) => {
      const solution = highs.solve(lp, options, start);
      return lp === machineMinimum && Number(options?.time_limit) < seconds
        ? ({ ...solution, Status: 'Time limit reached' } as typeof solution) : solution;
    } };
  }
  it('«Экономия энергии» не остаётся без плана при медленной первой ступени', () => {
    const report = solveVariants(catalog, ironPlates(), slowMachineMinimum(12), performance.now() + 20000);
    for (const v of report.variants) {
      expect(hasSolution(v.result), v.id).toBe(true);
      expect(validateResult(catalog, v.plan, v.result).errors).toEqual([]);
    }
  });
  it('первая ступень отдаёт найденный план, если срок вышел раньше доказательства', () => {
    expect(confirmFirstTier(catalog, ironPlates(), highs, performance.now() + 20000)).toEqual({ proven: true });
    expect(confirmFirstTier(catalog, ironPlates(), highs, performance.now() - 1)).toEqual({ proven: false });
    const first = confirmFirstTier(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    expect(first.proven).toBe(false);
    expect(Object.keys(foundPlan(first)).length).toBeGreaterThan(0);
  });
  const foundPlan = (first: ReturnType<typeof confirmFirstTier>) => (first as { incumbent?: Record<string, number> }).incumbent ?? {};
  const budgeted = [
    ['экономия энергии', (p: Plan) => { p.settings.smoothPowerExtraMachines = 2; }, 8, 'solve.smoothUnprovenBudget'],
    ['проще построить', (p: Plan) => { p.settings.recipesFirst = { extraPercent: 10 }; }, 7, 'solve.smoothUnprovenRecipesFirst'],
  ] as const;
  function fromFoundPlan(configure: (plan: Plan) => void, deadline: number) {
    const plan = ironPlates(); plan.settings.objective = 'smooth-power'; configure(plan);
    const first = confirmFirstTier(catalog, plan, slowMachineMinimum(Infinity), performance.now() + 20000);
    return { plan, result: solve(catalog, plan, highs, performance.now() + deadline, { retainConfirmed: true, machineStart: foundPlan(first) }) };
  }
  it.each(budgeted)('бюджет от найденного плана: %s', (_name, configure, limit, order) => {
    const { plan, result } = fromFoundPlan(configure, 20000);
    expect(result.status, renderMessage(result.message, ru)).toBe('approximate');
    expect(result.message).toEqual({ code: 'solve.unprovenMachineMinimum', params: { machines: 6, limit } });
    expect(result.machineBudget).toMatchObject({ minimum: 6, limit, unproven: true });
    expect(result.searchProgress).toBeDefined();
    expect(result.searchProgress?.machineMinimum).toBeUndefined();
    expect(validateResult(catalog, plan, result).errors).toEqual([]);
    const notes = JSON.stringify(result.modelNotes);
    expect(notes).toContain(order);
    expect(notes).not.toContain('solve.smoothMachineBudget');
    expect(notes).not.toContain('solve.smoothRecipesFirst');
  });
  it.each(budgeted)('найденный план сам становится результатом, если на следующую ступень времени нет: %s', (_name, configure, limit) => {
    const { plan, result } = fromFoundPlan(configure, -1);
    expect(result.status, renderMessage(result.message, ru)).toBe('approximate');
    expect(result.message.code).toBe('solve.unprovenMachineMinimum');
    expect(result.machineBudget).toEqual({ minimum: 6, limit, used: 6, unproven: true });
    expect(result.searchProgress).toMatchObject({ completedTiers: 0 });
    expect(validateResult(catalog, plan, result).errors).toEqual([]);
  });
  it.each([['пустой', {}], ['от другой модели', { v1: 1, чужая: 2 }]])('%s стартовый план не принимается за найденный', (_name, machineStart) => {
    const plan = ironPlates(); plan.settings.objective = 'smooth-power'; plan.settings.smoothPowerExtraMachines = 2;
    const result = solve(catalog, plan, highs, performance.now() + 20000, { retainConfirmed: true, machineStart });
    expect(result.machineBudget).toMatchObject({ minimum: 6, limit: 8 });
    expect(result.machineBudget?.unproven).toBeUndefined();
    expect(validateResult(catalog, plan, result).errors).toEqual([]);
  });
  it('при максимизации выпуска допустимый стартовый план не заменяет доказанный минимум', () => {
    const plan = ingots(); plan.mode = 'maximize'; plan.settings.smoothPowerExtraMachines = 1;
    let feasible: Record<string, number> = {};
    const proven = solve(catalog, plan, { ...highs, solve: (lp, options, start) => {
      const solution = highs.solve(lp, options, start);
      if (solution.Status === 'Optimal') feasible = Object.fromEntries(Object.entries(solution.Columns).map(([id, column]) => [id, column.Primal]));
      return solution;
    } }, performance.now() + 20000, { retainConfirmed: true });
    expect(Object.keys(feasible).length).toBeGreaterThan(0);
    const result = solve(catalog, plan, highs, performance.now() + 20000, { retainConfirmed: true, machineStart: feasible });
    expect(result.machineBudget).toEqual(proven.machineBudget);
    expect(result.machineBudget?.unproven).toBeUndefined();
  });
  it('без найденного плана бюджет по-прежнему считается от доказанного минимума', () => {
    const plan = ironPlates(); plan.settings.objective = 'smooth-power'; plan.settings.smoothPowerExtraMachines = 2;
    const result = solve(catalog, plan, highs, performance.now() + 20000, { retainConfirmed: true });
    expect(result.machineBudget).toMatchObject({ minimum: 6, limit: 8 });
    expect(result.machineBudget?.unproven).toBeUndefined();
    expect(JSON.stringify(result.modelNotes)).toContain('solve.smoothMachineBudget');
  });
  /** Первая ступень прервана сроком на допустимом плане из семи машин при минимуме шесть. */
  function foundSevenMachines(laterModels?: 'Unknown'): typeof highs {
    const machineMinimum = machineMinimumModel(ironPlates());
    const machineCount = machineMinimum.split('\n')[1].replace(' obj:', '');
    const atLeastSeven = machineMinimum.replace('\nBounds\n', `\n seven:${machineCount} >= 7\nBounds\n`);
    return { ...highs, solve: (lp, options, start) => {
      if (lp === machineMinimum) return { ...highs.solve(atLeastSeven, options), Status: 'Time limit reached' } as ReturnType<typeof highs.solve>;
      const solution = highs.solve(lp, options, start);
      return laterModels && lp.includes('\nGenerals\n') ? ({ ...solution, Status: laterModels } as typeof solution) : solution;
    } };
  }
  const budgets = (report: ProductionVariants) => Object.fromEntries(report.variants.map(v => [v.id, v.result.machineBudget]));
  const expectValid = (report: ProductionVariants) => {
    for (const v of report.variants) {
      expect(hasSolution(v.result), v.id).toBe(true);
      expect(validateResult(catalog, v.plan, v.result).errors, v.id).toEqual([]);
    }
  };
  it('не доказана — «Экономия энергии» и «Проще построить» строятся от найденного плана', () => {
    const report = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    expectValid(report);
    expect(budgets(report)).toMatchObject({ economy: { minimum: 6, limit: 6, unproven: true }, simple: { minimum: 6, limit: 7, unproven: true } });
    expect(budgets(report).maximum).toBeUndefined();
    const byId = Object.fromEntries(report.variants.map(v => [v.id, v.result]));
    expect(byId.maximum.searchProgress).toMatchObject({ completedTiers: 0 });
    expect(byId.economy.message.code).toBe('solve.unprovenMachineMinimum');
    expect(report.equivalent).toBe(false);
  });
  it('партия: бюджет тоже строится от найденного плана', () => {
    const plan = ironPlates();
    plan.mode = 'maximize';
    plan.batch = { minutes: 2, items: [{ itemId: 'iron-plate', required: 140, stock: 20 }] };
    const report = solveVariants(catalog, plan, slowMachineMinimum(Infinity, plan), performance.now() + 20000);
    expectValid(report);
    expect(budgets(report)).toMatchObject({ economy: { minimum: 6, limit: 6, unproven: true }, simple: { minimum: 6, limit: 7, unproven: true } });
  });
  it('доказательству достаётся меньше половины срока', () => {
    const machineMinimum = machineMinimumModel(ironPlates());
    const limits: number[] = [];
    solveVariants(catalog, ironPlates(), { ...highs, solve: (lp, options, start) => {
      if (lp === machineMinimum) limits.push(Number(options?.time_limit));
      return highs.solve(lp, options, start);
    } }, performance.now() + 20000);
    expect(limits[0]).toBeGreaterThan(3);
    expect(limits[0]).toBeLessThan(7);
  });
  it('при продолжении доказательству достаётся больше половины срока', () => {
    const machineMinimum = machineMinimumModel(ironPlates());
    const first = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    const limits: number[] = [];
    solveVariants(catalog, ironPlates(), { ...highs, solve: (lp, options, start) => {
      if (lp === machineMinimum) limits.push(Number(options?.time_limit));
      return highs.solve(lp, options, start);
    } }, performance.now() + 20000, undefined, first);
    expect(limits[0]).toBeGreaterThan(10);
    expect(limits[0]).toBeLessThan(12.5);
  });
  const machinesOf = (report: ProductionVariants, id: string) => report.variants.find(v => v.id === id)!.result.steps.reduce((sum, step) => sum + step.installedMachines, 0);
  it('продолжение: доказанный меньший минимум вытесняет недоказанный, даже пройдя меньше ступеней', () => {
    const first = solveVariants(catalog, ironPlates(), foundSevenMachines(), performance.now() + 20000);
    expect(budgets(first).simple).toMatchObject({ minimum: 7, unproven: true });
    const second = solveVariants(catalog, ironPlates(), interruptedAfterMachineCount(ironPlates()), performance.now() + 20000, undefined, first);
    expectValid(second);
    for (const id of ['economy', 'simple']) {
      expect(budgets(second)[id], id).toMatchObject({ minimum: 6 });
      expect(budgets(second)[id]?.unproven, id).toBeUndefined();
    }
  });
  it('продолжение: при равном минимуме досчитанный план не заменяется прерванным', () => {
    const complete = solveVariants(catalog, ironPlates(), highs, performance.now() + 20000);
    const first = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    expect(budgets(first).simple).toMatchObject({ minimum: 6, unproven: true });
    const second = solveVariants(catalog, ironPlates(), interruptedAfterMachineCount(ironPlates()), performance.now() + 20000, undefined, first);
    expectValid(second);
    for (const id of ['economy', 'simple']) {
      expect(machinesOf(second, id), id).toBe(machinesOf(complete, id));
      expect(second.variants.find(v => v.id === id)!.result.power, id).toBeCloseTo(complete.variants.find(v => v.id === id)!.result.power, 6);
    }
    // У «Экономии энергии» прерванный план совпадает с досчитанным, различает только пометка: остался прежний результат.
    expect(budgets(second)).toMatchObject({ economy: { minimum: 6, unproven: true }, simple: { minimum: 6, unproven: true } });
  });
  /** Первая ступень прервана сроком на найденном плане, остальные целочисленные модели отвечают численным сбоем. */
  function failingAfterFirstTier(): typeof highs {
    const machineMinimum = machineMinimumModel(ironPlates());
    return { ...highs, solve: (lp, options, start) => {
      const solution = highs.solve(lp, options, start);
      if (!lp.includes('\nGenerals\n')) return solution;
      return { ...solution, Status: lp === machineMinimum ? 'Time limit reached' : 'Unknown' } as typeof solution;
    } };
  }
  it('продолжение: численный сбой при бюджете от найденного плана не мешает уточнить вариант, когда минимум доказан', () => {
    const complete = solveVariants(catalog, ironPlates(), highs, performance.now() + 20000);
    const first = solveVariants(catalog, ironPlates(), failingAfterFirstTier(), performance.now() + 20000);
    expect(first.variants.find(v => v.id === 'simple')!.result).toMatchObject({
      machineBudget: { unproven: true }, searchProgress: { completedTiers: 0, stopped: 'numeric' }, message: { code: 'solve.unprovenMachineMinimum' },
    });
    const second = solveVariants(catalog, ironPlates(), highs, performance.now() + 20000, undefined, first);
    expectValid(second);
    for (const id of ['economy', 'simple']) {
      expect(budgets(second)[id]?.unproven, id).toBeUndefined();
      expect(machinesOf(second, id), id).toBe(machinesOf(complete, id));
    }
  });
  it('продолжение: найденный план без пройденных ступеней уступает доказанному минимуму с тем же числом машин', () => {
    const first = solveVariants(catalog, ironPlates(), failingAfterFirstTier(), performance.now() + 20000);
    const second = solveVariants(catalog, ironPlates(), interruptedAfterMachineCount(ironPlates()), performance.now() + 20000, undefined, first);
    expectValid(second);
    for (const id of ['economy', 'simple']) {
      expect(budgets(second)[id], id).toMatchObject({ minimum: 6 });
      expect(budgets(second)[id]?.unproven, id).toBeUndefined();
    }
  });
  it('продолжение: одна ступень после найденного плана больше, чем один доказанный минимум', () => {
    const first = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    // Как у восстановленного отчёта, в котором поиск прервался после первой ступени бюджета.
    for (const id of ['economy', 'simple']) first.variants.find(v => v.id === id)!.result.searchProgress = { completedTiers: 1 };
    const second = solveVariants(catalog, ironPlates(), interruptedAfterMachineCount(ironPlates()), performance.now() + 20000, undefined, first);
    expectValid(second);
    expect(budgets(second)).toMatchObject({ economy: { minimum: 6, unproven: true }, simple: { minimum: 6, unproven: true } });
  });
  it('продолжение: сбой расчёта от большего найденного плана не помечает оставленный план от меньшего', () => {
    const everyTierInterrupted: typeof highs = { ...highs, solve: (lp, options, start) => {
      const solution = highs.solve(lp, options, start);
      return lp.includes('\nGenerals\n') ? ({ ...solution, Status: 'Time limit reached' } as typeof solution) : solution;
    } };
    const first = solveVariants(catalog, ironPlates(), everyTierInterrupted, performance.now() + 20000);
    expect(budgets(first)).toMatchObject({ economy: { minimum: 6, unproven: true }, simple: { minimum: 6, unproven: true } });
    const second = solveVariants(catalog, ironPlates(), foundSevenMachines('Unknown'), performance.now() + 20000, undefined, first);
    expectValid(second);
    for (const id of ['economy', 'simple']) {
      const result = second.variants.find(v => v.id === id)!.result;
      expect(result.machineBudget, id).toMatchObject({ minimum: 6, unproven: true });
      expect(result.message, id).toMatchObject({ code: 'solve.unprovenMachineMinimum', params: { machines: 6 } });
      expect(result.searchProgress?.stopped, id).toBeUndefined();
    }
  });
  it('продолжение: недоказанный результат не вытесняет доказанный', () => {
    const first = solveVariants(catalog, ironPlates(), interruptedAfterMachineCount(ironPlates()), performance.now() + 20000);
    expect(first.variants.find(v => v.id === 'simple')!.result.searchProgress).toBeDefined();
    const second = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000, undefined, first);
    expectValid(second);
    for (const id of ['economy', 'simple']) expect(budgets(second)[id]?.unproven, id).toBeUndefined();
  });
  it('продолжение: из двух недоказанных остаётся бюджет от меньшего найденного плана', () => {
    const seven = solveVariants(catalog, ironPlates(), foundSevenMachines(), performance.now() + 20000);
    expectValid(seven);
    expect(budgets(seven)).toMatchObject({ economy: { minimum: 7, limit: 7, unproven: true }, simple: { minimum: 7, limit: 8, unproven: true } });
    const narrowed = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000, undefined, seven);
    expectValid(narrowed);
    expect(budgets(narrowed)).toMatchObject({ economy: { minimum: 6, unproven: true }, simple: { minimum: 6, unproven: true } });
    const six = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    const kept = solveVariants(catalog, ironPlates(), foundSevenMachines(), performance.now() + 20000, undefined, six);
    expectValid(kept);
    expect(budgets(kept)).toMatchObject({ economy: { minimum: 6, unproven: true }, simple: { minimum: 6, unproven: true } });
  });
  it('не закрылась — «Компактный» сохраняет найденный план, а сырьё досчитано', () => {
    const report = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    const byId = Object.fromEntries(report.variants.map(v => [v.id, v.result]));
    expect(hasSolution(byId.maximum)).toBe(true);
    expect(byId.maximum.searchProgress).toMatchObject({ completedTiers: 0 });
    expect(hasSolution(byId.resources)).toBe(true);
  });
});

describe('численный сбой уточнения', () => {
  type Failure = 'Infeasible' | 'Unbounded' | 'Solve error' | 'Time limit reached';
  const failed = (status: Failure) => ({ Status: status, Columns: {}, Rows: [], ObjectiveValue: NaN }) as unknown as ReturnType<typeof highs.solve>;
  /**
   * Вносит сбой на ступени «Проще» после минимума машин и минимума рецептов. В первом проходе минимум машин приходит из кеша и сюда не попадает.
   * goodCalls — сколько обращений сбойной ступени решаются: первое ищет оптимум, второе проверяет его с целыми машинами.
   */
  function brokenAfterRecipeCount(fail: () => ReturnType<typeof highs.solve>, { onlySimple = false, goodCalls = 0 } = {}) {
    let simple = onlySimple, calls = 0, stage = 0, brokenStageCalls = 0;
    let previousObjective: string | undefined;
    const lastGoodStage = onlySimple ? 2 : 1;
    const engine: typeof highs = { ...highs, solve: (lp, options) => {
      calls++;
      if (simple) {
        const objective = lp.split('\n')[1];
        if (objective !== previousObjective) stage++;
        previousObjective = objective;
        if (stage > lastGoodStage && ++brokenStageCalls > goodCalls) return fail();
      }
      return highs.solve(lp, options);
    } };
    const run = (previous?: ProductionVariants) => solveVariants(catalog, ironPlates(), engine, performance.now() + 20000,
      (_report, pending) => { if (pending.join() === 'simple') simple = true; }, previous);
    return { run, calls: () => calls };
  }
  const simpleOf = (report: ProductionVariants) => report.variants.find(v => v.id === 'simple')!;

  it.each<[string, () => ReturnType<typeof highs.solve>, number]>([
    ['ложная невыполнимость', () => failed('Infeasible'), 0],
    ['ложная невыполнимость с целыми машинами', () => failed('Infeasible'), 1],
    ['ложная неограниченность', () => failed('Unbounded'), 0],
    ['ошибочный статус с целыми машинами', () => failed('Solve error'), 1],
    ['исключение HiGHS', () => { throw new Error('Unable to solve the problem'); }, 0],
  ])('показывает последний подтверждённый план вместо ошибки: %s', (_name, fail, goodCalls) => {
    const simple = simpleOf(brokenAfterRecipeCount(fail, { goodCalls }).run());
    expect(simple.result.status).toBe('approximate');
    expect(simple.result.message.code).toBe('solve.numericFailureWithPlan');
    expect(simple.result.modelNotes?.[0].code).toBe('solve.numericFailureWithPlan');
    expect(simple.result.searchProgress).toMatchObject({ completedTiers: 2, machineMinimum: 6, stopped: 'numeric' });
    expect(simple.result.steps.reduce((sum, s) => sum + s.installedMachines, 0)).toBeGreaterThanOrEqual(6);
    expect(validateResult(catalog, simple.plan, simple.result).errors).toEqual([]);
  });
  it('исключение HiGHS без подтверждённой ступени остаётся ошибкой с её текстом', () => {
    const engine: typeof highs = { ...highs, solve: () => { throw new Error('Unable to solve the problem'); } };
    const result = solve(catalog, ironPlates(), engine, undefined, { retainConfirmed: true });
    expect(result.status).toBe('error');
    expect(renderMessage(result.message, ru)).toBe('Unable to solve the problem');
  });
  it('сбой до подтверждения всего выпуска остаётся ошибкой', () => {
    const plan = ironPlates();
    plan.mode = 'maximize'; plan.policy = 'priority';
    plan.targets.push({ itemId: 'iron-ingot', rate: 1, scale: 1, weight: 1 });
    let firstObjective: string | undefined;
    const engine: typeof highs = { ...highs, solve: (lp, options) => {
      const objective = lp.split('\n')[1];
      firstObjective ??= objective;
      return objective === firstObjective ? highs.solve(lp, options) : failed('Infeasible');
    } };
    const result = solve(catalog, plan, engine, undefined, { retainConfirmed: true });
    expect(result.status).toBe('error');
    expect(result.message.code).toBe('solve.refinementNumericFailure');
    expect(result.searchProgress).toBeUndefined();
  });
  it('продолжение не пересчитывает сбой', () => {
    const { run, calls } = brokenAfterRecipeCount(() => failed('Infeasible'));
    const first = run();
    const before = calls();
    const next = run(first);
    expect(calls()).toBe(before);
    expect(simpleOf(next).result).toEqual(simpleOf(first).result);
    expect(next.equivalent).toBe(false);
  });
  it.each([0, 1])('сбой на той же ступени, где раньше кончилось время, прекращает продолжение и сохраняет план; успешных обращений ступени: %i', goodCalls => {
    const timedOut = brokenAfterRecipeCount(() => failed('Time limit reached')).run();
    expect(simpleOf(timedOut).result.message.code).toBe('solve.timedOutWithPlan');
    const failing = brokenAfterRecipeCount(() => failed('Infeasible'), { onlySimple: true, goodCalls });
    const stopped = failing.run(timedOut);
    const { result } = simpleOf(stopped);
    expect(result.message.code).toBe('solve.numericFailureWithPlan');
    expect(result.modelNotes?.map(n => n.code)).not.toContain('solve.timedOutWithPlan');
    expect(result.searchProgress).toEqual({ ...simpleOf(timedOut).result.searchProgress, stopped: 'numeric' });
    expect(result.steps).toEqual(simpleOf(timedOut).result.steps);
    const before = failing.calls();
    failing.run(stopped);
    expect(failing.calls()).toBe(before);
  });
});
