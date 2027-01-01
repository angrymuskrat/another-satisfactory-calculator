import type { DatabaseSync } from 'node:sqlite';
import { applyChanges, sameRecord, type RecordRevisions, type RecordTimes, type WorkspaceChanges } from '../../packages/domain/workspaceChanges';
import { emptyWorkspace, type Factory, type Workspace, type World } from '../../packages/domain/worlds';

export interface StoredWorkspace { workspace: Workspace; revisions: RecordRevisions; savedAt: RecordTimes }
export type WriteResult = { kind: 'saved'; revisions: RecordRevisions; savedAt: RecordTimes } | { kind: 'conflict'; ids: string[] };

type Kind = 'world' | 'factory';
interface RecordRow { kind: Kind; id: string; revision: number; updated_at: string | null; data: string }
const LISTS = { world: 'worlds', factory: 'factories' } as const;

/** Строка настроек есть только у разложенного пространства; до раскладки действует единая запись `workspaces`. */
const settingsOf = (db: DatabaseSync, ownerId: string) =>
  db.prepare('SELECT locale FROM workspace_settings WHERE user_id = ?').get(ownerId) as { locale: string | null } | undefined;
const singleOf = (db: DatabaseSync, ownerId: string) =>
  db.prepare('SELECT data FROM workspaces WHERE user_id = ?').get(ownerId) as { data: string } | undefined;
export const isLaidOut = (db: DatabaseSync, ownerId: string) => settingsOf(db, ownerId) !== undefined;

/** `catalogVersion` нужен только пространству без единой записи: у остальных версия берётся из них самих. */
export function readWorkspace(db: DatabaseSync, ownerId: string, catalogVersion: string): StoredWorkspace {
  const settings = settingsOf(db, ownerId);
  if (!settings) {
    const row = singleOf(db, ownerId);
    const workspace = row ? JSON.parse(row.data) as Workspace : emptyWorkspace(catalogVersion);
    const all = <T>(value: T) => ({
      worlds: Object.fromEntries(workspace.worlds.map(w => [w.id, value])), factories: Object.fromEntries(workspace.factories.map(f => [f.id, value])),
    });
    return { workspace, revisions: all(1), savedAt: all(null) };
  }
  const rows = db.prepare('SELECT kind, id, revision, updated_at, data FROM workspace_records WHERE user_id = ? ORDER BY position, id').all(ownerId) as unknown as RecordRow[];
  const worlds: World[] = [], factories: Factory[] = [];
  const revisions: RecordRevisions = { worlds: {}, factories: {} }, savedAt: RecordTimes = { worlds: {}, factories: {} };
  for (const row of rows) {
    if (row.kind === 'world') worlds.push(JSON.parse(row.data)); else factories.push(JSON.parse(row.data));
    revisions[LISTS[row.kind]][row.id] = row.revision;
    savedAt[LISTS[row.kind]][row.id] = row.updated_at;
  }
  return { revisions, savedAt, workspace: {
    schemaVersion: 1, catalogVersion: worlds[0]?.catalogVersion ?? factories[0]?.plan.catalogVersion ?? catalogVersion,
    worlds, factories, ...(settings.locale !== null && { locale: settings.locale }),
  } };
}

function layOut(db: DatabaseSync, ownerId: string) {
  const row = singleOf(db, ownerId);
  const workspace = row ? JSON.parse(row.data) as Workspace : null;
  db.prepare('INSERT INTO workspace_settings (user_id, locale) VALUES (?, ?)').run(ownerId, workspace?.locale ?? null);
  const insert = db.prepare('INSERT INTO workspace_records (user_id, kind, id, position, revision, updated_at, data) VALUES (?, ?, ?, ?, 1, NULL, ?)');
  workspace?.worlds.forEach((world, position) => insert.run(ownerId, 'world', world.id, position, JSON.stringify(world)));
  workspace?.factories.forEach((factory, position) => insert.run(ownerId, 'factory', factory.id, position, JSON.stringify(factory)));
}

/**
 * Набор применяется целиком или никак. Единая запись раскладывается в той же транзакции и остаётся нетронутой.
 * `check` бросает исключение, если итоговое пространство недопустимо; записывается то, что он вернул.
 */
export function writeChanges(db: DatabaseSync, ownerId: string, changes: WorkspaceChanges,
  options: { now: string; catalogVersion: string; check: (workspace: Workspace) => Workspace }): WriteResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!isLaidOut(db, ownerId)) layOut(db, ownerId);
    const stored = readWorkspace(db, ownerId, options.catalogVersion);
    const conflicts: string[] = [];
    const result = { revisions: { worlds: {}, factories: {} } as RecordRevisions, savedAt: { worlds: {}, factories: {} } as RecordTimes };
    const pending: WorkspaceChanges = { worlds: [], factories: [], removedWorlds: [], removedFactories: [], ...(changes.locale !== undefined && { locale: changes.locale }) };
    // Запись могла пройти, а ответ — потеряться: повтор с теми же данными не должен выглядеть чужой правкой.
    const settle = <T extends { id: string }>(kind: Kind, current: T[], incoming: { base: number; record: T }[], removed: { id: string; base: number }[]) => {
      const list = LISTS[kind], byId = new Map(current.map(record => [record.id, record]));
      const keep: { base: number; record: T }[] = [];
      for (const change of incoming) {
        const saved = byId.get(change.record.id), revision = stored.revisions[list][change.record.id] ?? 0;
        if (revision === change.base) keep.push(change);
        else if (saved && sameRecord(saved, change.record)) { result.revisions[list][saved.id] = revision; result.savedAt[list][saved.id] = stored.savedAt[list][saved.id]; }
        else conflicts.push(change.record.id);
      }
      const gone = removed.filter(record => {
        if (!byId.has(record.id)) return false;
        if (stored.revisions[list][record.id] !== record.base) conflicts.push(record.id);
        return true;
      });
      return { keep, gone };
    };
    const worlds = settle('world', stored.workspace.worlds, changes.worlds.map(c => ({ base: c.base, record: c.world })), changes.removedWorlds);
    const factories = settle('factory', stored.workspace.factories, changes.factories.map(c => ({ base: c.base, record: c.factory })), changes.removedFactories);
    if (conflicts.length) { db.exec('ROLLBACK'); return { kind: 'conflict', ids: conflicts }; }
    pending.worlds = worlds.keep.map(c => ({ base: c.base, world: c.record }));
    pending.factories = factories.keep.map(c => ({ base: c.base, factory: c.record }));
    pending.removedWorlds = worlds.gone; pending.removedFactories = factories.gone;
    const next = options.check(applyChanges(stored.workspace, pending));
    const upsert = db.prepare(`INSERT INTO workspace_records (user_id, kind, id, position, revision, updated_at, data)
      VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM workspace_records WHERE user_id = ? AND kind = ?), 1, ?, ?)
      ON CONFLICT(user_id, kind, id) DO UPDATE SET revision = revision + 1, updated_at = excluded.updated_at, data = excluded.data
      RETURNING revision`);
    const remove = db.prepare('DELETE FROM workspace_records WHERE user_id = ? AND kind = ? AND id = ?');
    const store = (kind: Kind, ids: string[], records: { id: string }[], removed: { id: string }[]) => {
      for (const id of ids) {
        const row = upsert.get(ownerId, kind, id, ownerId, kind, options.now, JSON.stringify(records.find(record => record.id === id))) as { revision: number };
        result.revisions[LISTS[kind]][id] = row.revision;
        result.savedAt[LISTS[kind]][id] = options.now;
      }
      for (const record of removed) remove.run(ownerId, kind, record.id);
    };
    store('world', pending.worlds.map(c => c.world.id), next.worlds, pending.removedWorlds);
    store('factory', pending.factories.map(c => c.factory.id), next.factories, pending.removedFactories);
    if (changes.locale !== undefined) db.prepare('UPDATE workspace_settings SET locale = ? WHERE user_id = ?').run(next.locale ?? null, ownerId);
    db.exec('COMMIT');
    return { kind: 'saved', ...result };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
