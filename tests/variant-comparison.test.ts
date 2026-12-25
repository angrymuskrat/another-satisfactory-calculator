import { describe, expect, it } from 'vitest';
import { compareVariants, type ComparisonRow } from '../apps/web/src/variantComparison';
import { displayMetric } from '../apps/web/src/displayNumber';
import { buildConstruction } from '../packages/domain/construction';
import { createDefaultPlan } from '../packages/domain/defaults';
import { plainText } from '../packages/domain/messages';
import type { Catalog, ProductionVariant, Result } from '../packages/domain/types';

function fixture() {
  const catalog: Catalog = {
    version: 'test', provenance: { source: 'fixture', commit: 'test', importedAt: '', verified: false, notes: [] },
    items: ['ore', 'plate', 'water'].map(id => ({ id, name: id, nameEn: id, raw: id !== 'plate', fluid: id === 'water', sinkable: id === 'plate', category: 'test' })),
    buildings: [{ id: 'constructor', name: 'Конструктор', nameEn: 'Constructor', power: 4 }, { id: 'awesome-sink', name: 'Утилизатор', nameEn: 'Sink', power: 30 }],
    recipes: [
      { id: 'plate', name: 'Пластина', nameEn: 'Plate', buildingId: 'constructor', seconds: 6, inputs: [{ itemId: 'ore', amount: 3 }], outputs: [{ itemId: 'plate', amount: 2 }], alternate: false, category: 'test' },
      { id: 'alt-plate', name: 'Пластина 2', nameEn: 'Plate 2', buildingId: 'constructor', seconds: 6, inputs: [{ itemId: 'ore', amount: 3 }], outputs: [{ itemId: 'plate', amount: 2 }], alternate: true, category: 'test' },
    ],
    miners: [{ id: 'miner', name: 'Бур', rate: 60, power: 5, resourceIds: ['ore', 'water'] }],
    belts: [{ id: 'belt', name: 'Лента', rate: 60 }], pipes: [{ id: 'pipe', name: 'Труба', rate: 300 }], categories: [],
  };
  const plan = createDefaultPlan(catalog); plan.settings.objective = 'power';
  plan.settings.enabledRecipeIds = ['plate', 'alt-plate'];
  plan.sources = [
    { id: 'node', itemId: 'ore', kind: 'node', count: 10, purity: 1, clock: 200, minerId: 'miner', limit: 240 },
    { id: 'node2', itemId: 'ore', kind: 'node', count: 10, purity: 1, clock: 100, minerId: 'miner', limit: 60 },
    { id: 'tap', itemId: 'water', kind: 'flow', count: 1, purity: 1, clock: 100, minerId: 'miner', limit: null },
  ];
  return { catalog, plan };
}
type Spec = { recipe?: string; cycles?: number; machines?: number; plates?: number; ore?: [number, number]; water?: number; power?: number; peak?: number; surplus?: number };
function variant(base: ReturnType<typeof fixture>, id: string, spec: Spec = {}, extra: Partial<ProductionVariant> = {}): ProductionVariant {
  const recipe = spec.recipe ?? 'plate', [first, second] = spec.ore ?? [120, 60];
  const result: Result = { status: 'optimal', message: plainText(''), products: [{ itemId: 'plate', rate: spec.plates ?? 30 }],
    steps: [{ recipeId: recipe, cycles: spec.cycles ?? 15, machines: 99, installedMachines: spec.machines ?? 99, power: 99, powerMax: 99, inputs: [], outputs: [] }],
    resources: [{ sourceId: 'node', itemId: 'ore', rate: first, limit: 240, power: 1 }, { sourceId: 'node2', itemId: 'ore', rate: second, limit: 60, power: 1 },
      { sourceId: 'tap', itemId: 'water', rate: spec.water ?? 10, limit: null, power: 1 }],
    surplus: spec.surplus ? [{ itemId: 'plate', rate: spec.surplus }] : [],
    power: spec.power ?? 50, productionPower: 1, extractionPower: 1, sinkPower: 0, installedPower: spec.peak ?? 70, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  return { id, label: plainText(id), plan: structuredClone(base.plan), result, ...extra };
}
const row = (rows: ComparisonRow[], key: string) => rows.find(r => r.key === key)!;
const values = (r: ComparisonRow) => r.cells.map(c => c.value);

describe('сравнение вариантов производства', () => {
  it('считает здания как итог модели постройки, включая добытчиков и утилизаторы, и раскладывает по типам', () => {
    const f = fixture();
    const a = variant(f, 'a', { surplus: 30 }), b = variant(f, 'b', { cycles: 30 });
    const comparison = compareVariants(f.catalog, [a, b], 'a');
    const buildings = row(comparison.rows, 'buildings');
    const expected = [a, b].map(v => buildConstruction(f.catalog, v.plan, v.result).materials.totalMachines);
    expect(values(buildings)).toEqual(expected);
    const kinds = buildings.children!.map(c => c.buildingId);
    expect(kinds).toEqual(expect.arrayContaining(['miner', 'constructor', 'awesome-sink']));
    buildings.children!.forEach(child => expect(child.group).toBe('key'));
    expected.forEach((total, index) => expect(buildings.children!.reduce((sum, c) => sum + (c.cells[index].value ?? 0), 0)).toBe(total));
  });

  it('отмечает минимум, оба при равенстве, и одинаковую строку без «лучшего»', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { power: 50 }), variant(f, 'b', { power: 40 }), variant(f, 'c', { power: 40 })], 'a').rows;
    expect(row(rows, 'power').cells.map(c => c.best)).toEqual([false, true, true]);
    expect(row(rows, 'power').equal).toBe(false);
    const peak = row(rows, 'peak');
    expect(peak.equal).toBe(true);
    expect(peak.cells.some(c => c.best)).toBe(false);
  });

  it('у выпуска лучшее — максимум', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { plates: 30 }), variant(f, 'b', { plates: 36 })], 'a').rows;
    expect(row(rows, 'output:plate').cells.map(c => c.best)).toEqual([false, true]);
    expect(row(rows, 'output:plate').group).toBe('outputs');
  });

  it('разница в пределах допуска равенства не показывается', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { power: 50 }), variant(f, 'b', { power: 50 + 1e-12 })], 'a').rows;
    expect(row(rows, 'power').cells.map(c => c.delta)).toEqual([null, null]);
  });
  it('значения, показанные одинаково, равны: нет «лучшего» и нет разницы', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { plates: 0.0002, power: 1.004 }), variant(f, 'b', { plates: 0.0004, power: 1.001 })], 'a').rows;
    for (const key of ['output:plate', 'power']) {
      expect(row(rows, key).equal, key).toBe(true);
      expect(row(rows, key).cells.map(c => [c.best, c.delta]), key).toEqual([[false, null], [false, null]]);
    }
  });

  it('разница — между показанными значениями, а не меньше последнего знака', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { plates: 1.0004, power: 1.004 }), variant(f, 'b', { plates: 1.0006, power: 1.006 })], 'a').rows;
    expect(row(rows, 'output:plate').cells[1].delta).toBeCloseTo(0.001, 12);
    expect(row(rows, 'output:plate').cells.map(c => c.best)).toEqual([false, true]);
    expect(row(rows, 'power').cells[1].delta).toBeCloseTo(0.01, 12);
  });

  it('мощность: разница берётся между теми же числами, что стоят в ячейках', () => {
    const f = fixture();
    const shown = (power: number) => displayMetric(power);
    const rows = compareVariants(f.catalog, [variant(f, 'a', { power: 1 }), variant(f, 'b', { power: 1.005 })], 'a').rows;
    expect([shown(1), shown(1.005)]).toEqual(['1', '1,01']);
    expect(row(rows, 'power').cells[1].delta).toBeCloseTo(0.01, 12);
  });

  it('мощность меньше 0,01 МВт: разные значения в экспоненте дают их точную разницу', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { power: 0.003 }), variant(f, 'b', { power: 0.007 })], 'a').rows;
    expect(row(rows, 'power').equal).toBe(false);
    expect(row(rows, 'power').cells[1].delta).toBeCloseTo(0.004, 12);
  });

  it('разница считается к выбранному варианту, у него самого — null', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a', { power: 50 }), variant(f, 'b', { power: 40 }), variant(f, 'c', { power: 65 })], 'b').rows;
    expect(row(rows, 'power').cells.map(c => c.delta)).toEqual([10, null, 25]);
  });

  it('суммирует источники одного предмета и считает долю суммарного лимита; без лимита доля null', () => {
    const f = fixture();
    const comparison = compareVariants(f.catalog, [variant(f, 'a')], 'a');
    const ore = row(comparison.rows, 'raw:ore');
    expect(values(ore)).toEqual([180]);
    expect(ore.limitShare![0]).toBeCloseTo(0.6, 10);
    expect(row(comparison.rows, 'raw:water').limitShare).toEqual([null]);
  });

  it('не складывает воду и руду: две строки, суммарной нет', () => {
    const f = fixture();
    const keys = compareVariants(f.catalog, [variant(f, 'a')], 'a').rows.filter(r => r.key.startsWith('raw:')).map(r => r.key);
    expect(keys).toEqual(['raw:ore', 'raw:water']);
  });

  it('вариант с ошибкой или с бросившей постройкой даёт null, остальные считаются', () => {
    const f = fixture();
    const bad = variant(f, 'bad'); bad.result.status = 'error';
    const throwing = variant(f, 'throwing', { recipe: 'missing-recipe' });
    expect(() => buildConstruction(f.catalog, throwing.plan, throwing.result)).toThrow();
    const comparison = compareVariants(f.catalog, [variant(f, 'a'), bad, throwing], 'a');
    for (const r of comparison.rows) for (const column of [1, 2]) expect(r.cells[column].value, `${r.key}:${column}`).toBeNull();
    for (const r of comparison.rows.filter(r => ['buildings', 'recipes', 'power', 'peak', 'weighted', 'raw:ore'].includes(r.key))) expect(r.cells[0].value, r.key).not.toBeNull();
    expect(row(comparison.rows, 'buildings').cells[0].value).not.toBeNull();
    expect(row(comparison.rows, 'power').cells[0].value).toBe(50);
  });

  it('показывает добавленные и убранные рецепты относительно выбранного', () => {
    const f = fixture();
    const comparison = compareVariants(f.catalog, [variant(f, 'a'), variant(f, 'b', { recipe: 'alt-plate' })], 'a');
    const recipes = row(comparison.rows, 'recipes');
    expect(recipes.added).toEqual([[], ['alt-plate']]);
    expect(recipes.removed).toEqual([[], ['plate']]);
    expect(values(recipes)).toEqual([1, 1]);
  });

  it('«Переставить» появляется только с построенным и считает недостающее по типу и рецепту', () => {
    const f = fixture();
    const variants = [variant(f, 'a', { machines: 10 }), variant(f, 'b', { machines: 6 })];
    const own = (v: ProductionVariant) => buildConstruction(f.catalog, v.plan, v.result).production.find(g => g.recipeId === 'plate')!.count;
    expect(own(variants[0])).toBeGreaterThan(own(variants[1]));
    expect(compareVariants(f.catalog, variants, 'a').rows.some(r => r.group === 'rebuild')).toBe(false);
    const built = [{ buildingId: 'constructor', recipeId: 'plate', count: own(variants[0]) }];
    const rebuild = row(compareVariants(f.catalog, variants, 'a', built).rows, 'rebuild');
    expect(values(rebuild)).toEqual([0, own(variants[0]) - own(variants[1])]);
  });

  it('машины, построенные сверх расчётного числа, на месте у выбранного варианта и лишние у остальных', () => {
    const f = fixture();
    const variants = [variant(f, 'a', { machines: 6 }), variant(f, 'b', { machines: 10 })];
    const rebuild = row(compareVariants(f.catalog, variants, 'b', [{ buildingId: 'constructor', recipeId: 'plate', count: 12 }]).rows, 'rebuild');
    expect(values(rebuild)).toEqual([6, 0]);
  });

  it('логистика есть, только если у всех вариантов есть расстановка лент', () => {
    const f = fixture();
    const network = { itemId: 'ore', nodes: [{ id: 's', kind: 'supply' as const }, { id: 'p', kind: 'split' as const }, { id: 'm', kind: 'merge' as const }, { id: 'd', kind: 'demand' as const }],
      edges: [{ from: 's', to: 'p', rate: 1 }, { from: 'p', to: 'm', rate: 1 }, { from: 'm', to: 'd', rate: 1 }] };
    const routed = (id: string) => { const v = variant(f, id); v.result.beltRouting = { depth: 1, networks: [network], externalLanes: {}, deliveryLanes: {}, sinkCounts: {}, searchedConfigurations: 1 }; return v; };
    const all = compareVariants(f.catalog, [routed('a'), routed('b')], 'a').rows;
    expect([row(all, 'belts'), row(all, 'splitters'), row(all, 'mergers')].map(r => values(r))).toEqual([[3, 3], [1, 1], [1, 1]]);
    expect(compareVariants(f.catalog, [routed('a'), variant(f, 'b')], 'a').rows.some(r => r.group === 'logistics')).toBe(false);
  });

  it('стоимость постройки — строка на материал; неполный справочник помечает ячейку', () => {
    const f = fixture();
    const rows = compareVariants(f.catalog, [variant(f, 'a')], 'a').rows.filter(r => r.group === 'cost');
    const model = buildConstruction(f.catalog, variant(f, 'a').plan, variant(f, 'a').result);
    expect(rows.map(r => r.itemId)).toEqual(model.materials.items.map(i => i.itemId));
    if (!model.materials.complete) expect(rows.every(r => r.cells[0].partial)).toBe(true);
  });
});
