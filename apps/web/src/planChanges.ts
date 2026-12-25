import { sourceCapacity } from '../../../packages/domain/sourceCapacity';
import { sourceLabel } from '../../../packages/domain/sourceLabel';
import type { Catalog, Plan, Source } from '../../../packages/domain/types';
import { format } from './controls';
import type { Messages } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { canonicalJson } from './reportCache';

/** Необязательное поле может отсутствовать или хранить null, false или пустую строку: для игрока это одна и та же настройка. */
function withoutEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEmpty);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined && field !== null && field !== false && field !== '').map(([key, field]) => [key, withoutEmpty(field)]));
}
const same = (a: unknown, b: unknown) => canonicalJson(withoutEmpty(a)) === canonicalJson(withoutEmpty(b));
const missingFrom = (ids: string[], other: string[]) => { const known = new Set(other); return ids.filter(id => !known.has(id)); };
const reordered = (a: string[], b: string[]) => a.filter(id => b.includes(id)).join('\n') !== b.filter(id => a.includes(id)).join('\n');

function unnamedSettings({ name, targets, sources, settings, batch, ...rest }: Plan, named: Set<string>) {
  const { enabledRecipeIds, enabledBuildingIds, beltId, pipeId, clock, disabledExtractorIds, ...other } = settings;
  return { ...rest, settings: other, batch: batch && { ...batch, items: batch.items.map(row => named.has(row.itemId) ? { itemId: row.itemId } : row) } };
}

/** Плашка показывает только первые отличия, поэтому самые важные идут первыми. */
export function planChanges(catalog: Catalog, before: Plan, after: Plan, t: Messages): string[] {
  const text = t.planChanges;
  const changes: string[] = [];
  const sourceName = (plan: Plan, source: Source) => renderMessage(sourceLabel(catalog, plan, source.id, source.itemId), t);
  const sourceLimit = (plan: Plan, source: Source) => {
    const limit = source.kind === 'flow' ? source.limit : sourceCapacity(catalog, plan, source).limit;
    return limit === null ? text.noLimit : format(limit, 6);
  };
  for (const source of after.sources) {
    const old = before.sources.find(s => s.id === source.id);
    if (!old) { changes.push(text.sourceAdded(sourceName(after, source))); continue; }
    if (same(old, source)) continue;
    const name = sourceName(after, source);
    const from = sourceLimit(before, old), to = sourceLimit(after, source);
    changes.push(old.itemId !== source.itemId ? text.sourceReplaced(sourceName(before, old), name) : from !== to ? text.sourceLimit(name, from, to) : text.sourceChanged(name));
  }
  for (const source of before.sources) if (!after.sources.some(s => s.id === source.id)) changes.push(text.sourceRemoved(sourceName(before, source)));

  const itemName = (id: string) => gameName('item', id, catalog.items.find(i => i.id === id)?.name ?? id);
  for (const target of after.targets) {
    const old = before.targets.find(x => x.itemId === target.itemId);
    if (!old) { changes.push(text.targetAdded(itemName(target.itemId))); continue; }
    if (same(old, target)) continue;
    const from = format(old.rate, 6), to = format(target.rate, 6);
    changes.push(from !== to ? text.targetRate(itemName(target.itemId), from, to) : text.targetChanged(itemName(target.itemId)));
  }
  for (const target of before.targets) if (!after.targets.some(x => x.itemId === target.itemId)) changes.push(text.targetRemoved(itemName(target.itemId)));

  const batchItems = new Set<string>();
  for (const row of after.batch?.items ?? []) {
    const old = before.batch?.items.find(x => x.itemId === row.itemId);
    if (!old) continue;
    batchItems.add(row.itemId);
    if (same(old, row)) continue;
    const name = itemName(row.itemId);
    const required = [format(old.required, 6), format(row.required, 6)] as const, stock = [format(old.stock, 6), format(row.stock, 6)] as const;
    if (required[0] !== required[1]) changes.push(text.batchRequired(name, ...required));
    if (stock[0] !== stock[1]) changes.push(text.batchStock(name, ...stock));
    if (required[0] === required[1] && stock[0] === stock[1]) changes.push(text.batchChanged(name));
  }

  const was = before.settings, now = after.settings;
  const switched = (old: string[] = [], current: string[] = []) => ({ added: missingFrom(current, old).length, removed: missingFrom(old, current).length });
  const recipes = switched(was.enabledRecipeIds, now.enabledRecipeIds), buildings = switched(was.enabledBuildingIds, now.enabledBuildingIds);
  const disabledExtractors = switched(was.disabledExtractorIds, now.disabledExtractorIds);
  for (const [phrase, on, off] of [[text.recipes, recipes.added, recipes.removed],
    [text.buildings, buildings.added + disabledExtractors.removed, buildings.removed + disabledExtractors.added]] as const) if (on || off) changes.push(phrase(on, off));
  for (const [kind, list, old, current] of [['belt', catalog.belts, was.beltId, now.beltId], ['pipe', catalog.pipes, was.pipeId, now.pipeId]] as const) {
    const name = (id: string) => gameName(kind, id, list.find(x => x.id === id)?.name ?? id);
    if (old !== current) changes.push(text.transport(name(old), name(current)));
  }
  if (was.clock !== now.clock) changes.push(text.clock(format(was.clock, 6), format(now.clock, 6)));
  if (before.name !== after.name) changes.push(text.planName);
  if (!same(unnamedSettings(before, batchItems), unnamedSettings(after, batchItems))
    || reordered(before.targets.map(x => x.itemId), after.targets.map(x => x.itemId))
    || reordered(before.sources.map(s => s.id), after.sources.map(s => s.id))) changes.push(text.other);
  return changes;
}
