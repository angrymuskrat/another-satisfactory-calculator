import { afterEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../apps/api/db';
import { removeLegacyPlans } from '../apps/api/legacyPlans';
import { readWorkspace, writeChanges } from '../apps/api/workspaceStore';
import { checkWorkspace as check } from '../apps/api/worlds';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog, Plan } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace, parseWorkspace, type Workspace } from '../packages/domain/worlds';
import { diffWorkspace, type WorkspaceChanges } from '../packages/domain/workspaceChanges';
import { sharedQuotaExcess } from '../packages/domain/factoryWorld';

const catalog = catalogJson as Catalog;
const plan = createDefaultPlan(catalog);
const OWNER = 'alice', OTHER = 'bob';
function fixture(): Workspace {
  const world = createWorld(catalog, 'Мир', 'world-1', plan);
  return { ...emptyWorkspace(catalog.version), worlds: [world], factories: [
    createFactory({ ...plan, name: 'Сталь' }, 'steel', world),
    createFactory({ ...plan, name: 'Медь' }, 'copper', world),
    createFactory({ ...plan, name: 'Без мира' }, 'loose'),
  ] };
}
function withOld(): Workspace {
  const old = structuredClone(plan); old.settings.objective = 'resources'; old.name = 'Старая цель';
  const workspace = fixture();
  workspace.factories.splice(1, 0, createFactory(old, 'old', workspace.worlds[0]));
  return workspace;
}
const renamed = (workspace: Workspace, id: string, name: string): Workspace => ({ ...workspace,
  factories: workspace.factories.map(f => f.id === id ? { ...f, name, plan: { ...f.plan, name } } : f) });

let db: DatabaseSync;
afterEach(() => db?.close());
function database(single?: unknown) {
  db = openDatabase(':memory:');
  for (const id of [OWNER, OTHER]) db.prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(id, id, 'x', '2026-12-01');
  if (single !== undefined) db.prepare('INSERT INTO workspaces (user_id, revision, data) VALUES (?, 5, ?)').run(OWNER, JSON.stringify(single));
  return db;
}
const read = (owner = OWNER) => readWorkspace(db, owner, catalog.version);
const write = (changes: WorkspaceChanges, now = '2026-12-28T10:00:00.000Z', owner = OWNER) => writeChanges(db, owner, changes, { now, catalogVersion: catalog.version, check });
const change = (after: Workspace, owner = OWNER) => { const stored = read(owner); return diffWorkspace(stored.workspace, after, stored.revisions); };
const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n;
const singleRow = () => db.prepare('SELECT revision, data FROM workspaces WHERE user_id = ?').get(OWNER);

describe('чтение рабочего пространства', () => {
  it('без записей отдаёт пустое пространство текущего каталога', () => {
    database();
    expect(read()).toEqual({ workspace: emptyWorkspace(catalog.version), revisions: { worlds: {}, factories: {} }, savedAt: { worlds: {}, factories: {} } });
  });
  it('неразложенная запись читается как прежде: ревизии 1, времени нет, база не меняется', () => {
    const workspace = { ...fixture(), locale: 'en' };
    database(workspace);
    const before = singleRow();
    expect(read()).toEqual({ workspace,
      revisions: { worlds: { 'world-1': 1 }, factories: { steel: 1, copper: 1, loose: 1 } },
      savedAt: { worlds: { 'world-1': null }, factories: { steel: null, copper: null, loose: null } } });
    expect(singleRow()).toEqual(before);
    expect(count('workspace_records')).toBe(0);
    expect(count('workspace_settings')).toBe(0);
  });
});

describe('раскладка единой записи', () => {
  it('первое изменение раскладывает всё, сохраняет порядок и не трогает прежнюю строку', () => {
    const workspace = { ...fixture(), locale: 'en' };
    database(workspace);
    const before = singleRow();
    const after = renamed(workspace, 'copper', 'Медь 2');
    expect(write(change(after))).toEqual({ kind: 'saved',
      revisions: { worlds: {}, factories: { copper: 2 } }, savedAt: { worlds: {}, factories: { copper: '2026-12-28T10:00:00.000Z' } } });
    expect(singleRow()).toEqual(before);
    const stored = read();
    expect(stored.workspace).toEqual(parseWorkspace(after));
    expect(stored.workspace.factories.map(f => f.id)).toEqual(['steel', 'copper', 'loose']);
    expect(stored.revisions).toEqual({ worlds: { 'world-1': 1 }, factories: { steel: 1, copper: 2, loose: 1 } });
    expect(stored.savedAt).toEqual({ worlds: { 'world-1': null }, factories: { steel: null, copper: '2026-12-28T10:00:00.000Z', loose: null } });
  });
  it('сохраняет фабрики без мира и язык', () => {
    const workspace = { ...fixture(), locale: 'de' };
    database(workspace);
    expect(write(change({ ...workspace, locale: 'en' })).kind).toBe('saved');
    expect(read().workspace).toEqual({ ...workspace, locale: 'en' });
  });
  it('запись с планом прежней цели не раскладывается, пока его не уберёт очистка', () => {
    const workspace = withOld();
    database(workspace);
    const before = singleRow();
    expect(() => write({ worlds: [], factories: [], removedWorlds: [], removedFactories: [], locale: 'en' })).toThrow();
    expect(count('workspace_settings')).toBe(0);
    expect(singleRow()).toEqual(before);
    expect(removeLegacyPlans(db, OWNER)).toBe(1);
    expect(write(change({ ...read().workspace, locale: 'en' })).kind).toBe('saved');
    expect(read().workspace.factories.map(f => f.id)).toEqual(['steel', 'copper', 'loose']);
  });
  it('сбой посреди раскладки откатывает её целиком', () => {
    const broken = fixture();
    broken.factories.push(structuredClone(broken.factories[0]));
    database(broken);
    const before = singleRow();
    expect(() => write({ worlds: [], factories: [], removedWorlds: [], removedFactories: [], locale: 'en' })).toThrow();
    expect(count('workspace_records')).toBe(0);
    expect(count('workspace_settings')).toBe(0);
    expect(singleRow()).toEqual(before);
    expect(read().workspace).toEqual(broken);
  });
  it('отклонённое первое изменение не оставляет раскладку', () => {
    const workspace = fixture();
    database(workspace);
    expect(() => write(change({ ...workspace, worlds: [] }))).toThrow();
    expect(count('workspace_settings')).toBe(0);
    expect(read().workspace).toEqual(workspace);
  });
  it('версия схемы базы остаётся 2', () => {
    database(fixture());
    write(change(renamed(fixture(), 'steel', 'Сталь 2')));
    expect(db.prepare('PRAGMA user_version').get()!.user_version).toBe(2);
  });
});

describe('запись изменений', () => {
  it('пустое пространство: создание мира и фабрики, затем чтение', () => {
    database();
    const workspace = fixture();
    expect(write(change(workspace))).toEqual({ kind: 'saved',
      revisions: { worlds: { 'world-1': 1 }, factories: { steel: 1, copper: 1, loose: 1 } },
      savedAt: { worlds: { 'world-1': '2026-12-28T10:00:00.000Z' }, factories: { steel: '2026-12-28T10:00:00.000Z', copper: '2026-12-28T10:00:00.000Z', loose: '2026-12-28T10:00:00.000Z' } } });
    expect(read().workspace).toEqual(workspace);
    expect(read(OTHER).workspace).toEqual(emptyWorkspace(catalog.version));
  });
  it('запись одной фабрики не меняет ревизии и время остальных', () => {
    database();
    write(change(fixture()), '2026-12-28T09:00:00.000Z');
    write(change(renamed(fixture(), 'steel', 'Сталь 2')), '2026-12-28T10:00:00.000Z');
    const stored = read();
    expect(stored.revisions).toEqual({ worlds: { 'world-1': 1 }, factories: { steel: 2, copper: 1, loose: 1 } });
    expect(stored.savedAt.factories).toEqual({ steel: '2026-12-28T10:00:00.000Z', copper: '2026-12-28T09:00:00.000Z', loose: '2026-12-28T09:00:00.000Z' });
    expect(stored.savedAt.worlds).toEqual({ 'world-1': '2026-12-28T09:00:00.000Z' });
  });
  it('правки разных фабрик от одного состояния проходят обе', () => {
    database();
    write(change(fixture()));
    const steel = change(renamed(fixture(), 'steel', 'Сталь 2')), copper = change(renamed(fixture(), 'copper', 'Медь 2'));
    expect(write(steel).kind).toBe('saved');
    expect(write(copper).kind).toBe('saved');
    expect(read().workspace.factories.map(f => f.name)).toEqual(['Сталь 2', 'Медь 2', 'Без мира']);
  });
  it('правка той же фабрики от устаревшего состояния — конфликт, из набора не применено ничего', () => {
    database();
    write(change(fixture()));
    const mine = change(renamed(renamed(fixture(), 'steel', 'Моя сталь'), 'loose', 'Моя вторая'));
    write(change(renamed(fixture(), 'steel', 'Чужая сталь')));
    const before = read();
    expect(write(mine)).toEqual({ kind: 'conflict', ids: ['steel'] });
    expect(read()).toEqual(before);
  });
  it('повтор уже применённого запроса — сохранено без новой ревизии', () => {
    database();
    write(change(fixture()), '2026-12-28T09:00:00.000Z');
    const world = createWorld(catalog, 'Второй', 'world-2');
    const edit = change({ ...renamed(fixture(), 'steel', 'Сталь 2'), worlds: [...fixture().worlds, world], factories: renamed(fixture(), 'steel', 'Сталь 2').factories.filter(f => f.id !== 'loose') });
    const first = write(edit, '2026-12-28T10:00:00.000Z');
    expect(write(edit, '2026-12-28T11:00:00.000Z')).toEqual(first);
    expect(read().revisions).toEqual({ worlds: { 'world-1': 1, 'world-2': 1 }, factories: { steel: 2, copper: 1 } });
  });
  it('повтор после чужой правки той же записи остаётся конфликтом', () => {
    database();
    write(change(fixture()));
    const edit = change(renamed(fixture(), 'steel', 'Сталь 2'));
    write(edit);
    write(change(renamed(read().workspace, 'steel', 'Сталь 3')));
    expect(write(edit)).toEqual({ kind: 'conflict', ids: ['steel'] });
  });
  it('удаление записи, изменённой после чтения, — конфликт', () => {
    database();
    write(change(fixture()));
    const removal = change({ ...fixture(), factories: fixture().factories.filter(f => f.id !== 'copper') });
    write(change(renamed(fixture(), 'copper', 'Медь 2')));
    expect(write(removal)).toEqual({ kind: 'conflict', ids: ['copper'] });
    expect(read().workspace.factories).toHaveLength(3);
  });
  it('создание записи с занятым ID и другими данными — конфликт', () => {
    database();
    write(change(fixture()));
    const clash = createFactory({ ...plan, name: 'Другая' }, 'steel');
    expect(write({ worlds: [], factories: [{ base: 0, factory: clash }], removedWorlds: [], removedFactories: [] })).toEqual({ kind: 'conflict', ids: ['steel'] });
  });
  it('отклоняет удаление мира с фабриками, 101-й мир и 501-ю фабрику, ничего не записав', () => {
    database();
    write(change(fixture()));
    const before = read();
    const worlds = Array.from({ length: 100 }, (_, i) => createWorld(catalog, `Мир ${i}`, `extra-${i}`));
    const factories = Array.from({ length: 498 }, (_, i) => createFactory({ ...plan, name: `Ф${i}` }, `extra-${i}`));
    expect(() => write(change({ ...fixture(), worlds: [] }))).toThrow();
    expect(() => write(change({ ...fixture(), worlds: [...fixture().worlds, ...worlds] }))).toThrow();
    expect(() => write(change({ ...fixture(), factories: [...fixture().factories, ...factories] }))).toThrow();
    expect(read()).toEqual(before);
    expect(write(change({ ...fixture(), factories: [...fixture().factories, ...factories.slice(1)] })).kind).toBe('saved');
  });
  it('мир удалён, а от прежнего состояния в него добавлена фабрика: второй набор отклонён в любом порядке', () => {
    const world = createWorld(catalog, 'Второй', 'world-2');
    const start = { ...fixture(), worlds: [...fixture().worlds, world] };
    for (const order of [[0, 1], [1, 0]]) {
      database();
      write(change(start));
      const sets = [change(fixture()), change({ ...start, factories: [...start.factories, createFactory({ ...plan, name: 'Новая' }, 'new', world)] })];
      expect(write(sets[order[0]]).kind).toBe('saved');
      const before = read();
      expect(() => write(sets[order[1]])).toThrow();
      expect(read()).toEqual(before);
      db.close();
    }
    database();
  });
  it('сумма квот общего узла выше лимита не мешает записи фабрики', () => {
    const node = { id: 'shared-iron', name: 'Северное железо', itemId: 'iron-ore', limit: 120 };
    const quota = (name: string, limit: number): Plan => ({ ...plan, name, sources: [{ id: 'quota', name: 'Квота железа', itemId: node.itemId, kind: 'flow', limit,
      count: 1, purity: 1, minerId: '', clock: 100, sharedNodeId: node.id, importPower: null }] });
    const world = { ...createWorld(catalog, 'Мир', 'world-1', plan), resourceNodes: [node] };
    const shared = (first: number): Workspace => ({ ...emptyWorkspace(catalog.version), worlds: [world],
      factories: [createFactory(quota('Первая', first), 'one', world), createFactory(quota('Вторая', 40), 'two', world)] });
    database();
    write(change(shared(60)));
    const over = change(shared(81));
    expect(over.factories.map(c => c.factory.id)).toEqual(['one']);
    expect(write(over).kind).toBe('saved');
    expect(read().revisions.factories).toEqual({ one: 2, two: 1 });
    expect(sharedQuotaExcess(read().workspace).map(excess => [excess.node.id, excess.allocated])).toEqual([['shared-iron', 121]]);
  });
  it('язык записывается без изменения записей', () => {
    database();
    write(change(fixture()));
    expect(write(change({ ...fixture(), locale: 'en' }))).toEqual({ kind: 'saved', revisions: { worlds: {}, factories: {} }, savedAt: { worlds: {}, factories: {} } });
    expect(read().workspace.locale).toBe('en');
    expect(read().revisions.factories.steel).toBe(1);
  });
  it('записи одного владельца не видны другому и не конфликтуют с ним', () => {
    database();
    write(change(fixture()));
    expect(write(change(renamed(fixture(), 'steel', 'Сталь Боба'), OTHER), '2026-12-28T12:00:00.000Z', OTHER).kind).toBe('saved');
    expect(read().workspace.factories[0].name).toBe('Сталь');
    expect(read(OTHER).workspace.factories[0].name).toBe('Сталь Боба');
  });
});

describe('очистка планов с прежними целями', () => {
  it('разложенное пространство и прежнюю строку не трогает', () => {
    database(fixture());
    write(change(renamed(fixture(), 'steel', 'Сталь 2')));
    const before = singleRow(), stored = read();
    expect(removeLegacyPlans(db, OWNER)).toBe(0);
    expect(read()).toEqual(stored);
    expect(singleRow()).toEqual(before);
  });
  it('в неразложенном пространстве чистит единую запись, как раньше', () => {
    database(withOld());
    expect(removeLegacyPlans(db, OWNER)).toBe(1);
    expect(read().workspace.factories.map(f => f.id)).toEqual(['steel', 'copper', 'loose']);
    expect(count('workspace_settings')).toBe(0);
    expect(removeLegacyPlans(db, OWNER)).toBe(0);
  });
});
