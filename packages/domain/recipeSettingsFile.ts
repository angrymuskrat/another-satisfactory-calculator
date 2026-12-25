import { z } from 'zod';
import type { Catalog, Plan } from './types';
import { firstIssueParams, planSchema } from './validation';
import { extractors, WELL_BUILDING_IDS } from './extractors';
import { DomainError, msg } from './messages';
import { prepareRecipeSetup, unlockOrigin, type RecipeSetup } from './recipeProgress';

export const RECIPE_SETTINGS_FORMAT = 'ficsit-recipe-settings';
const settings = planSchema.shape.settings.shape;
const recipeSettingsSchema = z.strictObject({
  format: z.literal(RECIPE_SETTINGS_FORMAT), version: z.literal(1),
  catalogVersion: planSchema.shape.catalogVersion, name: planSchema.shape.name, exportedAt: z.string().max(100),
  /** Отмеченные этапы HUB и исследования MAM. */
  progress: z.strictObject({ unlockIds: settings.enabledRecipeIds }),
  /** Включённые рецепты, в том числе альтернативные. */
  recipes: z.strictObject({ enabledRecipeIds: settings.enabledRecipeIds }),
  /** Доступное оборудование, транспорт и предел частоты. */
  technologies: z.strictObject({ enabledBuildingIds: settings.enabledBuildingIds, beltId: settings.beltId, pipeId: settings.pipeId,
    clock: settings.clock, buildingLimits: settings.buildingLimits, disabledExtractorIds: settings.disabledExtractorIds }),
});
export type RecipeSettingsFile = z.infer<typeof recipeSettingsSchema>;

const unique = <T,>(values: T[]) => [...new Set(values)];
const selectableProgress = (catalog: Catalog) => new Set(catalog.unlocks?.filter(u => ['hub', 'mam'].includes(unlockOrigin(u))).map(u => u.id));

/** В мире экспортируется действующий набор: локальное разрешение без открытия в мире не попадает в файл. */
export function exportRecipeSettings(catalog: Catalog, plan: Plan, exportedAt = new Date()): RecipeSettingsFile {
  const selectable = selectableProgress(catalog);
  const opened = (ids: string[], world?: string[]) => world ? ids.filter(id => world.includes(id)) : [...ids];
  const { buildingLimits, disabledExtractorIds } = plan.settings;
  return {
    format: RECIPE_SETTINGS_FORMAT, version: 1, catalogVersion: catalog.version, name: plan.name, exportedAt: exportedAt.toISOString(),
    progress: { unlockIds: (plan.world?.unlockedMilestoneIds ?? plan.recipeProgress?.unlockIds ?? []).filter(id => selectable.has(id)) },
    recipes: { enabledRecipeIds: opened(plan.settings.enabledRecipeIds, plan.world?.unlockedRecipeIds) },
    technologies: { enabledBuildingIds: opened(plan.settings.enabledBuildingIds, plan.world?.unlockedBuildingIds),
      beltId: plan.settings.beltId, pipeId: plan.settings.pipeId, clock: plan.settings.clock,
      ...(buildingLimits ? { buildingLimits: { ...buildingLimits } } : {}),
      ...(disabledExtractorIds?.length ? { disabledExtractorIds: [...disabledExtractorIds] } : {}) },
  };
}

/** Идентификаторы стабильны между версиями каталога, поэтому другая версия допустима, но неизвестные ID отклоняются целиком. */
export function parseRecipeSettings(value: unknown, catalog: Catalog): RecipeSettingsFile {
  if (typeof value !== 'object' || value === null || (value as { format?: unknown }).format !== RECIPE_SETTINGS_FORMAT) {
    throw new DomainError('recipeSettingsFile.notRecipeSettings');
  }
  const parsed = recipeSettingsSchema.safeParse(value);
  if (!parsed.success) throw new DomainError('recipeSettingsFile.invalidFile', firstIssueParams(parsed.error));
  const file = parsed.data;
  const unknown = (ids: string[], known: Set<string>) => ids.filter(id => !known.has(id));
  const recipes = new Set(catalog.recipes.map(r => r.id)), buildings = new Set(catalog.buildings.map(b => b.id));
  const extractorIds = new Set(extractors(catalog).map(e => e.id));
  const limited = new Set([...buildings, ...catalog.miners.map(m => m.id), WELL_BUILDING_IDS[0]]);
  const problems = [
    [unknown(file.progress.unlockIds, selectableProgress(catalog)), 'recipeSettingsFile.kindProgress'],
    [unknown(file.recipes.enabledRecipeIds, recipes), 'recipeSettingsFile.kindRecipes'],
    [unknown(file.technologies.enabledBuildingIds, buildings), 'recipeSettingsFile.kindBuildings'],
    [unknown(Object.keys(file.technologies.buildingLimits ?? {}), limited), 'recipeSettingsFile.kindBuildingLimits'],
    [unknown(file.technologies.disabledExtractorIds ?? [], extractorIds), 'recipeSettingsFile.kindExtractors'],
    [unknown([file.technologies.beltId], new Set(catalog.belts.map(t => t.id))), 'recipeSettingsFile.kindBelt'],
    [unknown([file.technologies.pipeId], new Set(catalog.pipes.map(t => t.id))), 'recipeSettingsFile.kindPipe'],
  ] as const;
  const found = problems.filter(([ids]) => ids.length);
  if (found.length) {
    const groups = found.map(([ids, kind]) => msg('recipeSettingsFile.unknownGroup', {
      kind: msg(kind), ids: ids.slice(0, 3).join(', '), ...(ids.length > 3 ? { more: ids.length - 3 } : {}),
    }));
    throw new DomainError('recipeSettingsFile.unknownIds', { catalogVersion: catalog.version, groups: msg('recipeSettingsFile.groupList', Object.fromEntries(groups.map((group, i) => [i, group]))) });
  }
  return file;
}

/**
 * Импорт заменяет набор как «Заменить набор»: прогресс раскрывается теми же правилами,
 * затем рецепты, здания, транспорт, частота, лимиты и выключенные добытчики берутся из файла. В мире включённые
 * в файле рецепты и здания считаются открытыми; изменения мира применяются после просмотра.
 */
export function prepareRecipeSettingsImport(catalog: Catalog, plan: Plan, file: RecipeSettingsFile): RecipeSetup {
  const setup = prepareRecipeSetup(catalog, plan, file.progress.unlockIds, 'replace', 'none');
  const next = setup.plan, t = file.technologies;
  next.settings.enabledRecipeIds = [...file.recipes.enabledRecipeIds];
  next.settings.enabledBuildingIds = [...t.enabledBuildingIds];
  next.settings.beltId = t.beltId; next.settings.pipeId = t.pipeId; next.settings.clock = t.clock;
  if (t.buildingLimits) next.settings.buildingLimits = { ...t.buildingLimits };
  else delete next.settings.buildingLimits;
  if (t.disabledExtractorIds?.length) next.settings.disabledExtractorIds = [...t.disabledExtractorIds];
  else delete next.settings.disabledExtractorIds;
  if (next.world) {
    const best = (kind: 'belts' | 'pipes', ids: string[]) => catalog[kind].filter(x => ids.includes(x.id)).sort((a, b) => b.rate - a.rate)[0].id;
    next.world.unlockedRecipeIds = unique([...next.world.unlockedRecipeIds, ...file.recipes.enabledRecipeIds]);
    next.world.unlockedBuildingIds = unique([...next.world.unlockedBuildingIds, ...t.enabledBuildingIds]);
    next.world.beltId = best('belts', [next.world.beltId, t.beltId]);
    next.world.pipeId = best('pipes', [next.world.pipeId, t.pipeId]);
    next.world.overclockUnlocked ||= t.clock > 100;
  }
  return { ...setup, plan: next, eligibleAlternatives: [], unknownAlternatives: [],
    importedFrom: { name: file.name, catalogVersion: file.catalogVersion, exportedAt: file.exportedAt } };
}
