import { describe, expect, it } from 'vitest';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog, Unlock } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createWorld, snapshotWorld, createFactory, emptyWorkspace, parseWorkspace } from '../packages/domain/worlds';
import { parsePlan } from '../packages/domain/validation';
import { parseCatalogPlan } from '../packages/domain/worldPlanValidation';
import { render, rendered } from './renderError';
import { factoryLag } from '../packages/domain/factoryWorld';
import { buildRecipeProgress, prepareRecipeSetup, prepareDiskSetup, applyRecipeSetup, prepareWorkspaceRecipeSetup } from '../packages/domain/recipeProgress';

const catalog = catalogJson as Catalog;
const hub = (tier: number) => ['Schematic_StartingRecipes_C', ...catalog.unlocks!.filter(u => u.kind === 'hub' && u.tier !== undefined && u.tier <= tier).map(u => u.id)];
describe('быстрая настройка рецептов', () => {
  it('заменяет набор, раскрывает дочерние схемы и сохраняет заказ, источники и цель', () => {
    const plan = createDefaultPlan(catalog);
    const setup = prepareRecipeSetup(catalog, plan, ['Schematic_5-1_C'], 'replace', 'none');
    const next = applyRecipeSetup(plan, setup);
    expect(next.settings.enabledRecipeIds).toContain('plastic');
    expect(next.settings.enabledRecipeIds).not.toContain('iron-plate');
    expect(next.settings.enabledRecipeIds.every(id => !catalog.recipes.find(r => r.id === id)!.alternate)).toBe(true);
    expect(next.settings.enabledBuildingIds).toContain('oil-refinery');
    expect(next.targets).toEqual(plan.targets); expect(next.sources).toEqual(plan.sources);
    expect(next.settings.objective).toBe(plan.settings.objective);
    expect(parsePlan(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });
  it('добавление монотонно и повторное применение не создаёт дубликаты', () => {
    const plan = createDefaultPlan(catalog); plan.settings.enabledRecipeIds = ['screw'];
    const setup = prepareRecipeSetup(catalog, plan, hub(0), 'add', 'none');
    const next = applyRecipeSetup(plan, setup);
    expect(next.settings.enabledRecipeIds).toContain('screw');
    expect(next.settings.enabledRecipeIds).toContain('iron-plate');
    expect(applyRecipeSetup(next, prepareRecipeSetup(catalog, next, hub(0), 'add', 'none'))).toEqual(next);
  });
  it('MAM работает без HUB, не покупает предков, сохраняется при загрузке', () => {
    const plan = createDefaultPlan(catalog);
    const next = applyRecipeSetup(plan, prepareRecipeSetup(catalog, plan, ['Research_Quartz_2_C'], 'replace', 'none'));
    expect(next.settings.enabledRecipeIds).toContain('crystal-oscillator');
    expect(next.recipeProgress!.unlockIds).toEqual(['Research_Quartz_2_C']);
    expect(parsePlan(JSON.parse(JSON.stringify(next))).recipeProgress).toEqual(next.recipeProgress);
  });
  it('различает диски и альтернативные рецепты MAM', () => {
    const index = buildRecipeProgress(catalog);
    expect(index.get('alt-screw')!.sources).toContain('hard-drive');
    expect(index.get('turbofuel')!.sources).toContain('mam');
    expect(index.get('turbofuel')!.sources).not.toContain('hard-drive');
    expect(index.get('silica')!.treeIds).toContain('BPD_ResearchTree_Quartz_C');
  });
  it('диски учитывают независимый MAM и не отмечаются изученными автоматически', () => {
    const plan = createDefaultPlan(catalog);
    const before = prepareRecipeSetup(catalog, plan, hub(2), 'replace', 'all');
    const after = prepareRecipeSetup(catalog, plan, [...hub(2), 'Research_Caterium_0_C'], 'replace', 'all');
    expect(before.plan.settings.enabledRecipeIds).not.toContain('alt-caterium-wire');
    expect(after.plan.settings.enabledRecipeIds).toContain('alt-caterium-wire');
    expect(after.plan.recipeProgress!.unlockIds).not.toContain('Schematic_Alternate_Wire2_C');
  });
  it('неизвестные условия не считаются выполненными; AND групп и OR внутри', () => {
    const fake = structuredClone(catalog);
    const disk = fake.unlocks!.find(u => u.recipeIds.includes('alt-screw'))!;
    disk.selectionDependenciesKnown = true; disk.prerequisiteGroups = [['Schematic_1-1_C', 'Research_Caterium_0_C'], ['Research_Quartz_2_C']];
    const plan = createDefaultPlan(fake);
    expect(prepareRecipeSetup(fake, plan, ['Research_Caterium_0_C'], 'replace', 'all').plan.settings.enabledRecipeIds).not.toContain('alt-screw');
    expect(prepareRecipeSetup(fake, plan, ['Research_Caterium_0_C', 'Research_Quartz_2_C'], 'replace', 'all').plan.settings.enabledRecipeIds).toContain('alt-screw');
    disk.selectionDependenciesKnown = false;
    const unknown = prepareRecipeSetup(fake, plan, ['Research_Caterium_0_C', 'Research_Quartz_2_C'], 'replace', 'all');
    expect(unknown.plan.settings.enabledRecipeIds).not.toContain('alt-screw');
    expect(unknown.unknownAlternatives).toContain('alt-screw');
  });
  it('сохранение альтернатив при замене и отсутствие новых альтернатив при добавлении', () => {
    const plan = createDefaultPlan(catalog); plan.settings.enabledRecipeIds = ['alt-screw', 'turbofuel', 'alt-aluminum-ingot'];
    expect(prepareRecipeSetup(catalog, plan, [], 'replace', 'keep').plan.settings.enabledRecipeIds).toEqual(['alt-screw', 'alt-aluminum-ingot']);
    expect(prepareRecipeSetup(catalog, plan, [], 'replace', 'none').plan.settings.enabledRecipeIds).toEqual([]);
    expect(prepareRecipeSetup(catalog, plan, [], 'add', 'none').plan.settings.enabledRecipeIds).toEqual(plan.settings.enabledRecipeIds);
  });
  it('поздняя альтернатива сортируется после раннего продукта, неизвестное — внизу', () => {
    const index = buildRecipeProgress(catalog);
    expect(index.get('alt-steel-screw')!.tier).toBeGreaterThan(index.get('screw')!.tier!);
    const fake = structuredClone(catalog); fake.recipes.push({ ...fake.recipes[0], id: 'unknown' });
    expect(render(buildRecipeProgress(fake).get('unknown')!.section)).toBe('Неизвестное место в прогрессе');
  });
  it('дочерние рецепты наследуют этап и источник, а режим всех дисков не сохраняет поздние при замене', () => {
    const index = buildRecipeProgress(catalog);
    expect(index.get('plastic')!.tier).toBe(5);
    expect(index.get('alt-distilled-silica')!.sources).toEqual(['hard-drive']);
    expect(index.get('turbofuel')!.sources).toEqual(['mam']);
    const plan = createDefaultPlan(catalog); plan.settings.enabledRecipeIds.push('alt-steel-screw');
    expect(prepareRecipeSetup(catalog, plan, hub(0), 'replace', 'all').plan.settings.enabledRecipeIds).not.toContain('alt-steel-screw');
  });
  it('просмотр мира атомарен, сохраняет чужие запреты и не сохраняет черновой заказ текущей фабрики', () => {
    const world = createWorld(catalog, 'Общий', 'w');
    const original = createDefaultPlan(catalog);
    const workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(original, 'a', world), createFactory(original, 'b', world)] };
    workspace.factories[1].plan.settings.enabledRecipeIds = [];
    const current = structuredClone(workspace.factories[0].plan); current.targets[0].rate = 123;
    const setup = prepareRecipeSetup(catalog, current, hub(0), 'replace', 'none');
    const update = prepareWorkspaceRecipeSetup(workspace, current, setup, 'a');
    expect(world.unlockedRecipeIds).toEqual([]);
    expect(update.workspace.factories[1].plan.settings.enabledRecipeIds).toEqual([]);
    expect(update.workspace.factories[0].plan.targets).toEqual(original.targets);
    expect(update.plan.targets[0].rate).toBe(123);
    expect(update.plan.world!.revision).toBe(2);
    expect(parseWorkspace(JSON.parse(JSON.stringify(update.workspace)))).toEqual(update.workspace);
    expect(update.workspace.factories[1]).toEqual(workspace.factories[1]);
    expect(rendered(() => prepareWorkspaceRecipeSetup(update.workspace, current, setup, 'a'))).toMatch(/обновите.*по миру/i);
  });
  it('меняет мир и открытую фабрику; вторая фабрика не изменена и становится отставшей', () => {
    const world = createWorld(catalog, 'Общий', 'w');
    const original = createDefaultPlan(catalog); original.settings.enabledRecipeIds = ['screw'];
    const workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(original, 'a', world), createFactory({ ...original, name: 'Вторая' }, 'b', world)] };
    const current = structuredClone(workspace.factories[0].plan);
    const update = prepareWorkspaceRecipeSetup(workspace, current, prepareRecipeSetup(catalog, current, hub(0), 'add', 'none'), 'a');
    const [fresh] = update.workspace.worlds, [mine, other] = update.workspace.factories;
    expect(fresh.revision).toBe(2);
    expect(fresh.unlockedRecipeIds).toContain('iron-plate');
    expect(mine.plan.world).toEqual(snapshotWorld(fresh));
    expect(mine.plan.settings.enabledRecipeIds).toEqual(expect.arrayContaining(['screw', 'iron-plate']));
    expect(other).toEqual(workspace.factories[1]);
    expect(factoryLag(catalog, mine, fresh).behind).toBe(false);
    expect(factoryLag(catalog, other, fresh)).toMatchObject({ behind: true, empty: false });
    expect(parseWorkspace(JSON.parse(JSON.stringify(update.workspace)))).toEqual(update.workspace);
  });
  it('в отставшей фабрике отказывает и просит сначала обновить её по миру; переименование мира отставанием не считается', () => {
    const world = createWorld(catalog, 'Общий', 'w');
    const original = createDefaultPlan(catalog); original.settings.enabledRecipeIds = ['screw'];
    const workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(original, 'a', world)] };
    const current = structuredClone(workspace.factories[0].plan);
    const setup = prepareRecipeSetup(catalog, current, hub(0), 'add', 'none');
    const renamed = { ...workspace, worlds: [{ ...world, name: 'Иначе', revision: 2 }] };
    expect(prepareWorkspaceRecipeSetup(renamed, current, setup, 'a').workspace.worlds[0].revision).toBe(3);
    const opened = { ...workspace, worlds: [{ ...world, unlockedRecipeIds: ['iron-plate'], revision: 2 }] };
    let thrown: unknown;
    try { prepareWorkspaceRecipeSetup(opened, current, setup, 'a'); } catch (error) { thrown = error; }
    expect(thrown).toMatchObject({ code: 'recipeProgress.factoryBehind' });
    expect(render({ code: 'recipeProgress.factoryBehind' })).toMatch(/обновите.*по миру/i);
  });
  it('план без фабрики меняет только мир и свой снимок', () => {
    const world = createWorld(catalog, 'Общий', 'w');
    const original = createDefaultPlan(catalog); original.settings.enabledRecipeIds = ['screw'];
    const workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(original, 'a', world)] };
    const draft = structuredClone(workspace.factories[0].plan);
    const update = prepareWorkspaceRecipeSetup(workspace, draft, prepareRecipeSetup(catalog, draft, hub(0), 'add', 'none'), null);
    expect(update.workspace.factories).toEqual(workspace.factories);
    expect(update.plan.world).toEqual(snapshotWorld(update.workspace.worlds[0]));
  });
  it('устаревший просмотр не перезаписывает изменённый план', () => {
    const plan = createDefaultPlan(catalog), setup = prepareRecipeSetup(catalog, plan, hub(0), 'replace', 'none');
    expect(rendered(() => applyRecipeSetup({ ...plan, name: 'Изменено' }, setup))).toMatch(/изменил|устарел/);
  });
  it('добавление только дисков не включает выключенные обычные рецепты и не меняет технологии', () => {
    const plan = createDefaultPlan(catalog); plan.settings.enabledRecipeIds = [];
    const next = prepareDiskSetup(catalog, plan, hub(2)).plan;
    expect(next.settings.enabledRecipeIds).toContain('alt-screw');
    expect(next.settings.enabledRecipeIds).not.toContain('iron-plate');
    expect(next.settings.enabledBuildingIds).toEqual(plan.settings.enabledBuildingIds);
    expect(next.settings.beltId).toEqual(plan.settings.beltId);
    expect(next.recipeProgress).toBeUndefined();
  });
  it('проверяет ссылки выбранного прогресса при загрузке каталога', () => {
    const plan = createDefaultPlan(catalog); plan.recipeProgress = { unlockIds: ['missing'] };
    expect(rendered(() => parseCatalogPlan(plan, catalog))).toMatch(/неизвестные схемы/);
  });
  it('создание мира из настроенного плана сохраняет выбранный прогресс', () => {
    const plan = createDefaultPlan(catalog); plan.recipeProgress = { unlockIds: ['Research_Quartz_2_C'] };
    expect(createWorld(catalog, 'Копия', 'copy', plan).unlockedMilestoneIds).toContain('Research_Quartz_2_C');
  });
});
