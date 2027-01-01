import { describe, expect, it } from 'vitest';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog, Plan, Source } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { effectivePlan } from '../packages/domain/availability';
import { parsePlan } from '../packages/domain/validation';
import { applyWorldUpdate, createFactory, createWorld, emptyWorkspace, mergeWorkspace, parseWorkspace, previewWorldUpdate, snapshotWorld, type Factory, type Workspace, type World } from '../packages/domain/worlds';
import { factoryLag, newFactoryPlan, prepareDefaultWorld, prepareFactoryMove, prepareFactoryUpdate, sharedQuotaExcess } from '../packages/domain/factoryWorld';
import { parseCatalogPlan, parseCatalogWorkspace } from '../apps/web/src/planStorage';
import { rendered } from './renderError';

const catalog = catalogJson as Catalog;
const base = createDefaultPlan(catalog);
const [altA, altB, altC] = catalog.recipes.filter(r => r.alternate).map(r => r.id);
const [plainA, plainB] = base.settings.enabledRecipeIds;
const node = { id: 'shared-iron', name: 'Северное железо', itemId: 'iron-ore', limit: 120 };
const quota = (limit: number, nodeId = node.id): Source => ({ id: 'quota', name: 'Квота железа', itemId: node.itemId, kind: 'flow', limit, count: 1, purity: 1, minerId: '', clock: 100, sharedNodeId: nodeId, importPower: null });
const world = (patch: Partial<World> = {}): World => ({ ...createWorld(catalog, 'Мир', 'world-1', base), ...patch });
const factory = (plan: Partial<Plan> = {}, of: World = world(), id = 'factory-1'): Factory => createFactory({ ...base, ...plan }, id, of);
const withSettings = (settings: Partial<Plan['settings']>): Partial<Plan> => ({ settings: { ...base.settings, ...settings } });
const next = (current: World, patch: Partial<World>): World => ({ ...current, ...patch, revision: current.revision + 1 });
const sorted = (ids: string[]) => [...ids].sort();

describe('новая фабрика в мире', () => {
  it('включает ровно открытое в мире и берёт его ленту и трубу', () => {
    const open = world({ unlockedRecipeIds: [plainA, altA], unlockedBuildingIds: ['constructor', 'smelter', 'miner-mk1'], beltId: 'belt2', pipeId: 'pipe2' });
    const plan = newFactoryPlan(catalog, open, 'Сталь');
    expect(plan.name).toBe('Сталь');
    expect(plan.settings.enabledRecipeIds).toEqual([plainA, altA]);
    expect(plan.settings.enabledBuildingIds).toEqual(['constructor', 'smelter']);
    expect([plan.settings.beltId, plan.settings.pipeId]).toEqual(['belt2', 'pipe2']);
    expect(plan.world).toEqual(snapshotWorld(open));
    expect(parseCatalogPlan(plan, catalog)).toEqual(plan);
  });
  it('мир без открытых рецептов даёт фабрику с пустым набором', () => {
    const plan = newFactoryPlan(catalog, world({ unlockedRecipeIds: [], unlockedBuildingIds: [] }), 'Пустая');
    expect(plan.settings.enabledRecipeIds).toEqual([]);
    expect(parseCatalogPlan(plan, catalog).settings.enabledBuildingIds).toEqual([]);
  });
});

describe('правка мира и отставание фабрики', () => {
  const workspace = (): Workspace => { const w = world(); return { ...emptyWorkspace(catalog.version), worlds: [w], factories: [factory({}, w), factory({ name: 'Вторая' }, w, 'factory-2')] }; };
  it('правка мира не меняет ни одной фабрики, и пространство остаётся допустимым', () => {
    const before = workspace();
    const after = applyWorldUpdate(before, previewWorldUpdate(before, { ...before.worlds[0], unlockedRecipeIds: [...before.worlds[0].unlockedRecipeIds, altA, altB] }));
    expect(after.worlds[0].revision).toBe(2);
    expect(after.factories).toEqual(before.factories);
    expect(parseCatalogWorkspace(after, catalog)).toEqual(after);
    expect(factoryLag(catalog, after.factories[0], after.worlds[0]).added.recipes).toEqual([altA, altB]);
  });
  it('переименование мира не делает фабрику отставшей', () => {
    const before = workspace();
    const after = applyWorldUpdate(before, previewWorldUpdate(before, { ...before.worlds[0], name: 'Другое имя' }));
    expect(after.worlds[0].revision).toBe(2);
    expect(factoryLag(catalog, after.factories[0], after.worlds[0])).toMatchObject({ behind: false, empty: true });
  });
  it('новыми считаются только открытия мира, а не открытый рецепт, выключенный в фабрике', () => {
    const mine = factory(withSettings({ enabledRecipeIds: base.settings.enabledRecipeIds.filter(id => id !== plainA) }));
    expect(factoryLag(catalog, mine, world()).behind).toBe(false);
    const lag = factoryLag(catalog, mine, next(world(), { unlockedRecipeIds: [...world().unlockedRecipeIds, altA, altB], unlockedMilestoneIds: ['p2:resource-wells'] }));
    expect(lag.added).toEqual({ recipes: [altA, altB], buildings: [], milestones: ['p2:resource-wells'] });
    expect(lag.removed).toEqual({ recipes: [], buildings: [], milestones: [] });
    expect(lag).toMatchObject({ behind: true, empty: false });
  });
  it('закрытое в мире, чем фабрика не пользуется, не перечисляется, но снимок считается отставшим', () => {
    const mine = factory(withSettings({ enabledRecipeIds: [plainA] }));
    const lag = factoryLag(catalog, mine, next(world(), { unlockedRecipeIds: world().unlockedRecipeIds.filter(id => id !== plainB) }));
    expect(lag.removed.recipes).toEqual([]);
    expect(lag).toMatchObject({ behind: true, empty: true });
  });
});

describe('обновление фабрики по миру', () => {
  it('включает новое, оставляет выключенное выключенным, выключает и перечисляет закрытое', () => {
    const mine = factory(withSettings({ enabledRecipeIds: base.settings.enabledRecipeIds.filter(id => id !== plainA), enabledBuildingIds: ['constructor', 'smelter'] }));
    const fresh = next(world(), {
      unlockedRecipeIds: [...world().unlockedRecipeIds.filter(id => id !== plainA && id !== plainB), altA, altB],
      unlockedBuildingIds: world().unlockedBuildingIds.filter(id => id !== 'smelter' && id !== 'assembler'),
    });
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, mine, fresh);
    expect(diff.added.recipes).toEqual([altA, altB]);
    expect(diff.removed).toEqual({ recipes: [plainB], buildings: ['smelter'], milestones: [] });
    expect(updated.plan.settings.enabledRecipeIds).toEqual(expect.arrayContaining([altA, altB]));
    expect(updated.plan.settings.enabledRecipeIds).not.toEqual(expect.arrayContaining([plainA]));
    expect(updated.plan.settings.enabledRecipeIds).not.toEqual(expect.arrayContaining([plainB]));
    expect(updated.plan.settings.enabledBuildingIds).toEqual(['constructor']);
    expect(updated.plan.world).toEqual(snapshotWorld(fresh));
    expect(updated.recalculate).toBe(true);
    expect(updated).toMatchObject({ id: mine.id, name: mine.name, worldId: mine.worldId });
    expect(factoryLag(catalog, updated, fresh).behind).toBe(false);
    expect(mine.plan.world?.revision).toBe(1);
  });
  it('новое здание включается, новый добытчик только открывается', () => {
    const start = world({ unlockedBuildingIds: ['constructor'] });
    const mine = factory(withSettings({ enabledBuildingIds: ['constructor'] }), start);
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, mine, next(start, { unlockedBuildingIds: ['constructor', 'assembler', 'miner-mk3'] }));
    expect(diff.added.buildings).toEqual(['assembler', 'miner-mk3']);
    expect(updated.plan.settings.enabledBuildingIds).toEqual(['constructor', 'assembler']);
  });
  it('лента поднимается, только если стоял предел прежнего снимка; сознательно выбранная младшая остаётся', () => {
    const fresh = next(world(), { beltId: 'belt5', pipeId: 'pipe2' });
    const atLimit = prepareFactoryUpdate(catalog, factory(), fresh);
    expect([atLimit.factory.plan.settings.beltId, atLimit.factory.plan.settings.pipeId]).toEqual(['belt5', 'pipe2']);
    expect([atLimit.diff.belt, atLimit.diff.pipe]).toEqual([['belt3', 'belt5'], ['pipe1', 'pipe2']]);
    expect(atLimit.factory.recalculate).toBe(true);
    const chosen = prepareFactoryUpdate(catalog, factory(withSettings({ beltId: 'belt2' })), fresh);
    expect(chosen.factory.plan.settings.beltId).toBe('belt2');
    expect(chosen.diff.belt).toBeUndefined();
    const above = prepareFactoryUpdate(catalog, factory(withSettings({ beltId: 'belt4' })), fresh);
    expect(above.factory.plan.settings.beltId).toBe('belt4');
    expect(above.diff.belt).toEqual(['belt3', 'belt4']);
  });
  it('настройка выше предела остаётся своим выбором при любом числе обновлений', () => {
    const low = world({ beltId: 'belt2' }), middle = next(low, { beltId: 'belt3' }), high = next(middle, { beltId: 'belt5' });
    const first = prepareFactoryUpdate(catalog, factory(withSettings({ beltId: 'belt4' }), low), middle);
    expect([first.factory.plan.settings.beltId, first.diff.belt]).toEqual(['belt4', ['belt2', 'belt3']]);
    const second = prepareFactoryUpdate(catalog, first.factory, high);
    expect([second.factory.plan.settings.beltId, second.diff.belt]).toEqual(['belt4', ['belt3', 'belt4']]);
    expect(effectivePlan(catalog, second.factory.plan).settings.beltId).toBe('belt4');
  });
  it('лента выше нового предела мира опускается и названа в разнице', () => {
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, factory(), next(world(), { beltId: 'belt1' }));
    expect(updated.plan.settings.beltId).toBe('belt1');
    expect(diff.belt).toEqual(['belt3', 'belt1']);
  });
  it('мир закрыл разгон при частоте 150 %: это названо, частота молча не меняется', () => {
    const fast = world({ overclockUnlocked: true });
    const mine = factory(withSettings({ clock: 150 }), fast);
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, mine, next(fast, { overclockUnlocked: false }));
    expect(diff.overclock).toBe(false);
    expect(updated.plan.settings.clock).toBe(150);
    expect(rendered(() => effectivePlan(catalog, updated.plan))).toMatch(/разгон/i);
    expect(prepareFactoryUpdate(catalog, factory({}, fast), next(fast, { overclockUnlocked: false })).diff.overclock).toBeUndefined();
    expect(prepareFactoryUpdate(catalog, factory(), next(world(), { overclockUnlocked: true })).diff.overclock).toBe(true);
  });
  it('мир закрыл скважины и усилители, которыми фабрика пользуется: они названы', () => {
    const rich = world({ unlockedMilestoneIds: ['p2:resource-wells', 'p2:production-amplifier'] });
    const mine = factory({ somersloopBudget: 2, sources: [{ id: 'well', kind: 'well', itemId: 'water', count: 1, purity: 1, clock: 100, minerId: '', limit: null, well: { satellites: [{ purity: 1, count: 1 }] } }] }, rich);
    expect(prepareFactoryUpdate(catalog, mine, next(rich, { unlockedMilestoneIds: [] })).diff.removed.milestones).toEqual(['p2:resource-wells', 'p2:production-amplifier']);
    expect(prepareFactoryUpdate(catalog, factory({}, rich), next(rich, { unlockedMilestoneIds: [] })).diff.removed.milestones).toEqual([]);
  });
  it('удалённый узел: источник становится обычным потоком с тем же лимитом, узел назван', () => {
    const shared = world({ resourceNodes: [node, { ...node, id: 'unused', name: 'Лишний' }] });
    const mine = factory({ sources: [quota(60)] }, shared);
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, mine, next(shared, { resourceNodes: [] }));
    expect(diff.detachedNodes).toEqual([node]);
    expect(updated.plan.sources).toEqual([{ ...quota(60), sharedNodeId: undefined }].map(({ sharedNodeId: _gone, ...source }) => source));
    expect(updated.recalculate).toBe(true);
    expect(parsePlan(updated.plan)).toEqual(updated.plan);
  });
  it('узел сменил ресурс: источник отвязывается, а не ломает план', () => {
    const shared = world({ resourceNodes: [node] });
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, factory({ sources: [quota(60)] }, shared), next(shared, { resourceNodes: [{ ...node, itemId: 'copper-ore' }] }));
    expect(diff.detachedNodes).toEqual([node]);
    expect(updated.plan.sources[0]).not.toHaveProperty('sharedNodeId');
    expect(parsePlan(updated.plan)).toEqual(updated.plan);
  });
  it('изменилось только то, чем фабрика не пользуется: план прежний, пересчёт не нужен', () => {
    const mine = factory(withSettings({ enabledRecipeIds: [plainA] }));
    const fresh = next(world(), { unlockedRecipeIds: world().unlockedRecipeIds.filter(id => id !== plainB) });
    const { factory: updated } = prepareFactoryUpdate(catalog, mine, fresh);
    expect(updated.plan.settings).toEqual(mine.plan.settings);
    expect(updated).not.toHaveProperty('recalculate');
    expect(updated.plan.world).toEqual(snapshotWorld(fresh));
  });
  it('лимит оставшегося узла стал меньше квоты фабрики: это названо и требует пересчёта', () => {
    const shared = world({ resourceNodes: [node] });
    const lowered = next(shared, { resourceNodes: [{ ...node, limit: 50 }] });
    const over = prepareFactoryUpdate(catalog, factory({ sources: [quota(100)] }, shared), lowered);
    expect(over.diff.overQuotaNodes).toEqual([{ node: { ...node, limit: 50 }, quota: 100 }]);
    expect(over.diff.empty).toBe(false);
    expect(over.factory.recalculate).toBe(true);
    expect(over.factory.plan.sources[0]).toMatchObject({ sharedNodeId: node.id, limit: 100 });
    const twice = prepareFactoryUpdate(catalog, factory({ sources: [quota(30), { ...quota(30), id: 'quota-2' }] }, shared), lowered);
    expect(twice.diff.overQuotaNodes).toEqual([{ node: { ...node, limit: 50 }, quota: 60 }]);
    const within = prepareFactoryUpdate(catalog, factory({ sources: [quota(40)] }, shared), lowered);
    expect(within.diff.overQuotaNodes).toEqual([]);
    expect(within.diff.empty).toBe(true);
    expect(within.factory).not.toHaveProperty('recalculate');
  });
  it('добытчик, уже выключенный в фабрике, при закрытии в мире не перечисляется', () => {
    const mine = factory(withSettings({ disabledExtractorIds: ['miner-mk2'] }));
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, mine, next(world(), { unlockedBuildingIds: world().unlockedBuildingIds.filter(id => id !== 'miner-mk2') }));
    expect(diff.removed.buildings).toEqual([]);
    expect(diff.empty).toBe(true);
    expect(updated).not.toHaveProperty('recalculate');
  });
  it('лента выше прежнего предела при неизменной ленте мира остаётся в настройках как была', () => {
    const mine = factory(withSettings({ beltId: 'belt5' }));
    const same = prepareFactoryUpdate(catalog, mine, next(world(), { unlockedRecipeIds: [...world().unlockedRecipeIds, altA] }));
    expect(same.factory.plan.settings.beltId).toBe('belt5');
    expect(same.diff.belt).toBeUndefined();
    const raised = prepareFactoryUpdate(catalog, mine, next(world(), { beltId: 'belt4' }));
    expect(raised.factory.plan.settings.beltId).toBe('belt5');
    expect(effectivePlan(catalog, raised.factory.plan).settings.beltId).toBe('belt4');
    expect(raised.diff.belt).toEqual(['belt3', 'belt4']);
  });
  it('отказывает для чужого мира', () => {
    expect(rendered(() => prepareFactoryUpdate(catalog, factory(), { ...world(), id: 'other' }))).toMatch(/мир/i);
  });
});

describe('перенос фабрики в другой мир', () => {
  it('закрытое в целевом мире выключено и названо, открытое там сверх прежнего не включается', () => {
    const target: World = { ...createWorld(catalog, 'Кооператив', 'world-2'), unlockedRecipeIds: [plainA, altC], unlockedBuildingIds: ['constructor'], beltId: 'belt2', pipeId: 'pipe1' };
    const mine = factory(withSettings({ enabledRecipeIds: [plainA, plainB], enabledBuildingIds: ['constructor', 'smelter'] }));
    const { factory: moved, diff } = prepareFactoryMove(catalog, mine, target);
    expect(moved.worldId).toBe('world-2');
    expect(moved.plan.world).toEqual(snapshotWorld(target));
    expect(moved.plan.settings.enabledRecipeIds).toEqual([plainA]);
    expect(moved.plan.settings.enabledBuildingIds).toEqual(['constructor']);
    expect(moved.plan.settings.beltId).toBe('belt2');
    expect(diff.removed).toEqual({ recipes: [plainB], buildings: ['smelter', 'miner-mk2'], milestones: [] });
    expect(diff.added).toEqual({ recipes: [], buildings: [], milestones: [] });
    expect(diff.belt).toEqual(['belt3', 'belt2']);
    expect(moved.recalculate).toBe(true);
    expect(parseCatalogWorkspace({ ...emptyWorkspace(catalog.version), worlds: [target], factories: [moved] }, catalog).factories[0]).toEqual(moved);
  });
  it('общий узел отвязывается, даже если в целевом мире есть узел с тем же ID', () => {
    const from = world({ resourceNodes: [node] }), target = { ...world({ resourceNodes: [node] }), id: 'world-2' };
    const { factory: moved, diff } = prepareFactoryMove(catalog, factory({ sources: [quota(60)] }, from), target);
    expect(diff.detachedNodes).toEqual([node]);
    expect(moved.plan.sources[0]).not.toHaveProperty('sharedNodeId');
    expect(moved.plan.sources[0].limit).toBe(60);
  });
  it('без выключений пересчёт не помечается, лента не поднимается', () => {
    const target = { ...world({ beltId: 'belt6' }), id: 'world-2' };
    const { factory: moved, diff } = prepareFactoryMove(catalog, factory(), target);
    expect(moved).not.toHaveProperty('recalculate');
    expect(moved.plan.settings).toEqual(factory().plan.settings);
    expect(diff.empty).toBe(true);
  });
  it('включённое в настройках, но закрытое прежним снимком, после переноса не начинает работать', () => {
    const narrow = world({ unlockedRecipeIds: [plainA], unlockedBuildingIds: ['constructor'] });
    const wide: World = { ...world({ unlockedRecipeIds: [plainA, plainB, altA], unlockedBuildingIds: ['constructor', 'smelter', 'miner-mk2'] }), id: 'world-2' };
    const mine = factory({}, narrow);
    const effective = (plan: Plan) => { const { settings, sources } = effectivePlan(catalog, plan); return [settings.enabledRecipeIds, settings.enabledBuildingIds, sources.map(source => source.limit)]; };
    expect(effective(mine.plan)).toEqual([[plainA], ['constructor'], [0]]);
    const { factory: moved, diff } = prepareFactoryMove(catalog, mine, wide);
    expect(effective(moved.plan)).toEqual(effective(mine.plan));
    expect(diff.empty).toBe(true);
    expect(moved).not.toHaveProperty('recalculate');
    expect(parseCatalogPlan(moved.plan, catalog)).toEqual(moved.plan);
  });
  it('лента и труба выше предела прежнего мира не работали: перенос в мир с большим пределом их не поднимает', () => {
    const low = world({ beltId: 'belt2', pipeId: 'pipe1' });
    const high: World = { ...world({ beltId: 'belt6', pipeId: 'pipe2' }), id: 'world-2' };
    const mine = factory(withSettings({ beltId: 'belt5', pipeId: 'pipe2' }), low);
    const transport = (plan: Plan) => { const { settings } = effectivePlan(catalog, plan); return [settings.beltId, settings.pipeId]; };
    expect(transport(mine.plan)).toEqual(['belt2', 'pipe1']);
    const { factory: moved, diff } = prepareFactoryMove(catalog, mine, high);
    expect(transport(moved.plan)).toEqual(['belt2', 'pipe1']);
    expect([diff.belt, diff.pipe]).toEqual([undefined, undefined]);
  });
  it('добытчик, выключенный в фабрике, не числится среди нового: обновление его не включает', () => {
    const before = world({ unlockedBuildingIds: ['constructor', 'miner-mk1'] });
    const mine = factory(withSettings({ disabledExtractorIds: ['miner-mk2'] }), before);
    const { factory: updated, diff } = prepareFactoryUpdate(catalog, mine, next(before, { unlockedBuildingIds: ['constructor', 'miner-mk1', 'miner-mk2'] }));
    expect(diff.added.buildings).toEqual([]);
    expect(updated.plan.settings.disabledExtractorIds).toEqual(['miner-mk2']);
    expect(updated).not.toHaveProperty('recalculate');
  });
  it('фабрика без мира переносится так же', () => {
    const loose = createFactory({ ...base, ...withSettings({ enabledRecipeIds: [plainA, altA] }) }, 'loose');
    const { factory: moved, diff } = prepareFactoryMove(catalog, loose, world());
    expect(moved.worldId).toBe('world-1');
    expect(diff.removed.recipes).toEqual([altA]);
    expect(moved.plan.settings.enabledRecipeIds).toEqual([plainA]);
  });
});

describe('мир по умолчанию для фабрик без мира', () => {
  const plain = createFactory(base, 'plain');
  const fast = createFactory({ ...base, name: 'Быстрая', recipeProgress: { unlockIds: ['Schematic_5-1_C'] }, ...withSettings({ enabledRecipeIds: [plainA, altA], enabledBuildingIds: ['constructor'], beltId: 'belt5', pipeId: 'pipe2', clock: 150 }) }, 'fast');
  const deep = createFactory({ ...base, name: 'Глубокая', somersloopBudget: 1, ...withSettings({ enabledRecipeIds: [], disabledExtractorIds: ['miner-mk1'] }),
    sources: [{ id: 'well', kind: 'well', itemId: 'water', count: 1, purity: 1, clock: 100, minerId: '', limit: null, well: { satellites: [{ purity: 1, count: 1 }] } },
      { id: 'ore', itemId: 'iron-ore', kind: 'node', limit: null, count: 1, purity: 1, minerId: 'miner-mk3', clock: 100 }] }, 'deep');
  const effective = (plan: Plan) => { const { settings, sources } = effectivePlan(catalog, plan); return { recipes: settings.enabledRecipeIds, buildings: settings.enabledBuildingIds, belt: settings.beltId, pipe: settings.pipeId, sources }; };
  it('открывает всё, чем пользуется хотя бы одна фабрика, и не меняет ни один расчёт', () => {
    const { world: created, factories } = prepareDefaultWorld(catalog, [plain, fast, deep], 'default', 'Мир по умолчанию');
    expect(created).toMatchObject({ id: 'default', name: 'Мир по умолчанию', revision: 1, beltId: 'belt5', pipeId: 'pipe2', overclockUnlocked: true });
    expect(sorted(created.unlockedRecipeIds)).toEqual(sorted([...base.settings.enabledRecipeIds, altA]));
    expect(created.unlockedBuildingIds).toEqual(expect.arrayContaining([...base.settings.enabledBuildingIds, ...catalog.miners.map(m => m.id)]));
    expect(created.unlockedMilestoneIds).toEqual(expect.arrayContaining(['p2:resource-wells', 'p2:production-amplifier', 'Schematic_5-1_C']));
    expect(factories.map(f => [f.id, f.worldId])).toEqual([['plain', 'default'], ['fast', 'default'], ['deep', 'default']]);
    for (const [index, before] of [plain, fast, deep].entries()) {
      expect(factories[index].plan.world).toEqual(snapshotWorld(created));
      expect({ ...factories[index].plan, world: undefined }).toEqual({ ...before.plan, world: undefined });
      expect(effective(factories[index].plan)).toEqual(effective(before.plan));
    }
    expect(() => parseCatalogWorkspace({ ...emptyWorkspace(catalog.version), worlds: [created], factories }, catalog)).not.toThrow();
  });
  it('добытчик, выключенный во всех фабриках, не открывается; без разгона и скважин мир их не открывает', () => {
    const off = createFactory({ ...base, ...withSettings({ enabledRecipeIds: [], disabledExtractorIds: ['miner-mk1'] }) }, 'off');
    const { world: created, factories } = prepareDefaultWorld(catalog, [off], 'default', 'Мир');
    expect(created.unlockedBuildingIds).not.toContain('miner-mk1');
    expect(created.unlockedBuildingIds).toContain('miner-mk2');
    expect(created.unlockedRecipeIds).toEqual([]);
    expect(created.overclockUnlocked).toBe(false);
    expect(created.unlockedMilestoneIds).toEqual([]);
    expect(effective(factories[0].plan)).toEqual(effective(off.plan));
  });
});

describe('снимок фабрики в пространстве', () => {
  const lagging = () => {
    const first = world(), mine = factory({}, first);
    const current = next(first, { unlockedRecipeIds: [...first.unlockedRecipeIds, altA] });
    return { current, mine, workspace: { ...emptyWorkspace(catalog.version), worlds: [current], factories: [mine] } };
  };
  it('принимает снимок прежней ревизии мира', () => {
    const { workspace } = lagging();
    expect(parseCatalogWorkspace(workspace, catalog)).toEqual(workspace);
  });
  it('отклоняет ревизию снимка больше ревизии мира, снимок чужого мира и фабрику мира без снимка', () => {
    const ahead = lagging(); ahead.mine.plan.world!.revision = 3;
    expect(rendered(() => parseWorkspace(ahead.workspace))).toContain('Снимок мира');
    const foreign = lagging(); foreign.mine.plan.world!.id = 'other';
    expect(rendered(() => parseWorkspace(foreign.workspace))).toContain('Снимок мира');
    const bare = lagging(); delete bare.mine.plan.world;
    expect(rendered(() => parseWorkspace(bare.workspace))).toContain('Снимок мира');
    const loose = lagging(); loose.mine.worldId = null;
    expect(rendered(() => parseWorkspace(loose.workspace))).toContain('Снимок мира');
  });
  it('отклоняет неизвестные каталогу ID в снимке', () => {
    const { workspace, mine } = lagging();
    mine.plan.world!.unlockedRecipeIds.push('missing');
    expect(rendered(() => parseCatalogWorkspace(workspace, catalog))).toContain('неизвестные');
  });
  it('копия фабрики сохраняет её снимок, фабрика из плана без снимка мира получает свежий', () => {
    const { current, mine } = lagging();
    expect(createFactory(mine.plan, 'copy', current).plan.world?.revision).toBe(1);
    expect(createFactory(base, 'fresh', current).plan.world).toEqual(snapshotWorld(current));
    expect(createFactory({ ...base, world: snapshotWorld({ ...world(), id: 'other' }) }, 'moved', current).plan.world).toEqual(snapshotWorld(current));
  });
  it('метка «нужен пересчёт» читается и сохраняется; иное значение отклоняется', () => {
    const { workspace, mine } = lagging();
    const marked = { ...workspace, factories: [{ ...mine, recalculate: true as const }] };
    expect(parseCatalogWorkspace(JSON.parse(JSON.stringify(marked)), catalog).factories[0].recalculate).toBe(true);
    expect(parseCatalogWorkspace(workspace, catalog).factories[0]).not.toHaveProperty('recalculate');
    for (const recalculate of [false, null, 'yes']) expect(() => parseWorkspace({ ...workspace, factories: [{ ...mine, recalculate }] })).toThrow();
  });
  it('импорт сохраняет отставание фабрики и её общий узел под новыми ID', () => {
    const first = world({ resourceNodes: [node] }), mine = factory({ sources: [quota(60)] }, first);
    const current = next(first, { unlockedRecipeIds: [...first.unlockedRecipeIds, altA], resourceNodes: [] });
    const file = { ...emptyWorkspace(catalog.version), worlds: [current], factories: [mine] };
    let id = 0;
    const merged = mergeWorkspace(emptyWorkspace(catalog.version), parseCatalogWorkspace(file, catalog), () => `new-${++id}`);
    const [copy] = merged.factories, [copied] = merged.worlds;
    expect(copy.plan.world?.id).toBe(copied.id);
    expect(copy.plan.world?.revision).toBe(1);
    expect(factoryLag(catalog, copy, copied).added.recipes).toEqual([altA]);
    expect(copy.plan.sources[0].sharedNodeId).toBe(copy.plan.world?.resourceNodes?.[0].id);
    expect(copy.plan.sources[0].sharedNodeId).not.toBe(node.id);
  });
});

describe('квоты общих узлов', () => {
  const shared = (limit = 120) => world({ resourceNodes: [{ ...node, limit }] });
  const pair = (first: number, second: number, current = shared()): Workspace => ({ ...emptyWorkspace(catalog.version), worlds: [current],
    factories: [factory({ sources: [quota(first)] }, shared()), factory({ name: 'Вторая', sources: [quota(second)] }, shared(), 'factory-2')] });
  it('сумма квот выше лимита сохраняется и перечислена', () => {
    const workspace = pair(80, 60);
    expect(parseCatalogWorkspace(workspace, catalog)).toEqual(workspace);
    expect(sharedQuotaExcess(workspace)).toEqual([{ worldId: 'world-1', node, allocated: 140, factoryIds: ['factory-1', 'factory-2'] }]);
    expect(sharedQuotaExcess(pair(80, 40))).toEqual([]);
  });
  it('лимит берётся из текущего мира, а не из снимка; расчёт со старым снимком проходит', () => {
    const lowered = next(shared(), { resourceNodes: [{ ...node, limit: 50 }] });
    const workspace = pair(40, 30, lowered);
    expect(sharedQuotaExcess(workspace)).toEqual([{ worldId: 'world-1', node: { ...node, limit: 50 }, allocated: 70, factoryIds: ['factory-1', 'factory-2'] }]);
    expect(parseCatalogWorkspace(workspace, catalog)).toEqual(workspace);
    expect(() => effectivePlan(catalog, workspace.factories[0].plan)).not.toThrow();
  });
  it('у удалённого из мира узла лимит 0', () => {
    const workspace = pair(40, 0, next(shared(), { resourceNodes: [] }));
    expect(sharedQuotaExcess(workspace)).toEqual([{ worldId: 'world-1', node: { ...node, limit: 0 }, allocated: 40, factoryIds: ['factory-1'] }]);
  });
  it('квота одной фабрики больше лимита узла в её снимке: план читается, расчёт отказывает явно', () => {
    const over = factory({ sources: [quota(121)] }, shared());
    expect(parsePlan(over.plan)).toEqual(over.plan);
    expect(rendered(() => effectivePlan(catalog, over.plan))).toContain('Квота источника превышает лимит');
    const twice = factory({ sources: [quota(70), { ...quota(60), id: 'quota-2' }] }, shared());
    expect(rendered(() => effectivePlan(catalog, twice.plan))).toContain('Сумма квот источников превышает лимит');
  });
  it('ссылка на узел, которого нет в снимке, по-прежнему отклоняется', () => {
    const broken = factory({ sources: [quota(10, 'missing')] }, shared());
    expect(rendered(() => parsePlan(broken.plan))).toContain('отсутствует');
    expect(rendered(() => parseWorkspace({ ...emptyWorkspace(catalog.version), worlds: [shared()], factories: [broken] }))).toContain('отсутствует');
  });
});
