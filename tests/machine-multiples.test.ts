import { beforeAll, describe, expect, it } from 'vitest';
import gameCatalog from '../packages/game-data/catalog.json';
import { buildConstruction } from '../packages/domain/construction';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan, Result } from '../packages/domain/types';
import { createHighs } from '../packages/solver/highs';
import { applyMachineMultiples, multipleBlock, withMultiple, type MachineMultiples, type MultipleTarget } from '../packages/solver/machineMultiples';
import { solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

/** Каждый конструктор на 100% берёт 4 МВт и даёт 20 пластин или 20 стержней в минуту. */
function fixture(rates: Record<string, number>) {
  const recipe = (id: string) => ({ id, name: id, nameEn: id, category: '', buildingId: 'constructor', seconds: 6, inputs: [{ itemId: 'ore', amount: 3 }], outputs: [{ itemId: id, amount: 2 }], alternate: false });
  const catalog: Catalog = { version: 'test', provenance: { source: 'test', commit: '', importedAt: '', verified: true, notes: [] },
    items: ['ore', 'plate', 'rod'].map(id => ({ id, name: id, nameEn: id, category: '', raw: id === 'ore', fluid: false, sinkable: true })),
    buildings: [{ id: 'constructor', name: 'Конструктор', nameEn: 'Constructor', power: 4, buildCost: [{ itemId: 'plate', amount: 2 }] }, { id: 'awesome-sink', name: 'Утилизатор', nameEn: 'Sink', power: 30 }],
    recipes: [recipe('plate'), recipe('rod')],
    miners: [{ id: 'miner', name: 'Бур', rate: 60, power: 5, resourceIds: ['ore'] }], belts: [{ id: 'belt', name: 'Лента', rate: 120 }], pipes: [{ id: 'pipe', name: 'Труба', rate: 300 }], categories: [] };
  const plan: Plan = { schemaVersion: 1, catalogVersion: 'test', name: 'BLD-2', mode: 'target', policy: 'proportional',
    targets: Object.entries(rates).map(([itemId, rate]) => ({ itemId, rate, weight: 1, scale: 1 })),
    sources: [{ id: 'ore', itemId: 'ore', kind: 'flow', limit: null, count: 1, purity: 1, minerId: '', clock: 100 }],
    settings: { enabledRecipeIds: ['plate', 'rod'], enabledBuildingIds: ['constructor', 'awesome-sink'], beltId: 'belt', pipeId: 'pipe', clock: 100, resourcePolicy: 'listed-only', objective: 'smooth-power', powerLimit: null, outputSlack: 0, allowSink: false, resourceWeights: {} } };
  return { catalog, plan };
}
function solved(catalog: Catalog, plan: Plan): Result {
  const result = solve(catalog, plan, highs);
  expect(result.status, JSON.stringify(result.message)).toBe('approximate');
  return result;
}
function round(catalog: Catalog, plan: Plan, result: Result, target: MultipleTarget, multiple: number | null, current: MachineMultiples = {}) {
  const multiples = withMultiple(plan, buildConstruction(catalog, plan, result), current, target, multiple);
  return { multiples, ...applyMachineMultiples(catalog, plan, result, multiples) };
}
const plates = { groupId: 'recipe:plate' };

describe('число машин, кратное N', () => {
  it('77 по 100% и 308 МВт становятся 80 по 96,25% и 304,23 МВт с прежними потоками', () => {
    const { catalog, plan } = fixture({ plate: 1540 }), before = solved(catalog, plan);
    expect(before.steps[0]).toMatchObject({ installedMachines: 77, clock: 100 });
    expect(before.productionPower).toBeCloseTo(308, 6);
    const original = structuredClone(before);
    const { result: after, multiples } = round(catalog, plan, before, plates, 4);
    expect(multiples).toEqual({ 'recipe:plate': 4 });
    expect(after!.steps[0].installedMachines).toBe(80);
    expect(after!.steps[0].clock).toBeCloseTo(96.25, 9);
    expect(after!.productionPower).toBeCloseTo(304.2334, 4);
    expect(after!.power).toBeCloseTo(304.2334, 4);
    expect(after!.installedPower).toBeCloseTo(304.2334, 4);
    expect(after!.status).toBe('approximate');
    for (const key of ['products', 'resources', 'surplus'] as const) expect(after![key]).toEqual(before[key]);
    expect(after!.steps[0]).toMatchObject({ cycles: before.steps[0].cycles, inputs: before.steps[0].inputs, outputs: before.steps[0].outputs });
    expect(validateResult(catalog, plan, after!).errors).toEqual([]);
    const model = buildConstruction(catalog, plan, after!);
    expect(model.materials.items).toEqual([{ itemId: 'plate', amount: 160 }]);
    expect(model.averagePower).toBeCloseTo(304.2334, 4);
    expect(before).toEqual(original);
  });
  it('округляет от расчётного числа, а не от прежней правки', () => {
    const { catalog, plan } = fixture({ plate: 1640 }), result = solved(catalog, plan);
    const five = round(catalog, plan, result, plates, 5);
    expect(five.result!.steps[0].installedMachines).toBe(85);
    expect(round(catalog, plan, result, plates, 4, five.multiples).result!.steps[0].installedMachines).toBe(84);
  });
  it('3 машины при N = 4 становятся 4', () => {
    const { catalog, plan } = fixture({ plate: 60 });
    expect(round(catalog, plan, solved(catalog, plan), plates, 4).result!.steps[0]).toMatchObject({ installedMachines: 4, clock: 75 });
  });
  it('не хранит правку блока, уже кратного N, и снимает её по null', () => {
    const { catalog, plan } = fixture({ plate: 1600 }), result = solved(catalog, plan);
    const same = round(catalog, plan, result, plates, 4);
    expect(same.multiples).toEqual({});
    expect(same.result).toBe(result);
    expect(round(catalog, plan, result, plates, 4, { 'recipe:plate': 3 }).multiples).toEqual({});
    expect(round(catalog, plan, result, plates, null, { 'recipe:plate': 3 }).multiples).toEqual({});
  });
  it('на нижней границе 1% машины простаивают половину времени, средняя мощность та же, что у двух на 1%', () => {
    const { catalog, plan } = fixture({ plate: 0.4 });
    const { result } = round(catalog, plan, solved(catalog, plan), plates, 4);
    const [group] = buildConstruction(catalog, plan, result!).production;
    expect(group).toMatchObject({ count: 4, clock: 1 });
    expect(group.activeDuty).toBeCloseTo(0.5, 6);
    expect(result!.productionPower).toBeCloseTo(2 * 4 * 0.01 ** Math.log2(2.5), 9);
    expect(result!.installedPower).toBeCloseTo(4 * 4 * 0.01 ** Math.log2(2.5), 9);
  });
});

describe('правка всех блоков здания', () => {
  it('округляет каждый блок отдельно', () => {
    const { catalog, plan } = fixture({ plate: 1540, rod: 100 });
    const { result, multiples } = round(catalog, plan, solved(catalog, plan), { buildingId: 'constructor' }, 4);
    expect(multiples).toEqual({ 'recipe:plate': 4, 'recipe:rod': 4 });
    expect(Object.fromEntries(result!.steps.map(s => [s.recipeId, s.installedMachines]))).toEqual({ plate: 80, rod: 8 });
  });
  it('пропускает существующую линию того же здания', () => {
    const { catalog, plan } = fixture({ plate: 100 });
    plan.expansion = 'add';
    plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops: 0, duty: 1, locked: true }];
    const before = solved(catalog, plan);
    expect(before.steps.map(s => s.installedMachines).sort()).toEqual([1, 4]);
    const { result, multiples } = round(catalog, plan, before, { buildingId: 'constructor' }, 3);
    expect(multiples).toEqual({ 'recipe:plate': 3 });
    expect(result!.steps.find(s => s.configurationId === 'line:old')).toEqual(before.steps.find(s => s.configurationId === 'line:old'));
  });
});

describe('жёсткие лимиты', () => {
  it('лимит зданий 79 не пускает 80 машин, 80 пускает', () => {
    const { catalog, plan } = fixture({ plate: 1540 });
    plan.settings.buildingLimits = { constructor: 79 };
    const { result, errors } = round(catalog, plan, solved(catalog, plan), plates, 4);
    expect(result).toBeNull();
    expect(errors).toEqual([{ code: 'machineMultiples.buildingLimit', params: { building: { ref: 'building', id: 'constructor' }, limit: 79, needed: 80 } }]);
    plan.settings.buildingLimits = { constructor: 80 };
    expect(round(catalog, plan, solved(catalog, plan), plates, 4).result!.steps[0].installedMachines).toBe(80);
  });
  it('лимит здания считает сумму всех блоков', () => {
    const { catalog, plan } = fixture({ plate: 1540, rod: 100 });
    plan.settings.buildingLimits = { constructor: 85 };
    const result = solved(catalog, plan);
    expect(round(catalog, plan, result, plates, 4).result).not.toBeNull();
    expect(round(catalog, plan, result, { buildingId: 'constructor' }, 4).errors[0].params).toMatchObject({ limit: 85, needed: 88 });
  });
  it('пиковый лимит нарушается ростом числа машин на 1%', () => {
    const { catalog, plan } = fixture({ plate: 0.2 });
    plan.settings.peakPowerLimit = 0.5;
    const result = solved(catalog, plan);
    expect(round(catalog, plan, result, plates, 4).result).not.toBeNull();
    expect(round(catalog, plan, result, plates, 100).errors.map(e => e.code)).toEqual(['validate.peakPowerLimitExceeded']);
  });
  it('новой машине с усилителем нужен свой Somersloop', () => {
    const { catalog, plan } = fixture({ plate: 40 });
    plan.somersloopBudget = 1;
    const boosted = { groupId: 'boost:plate:1' };
    const before = solved(catalog, plan);
    expect(before).toMatchObject({ somersloops: 1, steps: [{ installedMachines: 1 }] });
    expect(round(catalog, plan, before, boosted, 2).errors).toEqual([{ code: 'machineMultiples.somersloops', params: { limit: 1, needed: 2 } }]);
    plan.somersloopBudget = 2;
    const after = round(catalog, plan, solved(catalog, plan), boosted, 2).result!;
    expect(after.somersloops).toBe(2);
    expect(after.steps[0]).toMatchObject({ installedMachines: 2, clock: 50 });
  });
  it('запас машин варианта правку не ограничивает, доказанный минимум к ней не приписан', () => {
    const { catalog, plan } = fixture({ plate: 1540 });
    plan.settings.smoothPowerExtraMachines = 0;
    const before = solved(catalog, plan);
    expect(before.machineBudget).toEqual({ minimum: 77, limit: 77, used: 77 });
    const { result } = round(catalog, plan, before, plates, 4);
    expect(result!.steps[0].installedMachines).toBe(80);
    expect(result!.machineBudget).toBeUndefined();
  });
  it('неизвестный блок в сохранённой правке — ошибка, а не молчаливый пропуск', () => {
    const { catalog, plan } = fixture({ plate: 60 });
    expect(applyMachineMultiples(catalog, plan, solved(catalog, plan), { 'recipe:gone': 4 }).errors.map(e => e.code)).toEqual(['machineMultiples.blockUnavailable']);
  });
});

describe('где правка недоступна', () => {
  it('самообеспечение: генератор недоступен, правка плавильни сохраняет баланс генерации', () => {
    const catalog = gameCatalog as unknown as Catalog, plan = createDefaultPlan(catalog);
    plan.mode = 'target'; plan.settings.selfSupply = 'coal';
    plan.targets = [{ itemId: 'iron-ingot', rate: 90, weight: 1, scale: 1 }];
    plan.settings.enabledRecipeIds = ['iron-ingot', 'generate-coal'];
    plan.sources = ['iron-ore', 'coal', 'water'].map(itemId => ({ id: itemId, itemId, kind: 'flow' as const, limit: 200, count: 1, purity: 1 as const, minerId: '', clock: 100, importPower: 1 }));
    const before = solved(catalog, plan), model = buildConstruction(catalog, plan, before);
    expect(multipleBlock(plan, model.production.find(g => g.recipeId === 'generate-coal')!)).toBe('generator');
    const { result } = round(catalog, plan, before, { groupId: 'recipe:iron-ingot' }, 4);
    expect(result!.steps.find(s => s.recipeId === 'iron-ingot')!.installedMachines).toBe(4);
    expect(result!.generation!.power).toBe(before.generation!.power);
    expect(result!.generation!.localPower).toBeLessThan(before.generation!.localPower);
    expect(validateResult(catalog, plan, result!).errors).toEqual([]);
  });
  it('называет причину для добычи, утилизатора, существующей линии, заданной частоты и учёта конвейеров', () => {
    const { catalog, plan } = fixture({ plate: 60 });
    const [group] = buildConstruction(catalog, plan, solved(catalog, plan)).production;
    expect(multipleBlock(plan, group)).toBeNull();
    expect(multipleBlock(plan, { ...group, kind: 'extraction' })).toBe('extraction');
    expect(multipleBlock(plan, { ...group, kind: 'sink' })).toBe('sink');
    expect(multipleBlock(plan, { ...group, existing: 2 })).toBe('existing');
    expect(multipleBlock({ ...plan, settings: { ...plan.settings, objective: 'power' } }, group)).toBe('fixedClock');
    expect(multipleBlock({ ...plan, settings: { ...plan.settings, beltRouting: { enabled: true, maxDepth: 4 } } }, group)).toBe('belts');
    expect(multipleBlock({ ...plan, settings: { ...plan.settings, beltRouting: { enabled: false, maxDepth: 4 } } }, group)).toBeNull();
  });
});
