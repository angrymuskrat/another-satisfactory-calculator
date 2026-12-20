import { beforeAll, describe, expect, it } from 'vitest';
import data from '../packages/game-data/catalog.json';
import type { Catalog, Plan, ProductionVariants } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { parsePlan } from '../packages/domain/validation';
import { analyze } from '../packages/solver/analysis';
import { residueCandidates } from '../packages/solver/residues';
import { attachResidueDiagnosis, diagnoseResidues } from '../packages/solver/diagnoseResidues';
import { emptyResult, solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';
import { createHighs } from '../packages/solver/highs';
import { plainText } from '../packages/domain/messages';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';

const catalog = data as Catalog;
let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });
const itemId = 'heavy-oil-residue';
const conditionalReceiver = 'Условный получатель для проверки';
function oil(mode: Plan['mode'] = 'target') {
  const plan = createDefaultPlan(catalog);
  plan.mode = mode;
  plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 30, count: 1, clock: 100, purity: 1, minerId: '' }];
  plan.targets = [{ itemId: 'plastic', rate: 20, scale: 1, weight: 1 }];
  plan.settings.enabledRecipeIds = ['plastic'];
  plan.settings.enabledBuildingIds = ['oil-refinery', 'packager', 'awesome-sink'];
  return plan;
}
function analyzeOil(plan: Plan, receiver = '') {
  return analyze(catalog, plan, highs, { kind: 'residues', itemId, receiver, conditionalReceiver, limit: 10 }).residues!;
}

it('переработка запрещает отгрузку лишней жидкости, сохраняет заказанную и отклоняет поддельный результат', () => {
  const plan = oil();
  plan.settings.objective = 'power';
  plan.exports = [{ itemId, name: 'Топливная фабрика', limit: 10 }];
  const result = solve(catalog, plan, highs);
  expect(result.exports?.[0]?.rate).toBeCloseTo(10);
  plan.settings.processFluidsOnSite = true;
  expect(parsePlan(plan).settings.processFluidsOnSite).toBe(true);
  expect(solve(catalog, plan, highs).status).toBe('infeasible');
  expect(validateResult(catalog, plan, result).errors.map(e => renderMessage(e, ru)).join(' ')).toMatch(/получател/);
  plan.targets.push({ itemId, rate: 10, scale: 1, weight: 1 });
  expect(solve(catalog, plan, highs).products[1].rate).toBeCloseTo(10);
  plan.targets.pop();
  plan.settings.processFluidsOnSite = false;
  plan.exports[0].name = '  ';
  expect(solve(catalog, plan, highs).status).toBe('infeasible');
});

it.each(['target', 'maximize'] as const)('после блокировки в режиме %s проверяет конечную отгрузку и сохраняет исходный заказ', mode => {
  const p = oil(mode);
  const old = structuredClone(p);
  const baseline = solve(catalog, p, highs);
  expect(baseline.products.some(f => f.rate > 0)).toBe(false);
  expect(residueCandidates(catalog, p, baseline)).toContain(itemId);
  const report = analyzeOil(p);
  const outlet = report.routes.find(r => r.id === 'export')!;
  expect(outlet.conditionalReceiver).toBe(true);
  expect(outlet.result.products[0].rate).toBeCloseTo(20);
  expect(outlet.result.exports?.[0].rate).toBeCloseTo(10);
  expect(p).toEqual(old);
  expect(report.routes.every(r => r.result.products[0].rate > 19.99999 && !r.result.surplus.some(f => f.itemId === itemId))).toBe(true);
});

it('сравнивает кокс и упаковку при одном выпуске, включая расход тары и локальные МВт отдельно от энергии импорта', () => {
  const p = oil();
  p.settings.enabledRecipeIds.push('petroleum-coke', 'packaged-heavy-oil-residue');
  p.sources.push({ ...p.sources[0], id: 'container', itemId: 'empty-canister', limit: 10, importPower: 1 });
  const report = analyzeOil(p, 'Получатель мазута');
  const coke = report.routes.find(r => r.id === 'recipe:petroleum-coke:sink')!;
  const packing = report.routes.find(r => r.id === 'recipe:packaged-heavy-oil-residue:sink')!;
  expect(coke.localPower).toBeCloseTo(64.8, 2);
  expect(packing.localPower).toBeCloseTo(62.34, 2);
  expect(packing.result.power - packing.localPower).toBeCloseTo(10);
  expect(coke.result.surplus).toContainEqual({ itemId: 'petroleum-coke', rate: expect.closeTo(30) });
  expect(packing.result.surplus).toContainEqual({ itemId: 'packaged-heavy-oil-residue', rate: expect.closeTo(10) });
  for (const route of [coke, packing]) {
    expect(route.machines).toBe(3);
    expect(route.materials.complete).toBe(true);
    expect(validateResult(catalog, route.plan, route.result).errors).toEqual([]);
  }
  expect(report.routes.find(r => r.id === 'export')!.conditionalReceiver).toBe(false);
  p.sources.pop();
  expect(analyzeOil(p).routes.some(r => r.id === 'recipe:packaged-heavy-oil-residue:sink')).toBe(false);
});

it('соблюдает мир, локальные запреты зданий и пропускает подсказку для пластин без остатка', () => {
  const p = oil();
  p.world = { id: 'world', revision: 1, unlockedRecipeIds: ['plastic', 'petroleum-coke'], unlockedBuildingIds: ['oil-refinery'],
    unlockedMilestoneIds: [], beltId: p.settings.beltId, pipeId: p.settings.pipeId, overclockUnlocked: true };
  expect(analyzeOil(p).routes.every(r => r.result.surplus.length === 0 && !r.plan.settings.allowSink)).toBe(true);
  delete p.world;
  p.settings.enabledBuildingIds = ['oil-refinery'];
  expect(analyzeOil(p).routes.every(r => r.result.surplus.length === 0)).toBe(true);
  const plates = createDefaultPlan(catalog);
  plates.targets[0].itemId = 'iron-plate';
  plates.settings.enabledRecipeIds = ['iron-plate', 'iron-ingot'];
  expect(residueCandidates(catalog, plates, solve(catalog, plates, highs))).toEqual([]);
});

it('предлагает прямую утилизацию только для принимаемого твёрдого остатка и сохраняет лимиты', () => {
  const plan = oil();
  plan.targets[0].itemId = 'fuel';
  plan.settings.enabledRecipeIds = ['fuel'];
  const request = { kind: 'residues' as const, itemId: 'polymer-resin', receiver: '', conditionalReceiver, limit: 15 };
  const compare = () => analyze(catalog, plan, highs, request).residues!;
  const route = compare().routes.find(r => r.id === 'sink')!;
  expect(route.result.surplus[0]).toEqual({ itemId: 'polymer-resin', rate: expect.closeTo(15) });
  expect(route.result.sinkPower).toBe(30);
  expect(plan.settings.allowSink).toBe(false);
  plan.settings.buildingLimits = { 'awesome-sink': 0 };
  expect(compare().routes.some(r => r.result.sinkPower > 0)).toBe(false);
});

describe('побочные продукты, которым нужен отвод', () => {
  function order(targets: [string, number][], sources: [string, number | null][], recipes: string[] | null, mode: Plan['mode'] = 'target') {
    const plan = createDefaultPlan(catalog);
    plan.mode = mode;
    plan.targets = targets.map(([itemId, rate]) => ({ itemId, rate, scale: 1, weight: 1 }));
    plan.sources = sources.map(([itemId, limit]) => ({ id: itemId, itemId, kind: 'flow', limit, count: 1, clock: 100, purity: 1, minerId: '' }));
    if (recipes) plan.settings.enabledRecipeIds = recipes;
    return plan;
  }
  const fuel = (recipes: string[] | null = ['fuel']) => order([['fuel', 10]], [['crude-oil', 300]], recipes, 'maximize');

  it('называет смолу с её потоком для наибольшего выпуска топлива', () => {
    expect(diagnoseResidues(catalog, fuel(), highs)).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(150, 6) }]);
  });

  it('при всех обычных рецептах не предлагает сырьё и посторонние предметы', () => {
    const ids = diagnoseResidues(catalog, fuel(null), highs).map(f => f.itemId);
    expect(ids).toContain('polymer-resin');
    for (const id of ['crude-oil', 'water', 'power-shard']) expect(ids).not.toContain(id);
  });

  it('без побочных продуктов возвращает пустой список', () => {
    expect(diagnoseResidues(catalog, order([['iron-plate', 60]], [['iron-ore', 300]], ['iron-ingot', 'iron-plate']), highs)).toEqual([]);
  });

  it('в заказе считает остаток только от заказанного количества', () => {
    expect(diagnoseResidues(catalog, order([['fuel', 100]], [['crude-oil', 300]], ['fuel']), highs)).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(75, 6) }]);
  });

  it('упорядочивает остатки по убыванию потока, равные — по id', () => {
    const both = (plastic: number) => diagnoseResidues(catalog, order([['fuel', 40], ['plastic', plastic]], [['crude-oil', 300]], ['fuel', 'plastic']), highs);
    expect(both(20)).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(30, 6) }, { itemId: 'heavy-oil-residue', rate: expect.closeTo(10, 6) }]);
    expect(both(60).map(f => f.itemId)).toEqual(['heavy-oil-residue', 'polymer-resin']);
  });

  it('не требует отвода попутной воды, которую расходует сама цепочка', () => {
    const plan = order([['aluminum-scrap', 60]], [['bauxite', 300], ['coal', 300], ['water', 300]], ['aluminum-scrap', 'alumina-solution']);
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([{ itemId: 'silica', rate: expect.closeTo(50 / 3, 6) }]);
  });

  it('без конечного сырья, доступных рецептов или оставшегося заказа ничего не утверждает', () => {
    const unlimited = fuel();
    unlimited.sources[0].limit = null;
    expect(diagnoseResidues(catalog, unlimited, highs)).toEqual([]);
    expect(diagnoseResidues(catalog, fuel([]), highs)).toEqual([]);
    expect(diagnoseResidues(catalog, { ...fuel(), batch: { minutes: 10, items: [{ itemId: 'fuel', required: 10, stock: 10 }] } }, highs)).toEqual([]);
    expect(diagnoseResidues(catalog, { ...fuel(), schemaVersion: 2 as 1 }, highs)).toEqual([]);
  });

  it('не называет предмет, который примет доступный утилизатор', () => {
    const plan = fuel();
    plan.settings.allowSink = true;
    plan.settings.powerLimit = 0;
    expect(solve(catalog, plan, highs).products[0].rate).toBe(0);
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([]);
    plan.settings.buildingLimits = { 'awesome-sink': 0 };
    expect(diagnoseResidues(catalog, plan, highs).map(f => f.itemId)).toEqual(['polymer-resin']);
    const both = order([['fuel', 40], ['plastic', 20]], [['crude-oil', 300]], ['fuel', 'plastic']);
    both.settings.allowSink = true;
    expect(diagnoseResidues(catalog, both, highs)).toEqual([{ itemId: 'heavy-oil-residue', rate: expect.closeTo(10, 6) }]);
  });

  it('не называет предмет с действующей отгрузкой', () => {
    const shipped = (itemId: string, limit: number, name = 'Соседняя фабрика', processFluidsOnSite = false) => {
      const plan = order([['fuel', 40], ['plastic', 20]], [['crude-oil', 300]], ['fuel', 'plastic']);
      plan.exports = [{ itemId, limit, name }];
      plan.settings.processFluidsOnSite = processFluidsOnSite;
      return diagnoseResidues(catalog, plan, highs).map(f => f.itemId);
    };
    expect(shipped('polymer-resin', 30)).toEqual(['heavy-oil-residue']);
    expect(shipped('heavy-oil-residue', 10)).toEqual(['polymer-resin']);
    expect(shipped('polymer-resin', 0)).toEqual(['polymer-resin', 'heavy-oil-residue']);
    expect(shipped('polymer-resin', 30, ' ')).toEqual(['polymer-resin', 'heavy-oil-residue']);
    expect(shipped('heavy-oil-residue', 10, 'Соседняя фабрика', true)).toEqual(['polymer-resin', 'heavy-oil-residue']);
  });

  it('в заказе и партии отгрузка закрывает остаток только целиком, при максимуме — с любым положительным лимитом', () => {
    const shipped = (plan: Plan, limit: number) => {
      plan.exports = [{ itemId: 'polymer-resin', limit, name: 'Соседняя фабрика' }];
      return diagnoseResidues(catalog, plan, highs);
    };
    const resin = [{ itemId: 'polymer-resin', rate: expect.closeTo(150, 6) }];
    const target = order([['fuel', 200]], [['crude-oil', 300]], ['fuel']);
    expect(solve(catalog, { ...target, exports: [{ itemId: 'polymer-resin', limit: 100, name: 'Соседняя фабрика' }] }, highs).products).toEqual([]);
    expect(shipped(target, 100)).toEqual(resin);
    expect(shipped(target, 150)).toEqual([]);
    const batch = { ...fuel(), batch: { minutes: 10, items: [{ itemId: 'fuel', required: 2000, stock: 0 }] } };
    expect(shipped(batch, 100)).toEqual(resin);
    expect(shipped(batch, 150)).toEqual([]);
    expect(solve(catalog, { ...fuel(), exports: [{ itemId: 'polymer-resin', limit: 100, name: 'Соседняя фабрика' }] }, highs).products[0].rate).toBeGreaterThan(0);
    expect(shipped(fuel(), 100)).toEqual([]);
  });

  describe('обязательный минимум при максимуме', () => {
    const ship = (itemId: string, limit: number) => ({ itemId, limit, name: 'Соседняя фабрика' });
    const both = (policy: Plan['policy'], oil: number, fuelMinimum: number) => {
      const plan = { ...order([['fuel', 40], ['plastic', 20]], [['crude-oil', oil]], ['fuel', 'plastic'], 'maximize'), policy };
      plan.targets[0].minRate = fuelMinimum;
      return plan;
    };
    const named = (plan: Plan) => diagnoseResidues(catalog, plan, highs);

    it('при пропорциях называет смолу, пока отгрузка не вмещает остаток обязательного выпуска', () => {
      const plan = both('proportional', 90, 40);
      const resin = { itemId: 'polymer-resin', rate: expect.closeTo(30, 6) }, heavy = { itemId: 'heavy-oil-residue', rate: expect.closeTo(10, 6) };
      plan.exports = [ship('polymer-resin', 1)];
      expect(named(plan)).toEqual([resin, heavy]);
      plan.exports = [ship('polymer-resin', 1), ship('heavy-oil-residue', 10)];
      expect(solve(catalog, plan, highs).products).toEqual([]);
      expect(named(plan)).toEqual([resin]);
      plan.exports = [ship('polymer-resin', 30), ship('heavy-oil-residue', 10)];
      expect(named(plan)).toEqual([]);
      expect(solve(catalog, plan, highs).products.map(p => p.rate)).toEqual([expect.closeTo(40, 5), expect.closeTo(20, 5)]);
    });

    it('сравнивает отгрузку с остатком минимума, а не наибольшего выпуска', () => {
      const plan = both('proportional', 180, 40);
      plan.exports = [ship('polymer-resin', 30), ship('heavy-oil-residue', 10)];
      expect(named(plan)).toEqual([]);
      plan.exports = [ship('polymer-resin', 29), ship('heavy-oil-residue', 10)];
      expect(named(plan)).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(60, 6) }]);
    });

    it.each(['priority', 'weighted'] as const)('при политике %s минимум топлива не требует отвода от второй цели', policy => {
      const plan = both(policy, 90, 40);
      const shipped = (limit: number) => ({ ...plan, exports: [ship('polymer-resin', limit), ship('heavy-oil-residue', 1)] });
      expect(solve(catalog, shipped(29), highs).products).toEqual([]);
      expect(named(shipped(29))).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(30, 6) }]);
      expect(solve(catalog, shipped(30), highs).products[0].rate).toBeCloseTo(40, 5);
      expect(named(shipped(30))).toEqual([]);
    });

    it('минимум, закрытый неограниченной поставкой, не требует отвода', () => {
      const plan = both('priority', 90, 40);
      plan.sources.push({ ...plan.sources[0], id: 'fuel', itemId: 'fuel', limit: null });
      expect(named(plan).map(f => f.itemId)).toEqual(['heavy-oil-residue']);
      plan.exports = [ship('heavy-oil-residue', 1)];
      expect(named(plan)).toEqual([]);
    });

    it('при минимуме больше доступного сырья ничего не утверждает', () => {
      expect(named(both('proportional', 90, 50))).toEqual([]);
      expect(named(both('priority', 90, 100))).toEqual([]);
    });
  });

  it.each([300, null])('считает остаток только от выпуска в пределах maxRate при лимите нефти %s', limit => {
    const plan = fuel();
    plan.targets[0].maxRate = 10;
    plan.sources[0].limit = limit;
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(7.5, 6) }]);
  });

  function closedFuel() {
    const plan = order([['fuel', 10], ['plastic', 10]], [['crude-oil', 300]], ['fuel', 'plastic'], 'maximize');
    plan.targets[0].maxRate = 0;
    return plan;
  }

  it('при пропорциях нулевой maxRate одной цели не выдаёт за нехватку отвода', () => {
    const plan = closedFuel();
    expect(solve(catalog, plan, highs).products.every(p => p.rate === 0)).toBe(true);
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([]);
  });

  it.each(['priority', 'weighted'] as const)('при политике %s цель с нулевым maxRate не обнуляет остатки второй цели', policy => {
    const plan = { ...closedFuel(), policy };
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([{ itemId: 'heavy-oil-residue', rate: expect.closeTo(100, 6) }]);
    plan.targets[1].maxRate = 0;
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([]);
  });

  it('с собственной электростанцией не даёт неполного списка без отходов генератора', () => {
    const plan = fuel(null);
    plan.settings.selfSupply = 'uranium';
    expect(diagnoseResidues(catalog, plan, highs)).toEqual([]);
  });

  it('дополняет отчёт только при нулевом выпуске без дефицита сырья и рабочих планов', () => {
    const plan = fuel();
    const zero = { ...emptyResult('optimal', plainText('')), products: [{ itemId: 'fuel', rate: 0 }] };
    const diagnosed = (extra: Partial<ProductionVariants> = {}, rate = 0) => {
      const result = { ...zero, products: [{ itemId: 'fuel', rate }] };
      const report: ProductionVariants = { equivalent: false, variants: [{ id: 'maximum', label: plainText(''), plan, result }], ...extra };
      attachResidueDiagnosis(catalog, plan, highs, report);
      return report.blockedResidues;
    };
    expect(diagnosed()).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(150, 6) }]);
    expect(diagnosed({}, 200)).toBeUndefined();
    expect(diagnosed({ supplyGaps: [{ itemId: 'crude-oil', available: 0, extra: 1, minimumExtra: 1, consumers: [] }] })).toBeUndefined();
    expect(diagnosed({ workingPlans: [{ id: 'working', label: plainText(''), plan, result: zero }] })).toBeUndefined();
  });
});
