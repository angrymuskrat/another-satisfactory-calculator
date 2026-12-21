import { describe, expect, it } from 'vitest';
import type { ConstructionModel } from '../packages/domain/construction';
import { createDefaultPlan } from '../packages/domain/defaults';
import { plainText } from '../packages/domain/messages';
import type { Catalog, Plan, Result } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { planStatus } from '../apps/web/src/planStatus';

const catalog = gameCatalog as unknown as Catalog;

function setup(options: { mode?: Plan['mode']; rate?: number; minRate?: number; produced?: number; resources?: Result['resources']; average?: number; peak?: number;
  limit?: number | null; peakLimit?: number | null; reserve?: number; external?: { power: number | null }[]; surplus?: Result['surplus']; exports?: Result['exports'] } = {}) {
  const plan = createDefaultPlan(catalog);
  plan.mode = options.mode ?? 'target';
  plan.targets = [{ itemId: 'iron-plate', rate: options.rate ?? 60, weight: 1, scale: 1, ...(options.minRate !== undefined && { minRate: options.minRate }) }];
  plan.settings.powerLimit = options.limit ?? null;
  plan.settings.peakPowerLimit = options.peakLimit ?? null;
  plan.settings.powerReserve = options.reserve ?? 0;
  const result: Result = { status: 'optimal', message: plainText(''), products: [{ itemId: 'iron-plate', rate: options.produced ?? 60 }], steps: [],
    resources: options.resources ?? [], surplus: options.surplus ?? [], exports: options.exports,
    power: 0, productionPower: 0, extractionPower: 0, sinkPower: 0, installedPower: 0, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = { averagePower: options.average ?? 10, peakPower: options.peak ?? 20,
    externalSources: (options.external ?? []).map((s, i) => ({ sourceId: `ext${i}`, name: plainText('x'), itemId: 'iron-ore', rate: 1, power: s.power })) } as unknown as ConstructionModel;
  return { plan, result, model };
}
const source = (rate: number, limit: number | null, sourceId = 'iron-ore') => ({ sourceId, itemId: 'iron-ore', rate, limit, power: 0 });

describe('состояние плана', () => {
  it('заказ 60/мин и выпуск 45 — не хватает; выпуск по заказу — выполнен; выше заказа — сверх', () => {
    const short = setup({ produced: 45 });
    expect(planStatus(short.plan, short.result, short.model).outputs).toEqual([{ itemId: 'iron-plate', rate: 45, wanted: 60, state: 'short' }]);
    const met = setup({ produced: 60 });
    expect(planStatus(met.plan, met.result, met.model).outputs[0].state).toBe('met');
    const almost = setup({ produced: 60 - 1e-9 });
    expect(planStatus(almost.plan, almost.result, almost.model).outputs[0].state).toBe('met');
    const over = setup({ produced: 75 });
    expect(planStatus(over.plan, over.result, over.model).outputs[0]).toMatchObject({ wanted: 60, state: 'over' });
  });

  it('максимум без минимума — без заказа; с минимумом сравнивается с ним', () => {
    const free = setup({ mode: 'maximize', produced: 123 });
    expect(planStatus(free.plan, free.result, free.model).outputs).toEqual([{ itemId: 'iron-plate', rate: 123, wanted: null, state: 'free' }]);
    const floor = setup({ mode: 'maximize', minRate: 100, produced: 80 });
    expect(planStatus(floor.plan, floor.result, floor.model).outputs[0]).toMatchObject({ wanted: 100, state: 'short' });
  });

  it('продукт без цели в плане не имеет заказа', () => {
    const { plan, result, model } = setup();
    result.products.push({ itemId: 'wire', rate: 5 });
    expect(planStatus(plan, result, model).outputs[1]).toEqual({ itemId: 'wire', rate: 5, wanted: null, state: 'free' });
  });

  it('сырьё выше лимита, у лимита и в запасе различаются', () => {
    const { plan, result, model } = setup({ resources: [source(300, 240, 'a'), source(239, 240, 'b'), source(100, 240, 'c'), source(500, null, 'd')] });
    const raw = planStatus(plan, result, model).raw;
    expect(raw.over.map(s => s.sourceId)).toEqual(['a']);
    expect(raw.full.map(s => s.sourceId)).toEqual(['b']);
    expect(raw.limited).toBe(3);
  });

  it('ровно лимит — у лимита, не выше; нулевой лимит с расходом — выше', () => {
    const exact = setup({ resources: [source(240, 240, 'a'), source(1, 0, 'b'), source(0, 0, 'c')] });
    const raw = planStatus(exact.plan, exact.result, exact.model).raw;
    expect(raw.full.map(s => s.sourceId)).toEqual(['a']);
    expect(raw.over.map(s => s.sourceId)).toEqual(['b']);
  });

  it('источник без расхода и вне плана в расчёт не входит', () => {
    const { plan, result, model } = setup({ resources: [source(0, 100, 'unused')] });
    expect(planStatus(plan, result, model).raw).toEqual({ over: [], full: [], limited: 0 });
  });

  it('средняя мощность выше бюджета и пик выше лимита отмечаются отдельно', () => {
    const avg = setup({ average: 150, peak: 150, limit: 100 });
    expect(planStatus(avg.plan, avg.result, avg.model).power).toEqual({ average: 150, peak: 150, averageLimit: 100, peakLimit: null, averageOver: true, peakOver: false, unknownImport: false });
    const peak = setup({ average: 50, peak: 150, limit: 100, peakLimit: 120 });
    expect(planStatus(peak.plan, peak.result, peak.model).power).toMatchObject({ averageOver: false, peakOver: true });
    const exact = setup({ average: 100, peak: 120, limit: 100, peakLimit: 120 });
    expect(planStatus(exact.plan, exact.result, exact.model).power).toMatchObject({ averageOver: false, peakOver: false });
  });

  it('резерв сети входит в сравнение пика', () => {
    const { plan, result, model } = setup({ peak: 110, peakLimit: 120, reserve: 20 });
    expect(planStatus(plan, result, model).power.peakOver).toBe(true);
  });

  it('внешняя поставка с неизвестной энергией — неизвестный импорт, известная — нет', () => {
    const unknown = setup({ external: [{ power: 5 }, { power: null }] });
    expect(planStatus(unknown.plan, unknown.result, unknown.model).power.unknownImport).toBe(true);
    const known = setup({ external: [{ power: 5 }] });
    expect(planStatus(known.plan, known.result, known.model).power.unknownImport).toBe(false);
  });

  describe('партия', () => {
    const batchSetup = (items: { itemId: string; required: number; stock: number }[], products: Result['products']) => {
      const base = setup({ rate: 1, produced: 1 });
      base.plan.batch = { minutes: 30, items };
      base.result.products = products;
      return base;
    };

    it('цели плана не сравниваются с выпуском: ложной нехватки нет, заказа нет', () => {
      const { plan, result, model } = batchSetup([{ itemId: 'iron-plate', required: 100, stock: 40 }], [{ itemId: 'iron-plate', rate: 2 }]);
      plan.targets[0].rate = 500;
      const status = planStatus(plan, result, model);
      expect(status.outputs).toEqual([{ itemId: 'iron-plate', rate: 2, wanted: null, state: 'free' }]);
      expect(status.batch).toEqual({ minutes: 30, stalled: [] });
    });

    it('предмет без потока — в списке остановившихся, время считается по остальным', () => {
      const { plan, result, model } = batchSetup([{ itemId: 'iron-plate', required: 100, stock: 40 }, { itemId: 'wire', required: 10, stock: 0 }], [{ itemId: 'iron-plate', rate: 4 }]);
      expect(planStatus(plan, result, model).batch).toEqual({ minutes: 15, stalled: ['wire'] });
    });

    it('всё в запасе — времени нет и ничего не остановилось', () => {
      const { plan, result, model } = batchSetup([{ itemId: 'iron-plate', required: 40, stock: 40 }], []);
      expect(planStatus(plan, result, model).batch).toEqual({ minutes: null, stalled: [] });
    });

    it('без партии поля batch нет', () => {
      const { plan, result, model } = setup();
      expect(planStatus(plan, result, model).batch).toBeUndefined();
    });
  });

  it('избытки и отгрузки передаются без потерь', () => {
    const surplus = [{ itemId: 'wire', rate: 3 }, { itemId: 'screw', rate: 0.5 }];
    const exports = [{ itemId: 'iron-plate', rate: 10 }];
    const { plan, result, model } = setup({ surplus, exports });
    const status = planStatus(plan, result, model);
    expect(status.surplus).toEqual(surplus);
    expect(status.exports).toEqual(exports);
    const none = setup();
    expect(planStatus(none.plan, none.result, none.model)).toMatchObject({ surplus: [], exports: [] });
  });
});
