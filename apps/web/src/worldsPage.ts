import type { Catalog, Plan } from '../../../packages/domain/types';
import type { SnapshotDiff } from '../../../packages/domain/factoryWorld';
import type { World } from '../../../packages/domain/worlds';
import type { SaveState } from './factoryAutosave';
import type { Messages } from './i18n';
import { formatNumber } from './i18n/format';
import { gameName } from './i18n/gameNames';

type Share = [opened: number, total: number];
export function worldFacts(catalog: Catalog, world: World): { recipes: Share; alternates: Share; buildings: Share; beltId: string; pipeId: string; overclock: boolean; nodes: number } {
  const opened = new Set(world.unlockedRecipeIds), built = new Set(world.unlockedBuildingIds);
  const alternates = catalog.recipes.filter(recipe => recipe.alternate);
  const buildings = [...catalog.buildings, ...catalog.miners];
  return {
    recipes: [catalog.recipes.filter(recipe => opened.has(recipe.id)).length, catalog.recipes.length],
    alternates: [alternates.filter(recipe => opened.has(recipe.id)).length, alternates.length],
    buildings: [buildings.filter(building => built.has(building.id)).length, buildings.length],
    beltId: world.beltId, pipeId: world.pipeId, overclock: world.overclockUnlocked, nodes: world.resourceNodes?.length ?? 0,
  };
}

/** `null` — время в хранилище не читается как дата: гость мог получить его из повреждённой записи браузера. */
export function savedWhen(at: string, now: Date, tag: string, t: Messages): string | null {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return t.worlds.today(time);
  return `${date.toLocaleDateString(tag, { day: 'numeric', month: 'long', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' })}, ${time}`;
}

/** `state` есть только у открытой фабрики: её состояние знает автосохранение, а не время записи в хранилище. */
export function factorySaved({ state, at, account, now, tag, t }: { state?: SaveState; at: string | null; account: boolean; now: Date; tag: string; t: Messages }): { text: string; bad: boolean } {
  if (state?.kind === 'saving') return { text: t.worlds.savingShort, bad: false };
  if (state?.kind === 'conflict') return { text: t.worlds.changedElsewhereShort, bad: true };
  if (state?.kind === 'failed' || state?.kind === 'invalid') return { text: t.worlds.notSavedShort, bad: true };
  const known = (state?.kind === 'saved' ? state.at : null) ?? at, when = known && savedWhen(known, now, tag, t);
  return { text: when ? t.worlds.savedWhen(when) : t.saveStatus.saved(account ? t.saveStatus.inAccount : t.saveStatus.inBrowser), bad: false };
}

export function lagText(diff: SnapshotDiff, t: Messages): string | null {
  if (!diff.behind) return null;
  const count = (kinds: SnapshotDiff['added']) => kinds.recipes.length + kinds.buildings.length + kinds.milestones.length;
  return t.worlds.lag(count(diff.added), count(diff.removed));
}

export function goalSummary(catalog: Catalog, plan: Plan, t: Messages): string {
  if (!plan.targets.length) return t.worlds.goalNone;
  return plan.targets.map(target => {
    const item = catalog.items.find(candidate => candidate.id === target.itemId);
    return `${item ? gameName('item', item.id, item.name) : target.itemId}, ${plan.mode === 'target' ? t.worlds.perMinute(formatNumber(target.rate)) : t.worlds.goalMax}`;
  }).join('; ');
}
