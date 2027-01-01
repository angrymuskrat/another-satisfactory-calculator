import type { Catalog, Plan, SharedResourceNode, Source, WorldSnapshot } from './types';
import { createDefaultPlan } from './defaults';
import { DomainError } from './messages';
import { extractorDisabled } from './extractors';
import { exceeds } from './sharedResources';
import { sameRecord } from './workspaceChanges';
import { snapshotWorld, worldSchema, type Factory, type Workspace, type World } from './worlds';

export const WELLS_MILESTONE = 'p2:resource-wells', AMPLIFIER_MILESTONE = 'p2:production-amplifier';
type Kinds = { recipes: string[]; buildings: string[]; milestones: string[] };
/** Что изменится в фабрике, если её снимок мира заменить на `to`. Пары ленты и трубы — «было, станет» в самой фабрике. */
export interface SnapshotDiff {
  added: Kinds;
  /** Только то, что фабрика включила или использует. */
  removed: Kinds;
  belt?: [string, string]; pipe?: [string, string];
  /** `false` — разгон закрыт, а фабрика им пользуется; `true` — разгон открылся. */
  overclock?: boolean;
  detachedNodes: SharedResourceNode[];
  /** Узел остался, но его лимит теперь меньше квоты фабрики: расчёт откажет, пока квоту не снизят. */
  overQuotaNodes: { node: SharedResourceNode; quota: number }[];
  /** Перечислять нечего: расчёт фабрики останется прежним. Перенос при этом может убрать из настроек то, что не работало. */
  empty: boolean;
  /** Снимок фабрики отличается от мира содержимым; номер ревизии и имя мира не считаются. */
  behind: boolean;
}

/** Номер ревизии растёт и при переименовании мира, поэтому отставание определяется содержимым. */
export function sameSnapshotContent(a: WorldSnapshot, b: WorldSnapshot): boolean {
  const content = ({ revision: _revision, ...rest }: WorldSnapshot) => rest;
  return sameRecord(content(a), content(b));
}
const usesOverclock = (plan: Plan) => plan.settings.clock > 100 || plan.sources.some(s => s.kind !== 'flow' && s.clock > 100)
  || plan.expansion !== 'rebuild' && !!plan.lines?.some(line => line.clock > 100);
const usesAmplifiers = (plan: Plan) => (plan.somersloopBudget ?? 0) > 0 || plan.expansion !== 'rebuild' && !!plan.lines?.some(line => line.somersloops > 0);
const usesWells = (plan: Plan) => plan.sources.some(s => s.kind === 'well');
const unique = <T>(values: T[]) => [...new Set(values)];

/** `from` — снимок, которым фабрика пользовалась: без него (фабрика без мира) ей было доступно всё. */
function reconcile(catalog: Catalog, plan: Plan, from: WorldSnapshot | undefined, to: WorldSnapshot, mode: 'update' | 'move'): { plan: Plan; diff: SnapshotDiff } {
  const had = (list: string[] | undefined, id: string) => !list || list.includes(id);
  const opened = (before: string[] | undefined, after: string[]) => mode === 'update' && before ? after.filter(id => !before.includes(id)) : [];
  const closed = (used: string[], before: string[] | undefined, after: string[]) => unique(used).filter(id => had(before, id) && !after.includes(id));
  const added: Kinds = {
    recipes: opened(from?.unlockedRecipeIds, to.unlockedRecipeIds),
    buildings: opened(from?.unlockedBuildingIds, to.unlockedBuildingIds).filter(id => !plan.settings.disabledExtractorIds?.includes(id)),
    milestones: opened(from?.unlockedMilestoneIds, to.unlockedMilestoneIds),
  };
  const removed: Kinds = {
    recipes: closed(plan.settings.enabledRecipeIds, from?.unlockedRecipeIds, to.unlockedRecipeIds),
    buildings: closed([...plan.settings.enabledBuildingIds, ...plan.sources.flatMap(s => s.kind === 'node' && !extractorDisabled(plan.settings, s) ? [s.minerId] : [])], from?.unlockedBuildingIds, to.unlockedBuildingIds),
    milestones: closed([...(usesWells(plan) ? [WELLS_MILESTONE] : []), ...(usesAmplifiers(plan) ? [AMPLIFIER_MILESTONE] : [])], from?.unlockedMilestoneIds, to.unlockedMilestoneIds),
  };
  const transport = (kind: 'belts' | 'pipes', local: string, limit: string | undefined, next: string): { id: string; change?: [string, string] } => {
    const rate = (id: string) => { const found = catalog[kind].find(t => t.id === id); if (!found) throw new DomainError('availability.transportMissing'); return found.rate; };
    const lower = (a: string, b: string) => rate(a) <= rate(b) ? a : b;
    const effective = limit === undefined ? local : lower(local, limit);
    // За миром следует только лента, стоявшая ровно на его пределе. Выбранная ниже или выше предела — решение фабрики:
    // при обновлении настройка выше предела остаётся, при переносе опускается до работавшей, иначе она бы заработала.
    const setting = mode === 'move' ? lower(effective, next) : limit === undefined || rate(local) < rate(limit) ? lower(local, next) : rate(local) === rate(limit) ? next : local;
    const after = lower(setting, next);
    return { id: setting, ...(after !== effective && { change: [effective, after] }) };
  };
  const belt = transport('belts', plan.settings.beltId, from?.beltId, to.beltId), pipe = transport('pipes', plan.settings.pipeId, from?.pipeId, to.pipeId);
  const overclock = !to.overclockUnlocked && (from?.overclockUnlocked ?? true) && usesOverclock(plan) ? false
    : mode === 'update' && to.overclockUnlocked && from && !from.overclockUnlocked ? true : undefined;
  const kept = (source: Source) => mode === 'update' && !!to.resourceNodes?.some(node => node.id === source.sharedNodeId && node.itemId === source.itemId);
  const detached = plan.sources.filter(source => source.sharedNodeId && !kept(source));
  const detachedNodes = unique(detached.map(source => source.sharedNodeId!)).flatMap(id => from?.resourceNodes?.filter(node => node.id === id) ?? []);
  const quotas = new Map<string, number>();
  for (const source of plan.sources) if (source.sharedNodeId && !detached.includes(source)) quotas.set(source.sharedNodeId, (quotas.get(source.sharedNodeId) ?? 0) + (source.limit ?? 0));
  const overQuotaNodes = [...quotas].flatMap(([id, quota]) => { const node = to.resourceNodes?.find(candidate => candidate.id === id); return node && exceeds(quota, node.limit) ? [{ node, quota }] : []; });
  const production = new Set(catalog.buildings.map(b => b.id));
  // При переносе закрытое прежним снимком не должно заработать только оттого, что в целевом мире оно открыто.
  const worked = (before: string[] | undefined, id: string) => mode === 'update' || had(before, id);
  const idleMiners = mode === 'move' ? unique(plan.sources.flatMap(s => s.kind === 'node' && !had(from?.unlockedBuildingIds, s.minerId) && to.unlockedBuildingIds.includes(s.minerId) ? [s.minerId] : [])) : [];
  const next: Plan = { ...structuredClone(plan), world: structuredClone(to),
    sources: plan.sources.map(source => { if (!detached.includes(source)) return structuredClone(source); const { sharedNodeId: _node, ...flow } = structuredClone(source); return flow; }),
    settings: { ...structuredClone(plan.settings),
      enabledRecipeIds: unique([...plan.settings.enabledRecipeIds, ...added.recipes]).filter(id => !removed.recipes.includes(id) && worked(from?.unlockedRecipeIds, id)),
      enabledBuildingIds: unique([...plan.settings.enabledBuildingIds, ...added.buildings.filter(id => production.has(id))]).filter(id => !removed.buildings.includes(id) && worked(from?.unlockedBuildingIds, id)),
      ...(idleMiners.length && { disabledExtractorIds: unique([...plan.settings.disabledExtractorIds ?? [], ...idleMiners]) }),
      beltId: belt.id, pipeId: pipe.id },
  };
  return { plan: next, diff: { added, removed, ...(belt.change && { belt: belt.change }), ...(pipe.change && { pipe: pipe.change }), ...(overclock !== undefined && { overclock }), detachedNodes, overQuotaNodes,
    empty: ![...Object.values(added), ...Object.values(removed), detachedNodes, overQuotaNodes].some(list => list.length) && !belt.change && !pipe.change && overclock === undefined,
    behind: mode === 'move' || !from || !sameSnapshotContent(from, to) } };
}

const needsRecalculation = (diff: SnapshotDiff) => !!(diff.added.recipes.length || diff.added.buildings.length || diff.removed.recipes.length || diff.removed.buildings.length
  || diff.belt || diff.pipe || diff.detachedNodes.length || diff.overQuotaNodes.length);
const reconciled = (factory: Factory, world: World, { plan, diff }: ReturnType<typeof reconcile>) =>
  ({ factory: { ...factory, worldId: world.id, plan, ...(needsRecalculation(diff) && { recalculate: true as const }) }, diff });
function ownSnapshot(factory: Factory, world: World): WorldSnapshot {
  if (factory.worldId !== world.id || factory.plan.world?.id !== world.id) throw new DomainError('worlds.snapshotMismatch');
  return factory.plan.world;
}

/** Включено ровно то, что открыто в мире: дальше набор фабрики меняется только в ней. */
export function newFactoryPlan(catalog: Catalog, world: World, name: string): Plan {
  const plan = createDefaultPlan(catalog, name);
  return { ...plan, world: snapshotWorld(world), settings: { ...plan.settings,
    enabledRecipeIds: [...world.unlockedRecipeIds], enabledBuildingIds: world.unlockedBuildingIds.filter(id => catalog.buildings.some(b => b.id === id)),
    beltId: world.beltId, pipeId: world.pipeId } };
}

export function factoryLag(catalog: Catalog, factory: Factory, world: World): SnapshotDiff {
  return reconcile(catalog, factory.plan, ownSnapshot(factory, world), snapshotWorld(world), 'update').diff;
}

/** Новое в мире включается, выключенное в фабрике остаётся выключенным, закрытое выключается. Частоты не меняются. */
export function prepareFactoryUpdate(catalog: Catalog, factory: Factory, world: World): { factory: Factory; diff: SnapshotDiff } {
  return reconciled(factory, world, reconcile(catalog, factory.plan, ownSnapshot(factory, world), snapshotWorld(world), 'update'));
}

/** Открытое в целевом мире сверх работавшего в фабрике само не включается; общие узлы прежнего мира становятся обычными потоками. */
export function prepareFactoryMove(catalog: Catalog, factory: Factory, target: World): { factory: Factory; diff: SnapshotDiff } {
  return reconciled(factory, target, reconcile(catalog, factory.plan, factory.plan.world, snapshotWorld(target), 'move'));
}

/** Мир, в котором открыто всё, чем пользуется хотя бы одна из фабрик: перенос в него не меняет ни один расчёт. */
export function prepareDefaultWorld(catalog: Catalog, factories: Factory[], id: string, name: string): { world: World; factories: Factory[] } {
  const plans = factories.map(f => f.plan);
  const best = (kind: 'belts' | 'pipes', ids: string[]) => catalog[kind].filter(t => ids.includes(t.id)).sort((a, b) => b.rate - a.rate)[0]?.id ?? catalog[kind][0].id;
  const world = worldSchema.parse({ id, name, catalogVersion: catalog.version, revision: 1,
    unlockedRecipeIds: unique(plans.flatMap(p => p.settings.enabledRecipeIds)),
    unlockedBuildingIds: unique([...plans.flatMap(p => p.settings.enabledBuildingIds),
      ...catalog.miners.map(m => m.id).filter(miner => plans.some(p => !p.settings.disabledExtractorIds?.includes(miner)))]),
    unlockedMilestoneIds: unique([...plans.flatMap(p => p.recipeProgress?.unlockIds ?? []),
      ...(plans.some(usesWells) ? [WELLS_MILESTONE] : []), ...(plans.some(usesAmplifiers) ? [AMPLIFIER_MILESTONE] : [])]),
    beltId: best('belts', plans.map(p => p.settings.beltId)), pipeId: best('pipes', plans.map(p => p.settings.pipeId)),
    overclockUnlocked: plans.some(usesOverclock),
  });
  return { world, factories: factories.map(f => ({ ...f, worldId: id, plan: { ...structuredClone(f.plan), world: snapshotWorld(world) } })) };
}

/** Лимиты берутся из текущего мира, а не из снимков: узел общий для всех фабрик. Удалённый из мира узел имеет лимит 0. */
export function sharedQuotaExcess(workspace: Workspace): { worldId: string; node: SharedResourceNode; allocated: number; factoryIds: string[] }[] {
  return workspace.worlds.flatMap(world => {
    const uses = new Map<string, { allocated: number; factoryIds: string[]; known?: SharedResourceNode }>();
    for (const factory of workspace.factories) {
      if (factory.worldId !== world.id) continue;
      for (const source of factory.plan.sources) {
        if (!source.sharedNodeId || !source.limit) continue;
        const use = uses.get(source.sharedNodeId) ?? { allocated: 0, factoryIds: [] };
        use.allocated += source.limit;
        if (!use.factoryIds.includes(factory.id)) use.factoryIds.push(factory.id);
        use.known ??= factory.plan.world?.resourceNodes?.find(node => node.id === source.sharedNodeId);
        uses.set(source.sharedNodeId, use);
      }
    }
    return [...uses].flatMap(([nodeId, { allocated, factoryIds, known }]) => {
      const node = world.resourceNodes?.find(candidate => candidate.id === nodeId) ?? (known && { ...known, limit: 0 });
      return node && exceeds(allocated, node.limit) ? [{ worldId: world.id, node, allocated, factoryIds }] : [];
    });
  });
}
