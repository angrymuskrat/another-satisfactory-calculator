import { describe, expect, it } from 'vitest';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace, snapshotWorld, type Workspace } from '../packages/domain/worlds';
import { applyChanges, diffWorkspace, type RecordRevisions } from '../packages/domain/workspaceChanges';

const catalog = catalogJson as Catalog;
const plan = createDefaultPlan(catalog);
function fixture(): Workspace {
  const world = createWorld(catalog, 'Мир', 'world-1', plan);
  return { ...emptyWorkspace(catalog.version), worlds: [world], factories: [
    createFactory({ ...plan, name: 'Сталь' }, 'steel', world),
    createFactory({ ...plan, name: 'Медь' }, 'copper', world),
    createFactory({ ...plan, name: 'Без мира' }, 'loose'),
  ] };
}
const revisions: RecordRevisions = { worlds: { 'world-1': 4 }, factories: { steel: 2, copper: 7, loose: 1 } };
const renamed = (workspace: Workspace, id: string, name: string): Workspace => ({ ...workspace,
  factories: workspace.factories.map(f => f.id === id ? { ...f, name, plan: { ...f.plan, name } } : f) });
const empty = { worlds: [], factories: [], removedWorlds: [], removedFactories: [] };

describe('diffWorkspace', () => {
  it('правка одной фабрики даёт ровно одну запись с её ревизией', () => {
    const before = fixture(), after = renamed(before, 'copper', 'Медь 2');
    expect(diffWorkspace(before, after, revisions)).toEqual({ ...empty, factories: [{ base: 7, factory: after.factories[1] }] });
  });
  it('одинаковые пространства дают пустые списки, порядок ключей не важен', () => {
    const before = fixture();
    const shuffled = JSON.parse(JSON.stringify(before)) as Workspace;
    shuffled.factories[0] = Object.fromEntries(Object.entries(shuffled.factories[0]).reverse()) as Workspace['factories'][number];
    shuffled.worlds[0] = Object.fromEntries(Object.entries(shuffled.worlds[0]).reverse()) as Workspace['worlds'][number];
    expect(diffWorkspace(before, shuffled, revisions)).toEqual(empty);
  });
  it('новые записи получают основу 0, удалённые — свою ревизию', () => {
    const before = fixture();
    const world = createWorld(catalog, 'Второй', 'world-2');
    const added = createFactory({ ...plan, name: 'Новая' }, 'new', world);
    const after: Workspace = { ...before, worlds: [...before.worlds, world], factories: [...before.factories.filter(f => f.id !== 'loose'), added] };
    expect(diffWorkspace(before, after, revisions)).toEqual({
      worlds: [{ base: 0, world }], factories: [{ base: 0, factory: added }],
      removedWorlds: [], removedFactories: [{ id: 'loose', base: 1 }],
    });
    expect(diffWorkspace(after, before, { worlds: { ...revisions.worlds, 'world-2': 3 }, factories: { ...revisions.factories, new: 5 } })).toEqual({
      worlds: [], factories: [{ base: 0, factory: before.factories[2] }],
      removedWorlds: [{ id: 'world-2', base: 3 }], removedFactories: [{ id: 'new', base: 5 }],
    });
  });
  it('язык попадает в изменения, только если изменился', () => {
    const before = fixture();
    expect(diffWorkspace(before, { ...before, locale: 'en' }, revisions)).toEqual({ ...empty, locale: 'en' });
    expect(diffWorkspace({ ...before, locale: 'en' }, { ...before, locale: 'en' }, revisions)).toEqual(empty);
  });
  it('перенос трёх фабрик в новый мир — один мир и три фабрики', () => {
    const before = fixture();
    const world = createWorld(catalog, 'Мир по умолчанию', 'default', plan);
    const after: Workspace = { ...before, worlds: [...before.worlds, world],
      factories: before.factories.map(f => ({ ...f, worldId: world.id, plan: { ...f.plan, world: snapshotWorld(world) } })) };
    const changes = diffWorkspace(before, after, revisions);
    expect(changes.worlds).toEqual([{ base: 0, world }]);
    expect(changes.factories.map(c => [c.factory.id, c.base])).toEqual([['steel', 2], ['copper', 7], ['loose', 1]]);
    expect(changes.removedWorlds).toEqual([]);
    expect(changes.removedFactories).toEqual([]);
  });
});

describe('applyChanges', () => {
  it('изменения, применённые к исходному пространству, дают итоговое вместе с порядком', () => {
    const before = fixture();
    const world = createWorld(catalog, 'Второй', 'world-2');
    const steps: Workspace[] = [
      renamed(before, 'steel', 'Сталь 2'),
      { ...before, locale: 'en' },
      { ...before, worlds: [...before.worlds, world], factories: [...before.factories, createFactory({ ...plan, name: 'Новая' }, 'new', world)] },
      { ...before, factories: before.factories.filter(f => f.id !== 'copper') },
      { ...renamed(before, 'loose', 'Иначе'), worlds: [], factories: [renamed(before, 'loose', 'Иначе').factories[2]] },
      before,
    ];
    for (const after of steps) expect(applyChanges(before, diffWorkspace(before, after, revisions))).toEqual(after);
  });
  it('не меняет исходное пространство и записи, которых нет в изменениях', () => {
    const before = fixture(), copy = structuredClone(before);
    const next = applyChanges(before, diffWorkspace(before, renamed(before, 'copper', 'Медь 2'), revisions));
    expect(before).toEqual(copy);
    expect(next.factories[0]).toBe(before.factories[0]);
    expect(next).not.toHaveProperty('locale');
  });
  it('запись, которой уже нет, добавляется в конец, а не теряется', () => {
    const before = fixture();
    const changes = diffWorkspace(before, renamed(before, 'copper', 'Медь 2'), revisions);
    const without = { ...before, factories: before.factories.filter(f => f.id !== 'copper') };
    expect(applyChanges(without, changes).factories.map(f => f.id)).toEqual(['steel', 'loose', 'copper']);
  });
});
