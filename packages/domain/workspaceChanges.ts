import type { Factory, Workspace, World } from './worlds';

/** `base` — ревизия записи, от которой сделана правка; 0 — записи ещё нет. */
export interface WorkspaceChanges {
  worlds: { base: number; world: World }[];
  factories: { base: number; factory: Factory }[];
  removedWorlds: { id: string; base: number }[];
  removedFactories: { id: string; base: number }[];
  locale?: string;
}
export type RecordRevisions = { worlds: Record<string, number>; factories: Record<string, number> };
/** Время последней записи; `null` — запись ещё не сохранялась отдельно. */
export type RecordTimes = { worlds: Record<string, string | null>; factories: Record<string, string | null> };

const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, canonical(v)])) : value;
export const sameRecord = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function diffRecords<T extends { id: string }>(before: T[], after: T[], revisions: Record<string, number>) {
  const previous = new Map(before.map(record => [record.id, record]));
  const kept = new Set(after.map(record => record.id));
  return {
    changed: after.flatMap(record => {
      const old = previous.get(record.id);
      return old && sameRecord(old, record) ? [] : [{ base: old ? revisions[record.id] ?? 0 : 0, record }];
    }),
    removed: before.filter(record => !kept.has(record.id)).map(record => ({ id: record.id, base: revisions[record.id] ?? 0 })),
  };
}

/** Порядок существующих записей не сравнивается: новые записи всегда добавляются в конец. */
export function diffWorkspace(before: Workspace, after: Workspace, revisions: RecordRevisions): WorkspaceChanges {
  const worlds = diffRecords(before.worlds, after.worlds, revisions.worlds);
  const factories = diffRecords(before.factories, after.factories, revisions.factories);
  return {
    worlds: worlds.changed.map(({ base, record }) => ({ base, world: record })),
    factories: factories.changed.map(({ base, record }) => ({ base, factory: record })),
    removedWorlds: worlds.removed, removedFactories: factories.removed,
    ...(after.locale !== undefined && after.locale !== before.locale && { locale: after.locale }),
  };
}

function applyRecords<T extends { id: string }>(current: T[], changed: T[], removed: { id: string }[]): T[] {
  const next = new Map(changed.map(record => [record.id, record]));
  const gone = new Set(removed.map(record => record.id));
  const known = new Set(current.map(record => record.id));
  return [...current.filter(record => !gone.has(record.id)).map(record => next.get(record.id) ?? record),
    ...changed.filter(record => !known.has(record.id))];
}

export function applyChanges(current: Workspace, changes: WorkspaceChanges): Workspace {
  return { ...current,
    worlds: applyRecords(current.worlds, changes.worlds.map(c => c.world), changes.removedWorlds),
    factories: applyRecords(current.factories, changes.factories.map(c => c.factory), changes.removedFactories),
    ...(changes.locale !== undefined && { locale: changes.locale }),
  };
}
