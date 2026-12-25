import { beforeAll, describe, expect, it } from 'vitest';
import catalogData from '../packages/game-data/catalog.json';
import { createDefaultPlan } from '../packages/domain/defaults';
import { effectivePlan } from '../packages/domain/availability';
import { buildConstruction } from '../packages/domain/construction';
import { defaultMinerId, extractorDisabled, extractors, setExtractorEnabled } from '../packages/domain/extractors';
import { sourceCapacity } from '../packages/domain/sourceCapacity';
import { supplyChange } from '../packages/domain/supplyGap';
import type { Catalog, Plan, Source } from '../packages/domain/types';
import { parseCatalogPlan } from '../packages/domain/worldPlanValidation';
import { createWorld, snapshotWorld } from '../packages/domain/worlds';
import { createHighs } from '../packages/solver/highs';
import { attachSupplyDiagnosis } from '../packages/solver/diagnoseSupply';
import { solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';
import { rendered } from './renderError';

const catalog = catalogData as Catalog;
let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

const oreNode: Source = { id: 'ore', itemId: 'iron-ore', kind: 'node', limit: null, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 };
const waterWell: Source = { id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } };
function ingots(disabled?: string[]): Plan {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'iron-ingot', rate: 60, weight: 1, scale: 1 }];
  plan.sources = [{ ...oreNode }];
  plan.settings.enabledRecipeIds = ['iron-ingot'];
  plan.settings.resourcePolicy = 'listed-only';
  if (disabled) plan.settings.disabledExtractorIds = disabled;
  return plan;
}
const water = (disabled?: string[]): Plan => ({ ...ingots(disabled), targets: [{ itemId: 'water', rate: 1, weight: 1, scale: 1 }], sources: [structuredClone(waterWell)] });
const inWorld = (plan: Plan, unlocked: string[]): Plan => ({ ...plan, world: { ...snapshotWorld(createWorld(catalog, 'Мир', 'w', plan)), unlockedBuildingIds: [...plan.settings.enabledBuildingIds, ...unlocked] } });
const solved = (plan: Plan) => {
  const result = solve(catalog, plan, highs);
  expect(validateResult(catalog, plan, result).errors).toEqual([]);
  return result;
};

describe('список добытчиков и выключение', () => {
  it('пять добытчиков каталога и два здания скважины', () => {
    const list = extractors(catalog);
    expect(list.map(e => e.id)).toEqual(['miner-mk1', 'miner-mk2', 'miner-mk3', 'oil-pump', 'water-extractor', 'resource-well-pressurizer', 'resource-well-extractor']);
    expect(list[0]).toEqual({ id: 'miner-mk1', name: { ref: 'miner', id: 'miner-mk1' }, icon: '/icons/miner-mk1.png', power: 5, well: false });
    expect(list.slice(5).map(e => [e.power, e.well, e.name])).toEqual([[150, true, { code: 'schematic.wellPressurizer' }], [0, true, { code: 'schematic.wellExtractor' }]]);
  });
  it('включение последнего добытчика убирает ключ, повторное выключение не создаёт повтора', () => {
    const settings = ingots().settings;
    const off = setExtractorEnabled(settings, 'miner-mk1', false);
    expect(off.disabledExtractorIds).toEqual(['miner-mk1']);
    expect(setExtractorEnabled(off, 'miner-mk1', false).disabledExtractorIds).toEqual(['miner-mk1']);
    expect(JSON.stringify(setExtractorEnabled(off, 'miner-mk1', true))).toBe(JSON.stringify(settings));
    expect('disabledExtractorIds' in setExtractorEnabled({ ...settings, disabledExtractorIds: [] }, 'miner-mk1', true)).toBe(false);
    expect('disabledExtractorIds' in settings).toBe(false);
  });
  it('скважину останавливает любое из двух зданий, внешний поток — ничто', () => {
    const settings = ingots().settings;
    for (const id of ['resource-well-pressurizer', 'resource-well-extractor']) expect(extractorDisabled({ ...settings, disabledExtractorIds: [id] }, waterWell)).toBe(true);
    expect(extractorDisabled({ ...settings, disabledExtractorIds: ['water-extractor'] }, waterWell)).toBe(false);
    expect(extractorDisabled({ ...settings, disabledExtractorIds: ['miner-mk1'] }, { ...oreNode, kind: 'flow' })).toBe(false);
    expect(extractorDisabled(settings, oreNode)).toBe(false);
  });
  it('правка непустого списка не переставляет ключи настроек', () => {
    const settings = { disabledExtractorIds: ['miner-mk2'], ...ingots().settings };
    const toggled = setExtractorEnabled(setExtractorEnabled(settings, 'miner-mk1', false), 'miner-mk1', true);
    expect(JSON.stringify(toggled)).toBe(JSON.stringify(settings));
  });
  it('новый узел берёт первый включённый добытчик, а без них — первый подходящий', () => {
    expect(defaultMinerId(catalog, ingots(), 'iron-ore')).toBe('miner-mk1');
    expect(defaultMinerId(catalog, ingots(['miner-mk1']), 'iron-ore')).toBe('miner-mk2');
    expect(defaultMinerId(catalog, ingots(['miner-mk1', 'miner-mk2', 'miner-mk3']), 'iron-ore')).toBe('miner-mk1');
    expect(defaultMinerId(catalog, ingots(), 'iron-plate')).toBeUndefined();
  });
  it('в мире новый узел берёт добытчик, который и открыт, и включён', () => {
    const plan = createDefaultPlan(catalog);
    plan.world = snapshotWorld(createWorld(catalog, 'Мир', 'w', plan));
    expect(defaultMinerId(catalog, plan, 'iron-ore')).toBe('miner-mk2');
    expect(defaultMinerId(catalog, inWorld(ingots(['miner-mk1']), ['miner-mk1', 'miner-mk3']), 'iron-ore')).toBe('miner-mk3');
    expect(defaultMinerId(catalog, inWorld(ingots(['miner-mk1']), ['miner-mk1']), 'iron-ore')).toBe('miner-mk1');
  });
});

describe('расчёт с выключенным добытчиком', () => {
  it.each([['без мира', (plan: Plan) => plan], ['в мире с открытым добытчиком', (plan: Plan) => inWorld(plan, ['miner-mk1'])]])('даёт нулевой поток только своим узлам: %s', (_, place) => {
    expect(solved(place(ingots())).products[0].rate).toBeCloseTo(60, 5);
    const off = solved(place(ingots(['miner-mk1'])));
    expect(off.products[0].rate).toBe(0);
    expect(off.resources).toEqual([expect.objectContaining({ sourceId: 'ore', rate: 0, limit: 0 })]);
    expect(solved(place(ingots(['miner-mk2']))).products[0].rate).toBeCloseTo(60, 5);
  });
  it('план без выключений и без мира остаётся тем же объектом', () => {
    for (const plan of [ingots(), ingots([]), ingots(['miner-mk2'])]) expect(effectivePlan(catalog, plan)).toBe(plan);
  });
  it('закрытый в мире добытчик остаётся закрытым, когда в плане он включён', () => {
    expect(solved(inWorld(ingots(), ['miner-mk2'])).products[0].rate).toBe(0);
  });
  it('резерв и собственный лимит выключенного узла не создают ошибки или отрицательного потока', () => {
    const plan = ingots(['miner-mk1']);
    plan.sources[0] = { ...plan.sources[0], limit: 30, reserve: 5 };
    expect(solved(plan).resources[0]).toMatchObject({ rate: 0, limit: 0 });
  });
  it('скважина работает, только когда включены оба здания', () => {
    expect(solved(water()).products[0].rate).toBeCloseTo(120, 5);
    for (const id of ['resource-well-pressurizer', 'resource-well-extractor']) {
      const plan = water([id]), result = solved(plan);
      expect(result.resources[0]).toMatchObject({ rate: 0, power: 0 });
      expect(buildConstruction(catalog, plan, result).extraction).toEqual([]);
    }
  });
  it('выключенная скважина в мире без исследования по-прежнему сообщает о закрытых скважинах', () => {
    const plan = inWorld(water(['resource-well-extractor']), []);
    plan.world!.unlockedMilestoneIds = [];
    expect(rendered(() => effectivePlan(catalog, plan))).toMatch(/скважин/i);
  });
  it('внешний поток и неуказанное неограниченное сырьё не зависят от выключений', () => {
    const all = extractors(catalog).map(e => e.id);
    const flow = ingots(all); flow.sources[0] = { ...flow.sources[0], kind: 'flow', limit: 45 };
    expect(solved(flow).products[0].rate).toBeCloseTo(45, 5);
    const implicit: Plan = { ...ingots(all), mode: 'target', sources: [] };
    implicit.settings.resourcePolicy = 'unlimited-unlisted';
    expect(solved(implicit).products[0].rate).toBeCloseTo(60, 5);
  });
  it('невыполнимый из-за выключения заказ называет недостающую руду', () => {
    const plan: Plan = { ...ingots(['miner-mk1']), mode: 'target' };
    const result = solve(catalog, plan, highs);
    const report = { equivalent: false, variants: [{ id: 'maximum' as const, label: result.message, plan, result }] };
    attachSupplyDiagnosis(catalog, plan, highs, report);
    expect(result.status).toBe('infeasible');
    expect(result.message).toEqual({ code: 'diagnoseSupply.missingRaw', params: { items: { code: 'diagnoseSupply.itemList', params: { 0: { ref: 'item', id: 'iron-ore' } } } } });
    expect(report).toMatchObject({ supplyGaps: [{ itemId: 'iron-ore', available: 0, extra: 60 }] });
  });
});

describe('пояснение и предложение источника', () => {
  it('называет выключенный добытчик и выключенную скважину', () => {
    expect(sourceCapacity(catalog, ingots(['miner-mk1']), oreNode)).toEqual({ limit: 0, explanation: { code: 'sourceCapacity.minerDisabled' } });
    expect(sourceCapacity(catalog, water(['resource-well-pressurizer']), waterWell)).toEqual({ limit: 0, explanation: { code: 'sourceCapacity.wellDisabled' } });
    expect(sourceCapacity(catalog, ingots(['miner-mk2']), oreNode).limit).toBe(60);
  });
  it('не предлагает месторождение с выключенным добытчиком', () => {
    const gap = { itemId: 'iron-ore', available: 0, extra: 60, minimumExtra: 60, consumers: [] };
    const plan = ingots(['miner-mk1']);
    expect(supplyChange(catalog, plan, gap, 60, 'miner-mk1', 1, 'new')).toBeNull();
    const next = supplyChange(catalog, plan, gap, 60, 'miner-mk2', 1, 'new')!;
    expect(next.sources.at(-1)).toMatchObject({ minerId: 'miner-mk2', count: 1, limit: 60 });
    expect(solved(next).products[0].rate).toBeCloseTo(60, 5);
  });
});

describe('проверка поля', () => {
  const read = (value: unknown) => {
    const plan = JSON.parse(JSON.stringify(ingots()));
    if (value !== undefined) plan.settings.disabledExtractorIds = value;
    return parseCatalogPlan(plan, catalog);
  };
  it('принимает отсутствие, пустой список и известные здания без переписывания плана', () => {
    expect('disabledExtractorIds' in read(undefined).settings).toBe(false);
    expect(read([]).settings.disabledExtractorIds).toEqual([]);
    expect(read(['oil-pump', 'resource-well-extractor']).settings.disabledExtractorIds).toEqual(['oil-pump', 'resource-well-extractor']);
  });
  it('отклоняет null, повтор и неизвестный ID', () => {
    expect(() => read(null)).toThrow('validation.invalidPlan');
    expect(() => read(['oil-pump', 'oil-pump'])).toThrow('validation.invalidPlan');
    expect(() => read(['smelter'])).toThrow('worldPlanValidation.unknownIds');
  });
});
