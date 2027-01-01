import { z } from 'zod';
import type { Catalog, Plan, Unlock, WorldSnapshot } from './types';
import { parsePlan, worldSnapshotSchema } from './validation';
import { validateWorkspaceSharedResources } from './sharedResources';
import { DomainError } from './messages';

const id = z.string().min(1).max(200);
const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
export const worldSchema = worldSnapshotSchema.extend({ revision, name: z.string().trim().min(1).max(120), catalogVersion: id });
export type World = z.infer<typeof worldSchema>;
/** `recalculate` — обновление по миру или перенос изменили то, на чём считается план, а расчёт после этого не проходил. */
export interface Factory { id: string; name: string; worldId: string | null; plan: Plan; recalculate?: true }
export interface Workspace { schemaVersion: 1; catalogVersion: string; worlds: World[]; factories: Factory[]; locale?: string }
export const emptyWorkspace = (catalogVersion: string): Workspace => ({ schemaVersion: 1, catalogVersion, worlds: [], factories: [] });
export function snapshotWorld(world: World): WorldSnapshot {
  const { name: _name, catalogVersion: _version, ...snapshot } = world;
  return structuredClone(snapshot);
}
export function createWorld(catalog: Catalog, name: string, worldId: string, plan?: Plan): World {
  if (plan?.world) return worldSchema.parse({ ...structuredClone(plan.world), id: worldId, name, catalogVersion: catalog.version, revision: 1 });
  return worldSchema.parse({ id: worldId, name, catalogVersion: catalog.version, revision: 1,
    unlockedRecipeIds: plan?.settings.enabledRecipeIds ?? [],
    unlockedBuildingIds: plan ? [...new Set([...plan.settings.enabledBuildingIds, ...plan.sources.filter(s => s.kind === 'node').map(s => s.minerId)])] : [],
    beltId: plan?.settings.beltId ?? catalog.belts[0].id, pipeId: plan?.settings.pipeId ?? catalog.pipes[0].id,
    overclockUnlocked: plan ? plan.settings.clock > 100 || plan.sources.some(s => s.kind !== 'flow' && s.clock > 100) || (plan.expansion !== 'rebuild' && !!plan.lines?.some(l => l.clock > 100)) : false,
    unlockedMilestoneIds: [
      ...(plan?.recipeProgress?.unlockIds ?? []),
      ...(plan?.sources.some(s => s.kind === 'well') ? ['p2:resource-wells'] : []),
      ...((plan?.somersloopBudget ?? 0) > 0 || (plan?.expansion !== 'rebuild' && plan?.lines?.some(l => l.somersloops > 0)) ? ['p2:production-amplifier'] : []),
    ],
  });
}
/** `source` — фабрика, чей план копируется: непересчитанный план остаётся непересчитанным и в копии. */
export function createFactory(plan: Plan, factoryId: string, world?: World, source?: Factory): Factory {
  const copy = structuredClone(plan);
  // Снимок этого же мира остаётся как есть: копия отставшей фабрики не получает открытий мира молча.
  if (world && copy.world?.id !== world.id) copy.world = snapshotWorld(world);
  else if (!world) delete copy.world;
  return { id: factoryId, name: copy.name, worldId: world?.id ?? null, plan: copy, ...(source?.recalculate && { recalculate: true as const }) };
}
export function validateWorldCatalog(world: WorldSnapshot, catalog: Catalog) {
  if (world.unlockedRecipeIds.some(id => !catalog.recipes.some(r => r.id === id)) ||
      world.unlockedBuildingIds.some(id => !catalog.buildings.some(b => b.id === id) && !catalog.miners.some(m => m.id === id)) ||
      world.resourceNodes?.some(node => !catalog.items.some(item => item.id === node.itemId)) ||
      !catalog.belts.some(b => b.id === world.beltId) || !catalog.pipes.some(p => p.id === world.pipeId)) {
    throw new DomainError('worlds.unknownContent');
  }
}

export function selectedUnlocks(catalog: Catalog, ids: string[]): Unlock[] {
  const byId = new Map(catalog.unlocks?.map(u => [u.id, u]));
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    const u = byId.get(id);
    if (!u) throw new DomainError('worlds.unknownUnlock', { id });
    seen.add(id); u.schematicIds?.forEach(visit);
  };
  ids.forEach(visit);
  return [...seen].map(id => byId.get(id)!);
}

/** Применяет прямые эффекты выбранных схем, включая BP_UnlockSchematic. Prerequisites не покупаются автоматически. */
export function grantWorldUnlocks(catalog: Catalog, world: World, selectedIds: string[]): World {
  const selected = new Set(selectedUnlocks(catalog, selectedIds).map(unlock => unlock.id));
  const unlocks = catalog.unlocks?.filter(u => selected.has(u.id)) ?? [];
  const best = (kind: 'belts' | 'pipes', current: string, added: string[]) => catalog[kind].filter(t => t.id === current || added.includes(t.id)).sort((a, b) => b.rate - a.rate)[0].id;
  return { ...structuredClone(world),
    unlockedMilestoneIds: [...new Set([...world.unlockedMilestoneIds, ...selected])],
    unlockedRecipeIds: [...new Set([...world.unlockedRecipeIds, ...unlocks.flatMap(u => u.recipeIds)])],
    unlockedBuildingIds: [...new Set([...world.unlockedBuildingIds, ...unlocks.flatMap(u => [...u.buildingIds, ...(u.minerIds ?? [])])])],
    beltId: best('belts', world.beltId, unlocks.flatMap(u => u.beltIds)),
    pipeId: best('pipes', world.pipeId, unlocks.flatMap(u => u.pipeIds)),
    overclockUnlocked: world.overclockUnlocked || unlocks.some(u => u.overclock),
  };
}
const workspaceSchema = z.strictObject({ schemaVersion: z.literal(1), catalogVersion: id, locale: z.string().min(1).max(35).optional(),
  worlds: z.array(worldSchema).max(100),
  factories: z.array(z.strictObject({ id, name: z.string().trim().min(1).max(120), worldId: id.nullable(), plan: z.unknown(), recalculate: z.literal(true).optional() })).max(500),
});
// Валидация графа обязательна и для API, и для импорта: ссылка никогда не указывает на чужой/отсутствующий мир.
export function parseWorkspace(value: unknown, parse: (value: unknown) => Plan = parsePlan): Workspace {
  const data = workspaceSchema.parse(value);
  if (new Set(data.worlds.map(w => w.id)).size !== data.worlds.length || new Set(data.factories.map(f => f.id)).size !== data.factories.length) throw new DomainError('worlds.duplicateIds');
  if (data.worlds.some(w => w.catalogVersion !== data.catalogVersion)) throw new DomainError('worlds.worldCatalogsDiffer');
  const factories = data.factories.map(f => {
    const plan = parse(f.plan);
    if (plan.catalogVersion !== data.catalogVersion || plan.name !== f.name) throw new DomainError('worlds.factoryMismatch');
    const world = data.worlds.find(w => w.id === f.worldId);
    if (f.worldId !== null && !world) throw new DomainError('worlds.factoryWorldMissing');
    // Прежние ревизии мира не хранятся, поэтому содержимое старого снимка сверить не с чем: проверяется только, чей он и не из будущего ли.
    if (world ? plan.world?.id !== world.id || plan.world.revision > world.revision : plan.world !== undefined) throw new DomainError('worlds.snapshotMismatch');
    return { ...f, plan };
  });
  const workspace = { ...data, factories };
  validateWorkspaceSharedResources(workspace);
  return workspace;
}
export function validateWorkspaceCatalog(workspace: Workspace, catalog: Catalog) {
  if (workspace.catalogVersion !== catalog.version) throw new DomainError('worlds.workspaceCatalogVersion');
  workspace.worlds.forEach(w => validateWorldCatalog(w, catalog));
}
const changes = (before: string[], after: string[]) => ({ added: after.filter(id => !before.includes(id)), removed: before.filter(id => !after.includes(id)) });
export function previewWorldUpdate(workspace: Workspace, draft: World) {
  const before = workspace.worlds.find(w => w.id === draft.id);
  if (!before || before.revision !== draft.revision) throw new DomainError('worlds.worldChanged');
  if (before.catalogVersion !== draft.catalogVersion) throw new DomainError('worlds.catalogChange');
  const after = worldSchema.parse({ ...draft, revision: before.revision + 1 });
  const beforeNodes = before.resourceNodes ?? [], afterNodes = after.resourceNodes ?? [];
  return {
    before: structuredClone(before), after,
    recipes: changes(before.unlockedRecipeIds, after.unlockedRecipeIds),
    buildings: changes(before.unlockedBuildingIds, after.unlockedBuildingIds),
    milestones: changes(before.unlockedMilestoneIds, after.unlockedMilestoneIds),
    resources: {
      added: afterNodes.filter(node => !beforeNodes.some(previous => previous.id === node.id)),
      removed: beforeNodes.filter(node => !afterNodes.some(next => next.id === node.id)),
      changed: beforeNodes.flatMap(previous => {
        const next = afterNodes.find(node => node.id === previous.id);
        return next && JSON.stringify(previous) !== JSON.stringify(next) ? [{ before: previous, after: next }] : [];
      }),
    },
    factories: workspace.factories.filter(f => f.worldId === draft.id).map(f => ({ id: f.id, name: f.name })),
  };
}
export function applyWorldUpdate(workspace: Workspace, preview: ReturnType<typeof previewWorldUpdate>): Workspace {
  const current = workspace.worlds.find(w => w.id === preview.before.id);
  if (!current || JSON.stringify(current) !== JSON.stringify(preview.before)) throw new DomainError('worlds.previewStale');
  return parseWorkspace({ ...workspace, worlds: workspace.worlds.map(w => w.id === current.id ? structuredClone(preview.after) : w) });
}
// Импорт добавляет копии с новыми ID, поэтому коллизия не перезаписывает ни один существующий план.
export function mergeWorkspace(workspace: Workspace, imported: Workspace, newId: () => string): Workspace {
  if (workspace.catalogVersion !== imported.catalogVersion) throw new DomainError('worlds.workspaceCatalogsDiffer');
  const ids = new Map(imported.worlds.map(w => [w.id, newId()]));
  const nodeIds = new Map<string, string>();
  // Узел, удалённый из мира, может остаться в снимке отставшей фабрики: ему тоже нужен новый ID, один на мир.
  const nodeId = (worldId: string, id: string) => { const key = `${worldId}\u0000${id}`; if (!nodeIds.has(key)) nodeIds.set(key, newId()); return nodeIds.get(key)!; };
  const renamed = <T extends { id: string; resourceNodes?: { id: string }[] }>(world: T, worldId: string): T => ({ ...structuredClone(world), id: ids.get(worldId)!,
    ...(world.resourceNodes && { resourceNodes: world.resourceNodes.map(node => ({ ...node, id: nodeId(worldId, node.id) })) }) });
  const worlds = imported.worlds.map(w => renamed(w, w.id));
  const factories = imported.factories.map(f => {
    const world = worlds.find(w => w.id === ids.get(f.worldId ?? ''));
    const plan = structuredClone(f.plan);
    if (f.worldId !== null) {
      plan.sources = plan.sources.map(source => source.sharedNodeId ? { ...source, sharedNodeId: nodeId(f.worldId!, source.sharedNodeId) } : source);
      if (plan.world) plan.world = renamed(plan.world, f.worldId);
    }
    return createFactory(plan, newId(), world, f);
  });
  return parseWorkspace({ ...workspace, worlds: [...workspace.worlds, ...worlds], factories: [...workspace.factories, ...factories] });
}
