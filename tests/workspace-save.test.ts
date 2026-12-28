import { describe, expect, it } from 'vitest';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import { createFactory, createWorld, emptyWorkspace, snapshotWorld, type Factory, type Workspace } from '../packages/domain/worlds';
import catalogJson from '../packages/game-data/catalog.json';
import { parseCatalogWorkspace, StaleWorkspaceError } from '../apps/web/src/planStorage';
import { ApiError, createQueue, foreignSavedAt, guestTimesAfter, parseGuestTimes, rebaseFactory, recordsIo, samePlan, saveFactoryOver, writeOverLatest, type StoredRecords, type WorkspaceIo } from '../apps/web/src/workspaceSave';
import { openDatabase } from '../apps/api/db';
import { readWorkspace, writeChanges } from '../apps/api/workspaceStore';
import { applyWorldUpdate, previewWorldUpdate } from '../packages/domain/worlds';
import type { WorkspaceChanges } from '../packages/domain/workspaceChanges';

const catalog = catalogJson as Catalog;
const world = createWorld(catalog, 'Мир', 'world', createDefaultPlan(catalog));
const named = (name: string): Plan => ({ ...createDefaultPlan(catalog), name });
const steel = createFactory(named('Сталь'), 'steel', world), motors = createFactory(named('Моторы'), 'motors', world);
const workspace: Workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [steel, motors] };
const withRate = (factory: Factory, rate: number): Factory => {
  const plan = structuredClone(factory.plan);
  plan.targets[0]!.rate = rate;
  return { ...factory, plan };
};
const replace = (...changed: Factory[]): Workspace => ({ ...workspace, factories: workspace.factories.map(f => changed.find(c => c.id === f.id) ?? f) });
const applied = (result: ReturnType<typeof rebaseFactory>) => {
  if (result.kind !== 'apply') throw new Error(`ожидалось apply, получено ${result.kind}`);
  return result.workspace;
};

describe('samePlan', () => {
  it('не зависит от порядка ключей и снимка мира, но видит правку', () => {
    const { name, ...rest } = steel.plan;
    expect(samePlan(steel.plan, { ...rest, name, world: undefined })).toBe(true);
    expect(samePlan(steel.plan, withRate(steel, 77).plan)).toBe(false);
  });
});

describe('правка одной фабрики поверх свежего пространства', () => {
  it('чужая правка другой фабрики сохраняется вместе с нашей', () => {
    const next = applied(rebaseFactory(replace(withRate(motors, 55)), steel, withRate(steel, 77)));
    expect(next.factories.map(f => f.plan.targets[0]!.rate)).toEqual([77, 55]);
    expect(() => parseCatalogWorkspace(next, catalog)).not.toThrow();
  });

  it('чужая правка этой же фабрики — конфликт со свежей версией', () => {
    const remote = withRate(steel, 55);
    expect(rebaseFactory(replace(remote), steel, withRate(steel, 77))).toEqual({ kind: 'conflict', remote });
  });

  it('фабрика уже в нужном виде — записывать нечего', () => {
    expect(rebaseFactory(replace(withRate(steel, 77)), steel, withRate(steel, 77))).toEqual({ kind: 'done' });
  });

  it('удалённая фабрика не создаётся заново', () => {
    expect(rebaseFactory({ ...workspace, factories: [motors] }, steel, withRate(steel, 77))).toEqual({ kind: 'conflict', remote: null });
  });

  it('фабрику перенесли в другой мир — конфликт', () => {
    const remote = { ...steel, worldId: null };
    expect(rebaseFactory(replace(remote), steel, withRate(steel, 77))).toEqual({ kind: 'conflict', remote });
  });

  it('изменился только снимок мира — правка ложится со свежим миром', () => {
    const fresh = { ...world, revision: 2, overclockUnlocked: !world.overclockUnlocked };
    const latest: Workspace = { ...workspace, worlds: [fresh], factories: workspace.factories.map(f => ({ ...f, plan: { ...f.plan, world: snapshotWorld(fresh) } })) };
    const next = applied(rebaseFactory(latest, steel, withRate(steel, 77)));
    expect(next.factories[0]!.plan.world).toEqual(snapshotWorld(fresh));
    expect(next.factories[0]!.plan.targets[0]!.rate).toBe(77);
    expect(() => parseCatalogWorkspace(next, catalog)).not.toThrow();
  });

  it('запись прошла, а ответ потерян: следующая правка не конфликтует с нашей же записью', () => {
    const sent = withRate(steel, 60), latest = replace(sent), mine = withRate(steel, 77);
    expect(rebaseFactory(latest, steel, mine).kind).toBe('conflict');
    expect(rebaseFactory(latest, steel, mine, [sent.plan, withRate(steel, 65).plan]).kind).toBe('apply');
    expect(applied(rebaseFactory(latest, steel, mine, [sent.plan])).factories[0]!.plan.targets[0]!.rate).toBe(77);
  });

  it('имя пишется без крайних пробелов, пустое — под прежним именем', () => {
    const rename = (name: string) => ({ ...steel, name, plan: { ...steel.plan, name } });
    const saved = applied(rebaseFactory(workspace, steel, rename(' Сталь 2 '))).factories[0]!;
    expect([saved.name, saved.plan.name]).toEqual(['Сталь 2', 'Сталь 2']);
    const blank = { ...withRate(steel, 77), name: '  ', plan: { ...withRate(steel, 77).plan, name: '  ' } };
    const kept = applied(rebaseFactory(workspace, steel, blank)).factories[0]!;
    expect([kept.name, kept.plan.name]).toEqual(['Сталь', 'Сталь']);
    expect(rebaseFactory(workspace, steel, rename('Сталь '))).toEqual({ kind: 'done' });
    expect(() => parseCatalogWorkspace(replace(saved), catalog)).not.toThrow();
  });
});

describe('createQueue', () => {
  it('задачи идут по одной, отказ первой не отменяет вторую', async () => {
    const queue = createQueue(), log: string[] = [];
    let fail!: (error: Error) => void;
    const first = queue(() => { log.push('первая'); return new Promise<void>((_, reject) => { fail = reject; }); });
    const second = queue(async () => { log.push('вторая'); return 2; });
    await Promise.resolve(); await Promise.resolve();
    expect(log).toEqual(['первая']);
    fail(new Error('отказ'));
    await expect(first).rejects.toThrow('отказ');
    await expect(second).resolves.toBe(2);
    expect(log).toEqual(['первая', 'вторая']);
  });
});

/** Хранилище с проверкой версии: `seen` — что знает вкладка, `stored` — что лежит на самом деле. */
function storage(initial: Workspace) {
  let seen = initial, stored = initial;
  const io: WorkspaceIo = {
    latest: () => seen,
    reread: async () => { seen = stored; },
    check: next => parseCatalogWorkspace(next, catalog),
    write: async next => {
      if (stored !== seen) throw new StaleWorkspaceError(m => m.planStorage.guestWorkspaceChanged);
      seen = stored = next;
    },
  };
  return { io, elsewhere: (next: Workspace) => { stored = next; }, stored: () => stored };
}
const rates = (w: Workspace) => w.factories.map(f => f.plan.targets[0]!.rate);

describe('запись поверх последней версии', () => {
  it('устаревшая версия перечитывается, и обе правки на месте', async () => {
    const { io, elsewhere, stored } = storage(workspace);
    elsewhere({ ...replace(withRate(motors, 55)), locale: 'en' });
    const outcome = await saveFactoryOver(io, steel, withRate(steel, 77));
    expect(outcome.kind).toBe('saved');
    expect(rates(stored())).toEqual([77, 55]);
    expect(stored().locale).toBe('en');
  });

  it('ту же фабрику изменили: конфликт, чужая версия не перезаписана', async () => {
    const { io, elsewhere, stored } = storage(workspace), theirs = replace(withRate(steel, 55));
    elsewhere(theirs);
    expect(await saveFactoryOver(io, steel, withRate(steel, 77))).toEqual({ kind: 'conflict', remote: theirs.factories[0] });
    expect(stored()).toBe(theirs);
  });

  it('ответ потерян, правка отменена: хранилище перечитывается, а не считается прежним', async () => {
    const { io, elsewhere, stored } = storage(workspace), lost = withRate(steel, 77);
    elsewhere(replace(lost));
    expect((await saveFactoryOver(io, steel, steel, [lost.plan, steel.plan])).kind).toBe('saved');
    expect(rates(stored())[0]).toBe(steel.plan.targets[0]!.rate);
  });

  it('об отправке сообщается только перед самой записью и с фабрикой, поверх которой пишется план', async () => {
    const { io, elsewhere } = storage(workspace), lost = withRate(steel, 77), over: number[] = [];
    const note = (factory: Factory) => over.push(factory.plan.targets[0]!.rate);
    const offline = { ...io, reread: () => Promise.reject(new TypeError('Failed to fetch')) };
    expect((await saveFactoryOver(offline, steel, withRate(steel, 80), [lost.plan], note)).kind).toBe('failed');
    expect((await saveFactoryOver(io, steel, { ...steel, plan: { ...steel.plan, catalogVersion: 'другая' } }, [], note)).kind).toBe('invalid');
    expect((await saveFactoryOver(offline, steel, { ...steel, plan: { ...steel.plan, catalogVersion: 'другая' } }, [], note)).kind).toBe('invalid');
    expect(over).toEqual([]);
    elsewhere(replace(lost));
    expect((await saveFactoryOver(io, steel, withRate(steel, 80), [lost.plan], note)).kind).toBe('saved');
    expect(over).toEqual([77]);
  });

  it('второй отказ подряд — сбой, а не бесконечный повтор', async () => {
    const { io } = storage(workspace);
    let writes = 0;
    const busy = { ...io, write: async () => { writes++; throw new StaleWorkspaceError(m => m.planStorage.guestWorkspaceChanged); } };
    expect((await saveFactoryOver(busy, steel, withRate(steel, 77))).kind).toBe('failed');
    expect(writes).toBe(2);
  });

  it('план, не прошедший проверку, не отправляется; сбой сети и отказ сервера различаются', async () => {
    const { io, stored } = storage(workspace);
    const broken = { ...steel, plan: { ...steel.plan, catalogVersion: 'другая' } };
    expect((await saveFactoryOver(io, steel, broken)).kind).toBe('invalid');
    expect(stored()).toBe(workspace);
    const answer = async (error: unknown) => (await saveFactoryOver({ ...io, write: () => Promise.reject(error) }, steel, withRate(steel, 77))).kind;
    expect(await answer(new TypeError('Failed to fetch'))).toBe('failed');
    expect(await answer(new ApiError(500, undefined, m => m.useWorldWorkspace.saveFailed))).toBe('failed');
    expect(await answer(new ApiError(400, 'api.invalidWorkspace', m => m.useWorldWorkspace.saveFailed))).toBe('invalid');
  });

  it('успешная запись возвращает сохранённую фабрику: она становится новой основой', async () => {
    const { io } = storage(workspace);
    const outcome = await saveFactoryOver(io, steel, { ...steel, plan: { ...steel.plan, name: 'Сталь 2 ' } });
    if (outcome.kind !== 'saved') throw new Error(outcome.kind);
    expect(outcome.factory.name).toBe('Сталь 2');
    expect((await saveFactoryOver(io, outcome.factory, withRate(outcome.factory, 77))).kind).toBe('saved');
  });

  it('общая правка повторяется поверх перечитанной версии', async () => {
    const { io, elsewhere, stored } = storage(workspace);
    elsewhere(replace(withRate(motors, 55)));
    await writeOverLatest(io, current => ({ ...current, locale: 'en' }));
    expect(stored().locale).toBe('en');
    expect(rates(stored())[1]).toBe(55);
  });
});

describe('аккаунт: запись отдельными записями', () => {
  const check = (next: Workspace) => parseCatalogWorkspace(next, catalog);
  /** Настоящее хранилище сервера; `requests` — что ушло по сети. */
  function server() {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run('u', 'u', 'x', '2026-12-01');
    const requests: (WorkspaceChanges | 'read')[] = [];
    let clock = 0;
    const tab = () => {
      let state: StoredRecords = readWorkspace(db, 'u', catalog.version);
      const own: Record<string, string | null> = {};
      const io = recordsIo({
        read: async () => { requests.push('read'); return readWorkspace(db, 'u', catalog.version); },
        write: async changes => {
          requests.push(changes);
          let result;
          try { result = writeChanges(db, 'u', changes, { now: `2026-12-28T10:00:0${++clock}.000Z`, catalogVersion: catalog.version, check }); }
          catch { throw new ApiError(400, 'api.invalidWorkspace', m => m.useWorldWorkspace.saveFailed); }
          if (result.kind === 'conflict') throw new StaleWorkspaceError(m => m.useWorldWorkspace.saveFailed);
          return result;
        },
      }, { get: () => state, set: (next, written) => { state = next; Object.assign(own, written?.factories); } }, check);
      return { io, state: () => state, foreignAt: (id: string) => foreignSavedAt(state.savedAt, own, id) };
    };
    const seed = tab();
    return { tab, requests, seeded: writeOverLatest(seed.io, () => workspace).then(() => { requests.length = 0; }) };
  }
  const writes = (requests: (WorkspaceChanges | 'read')[]) => requests.filter((r): r is WorkspaceChanges => r !== 'read');

  it('правка фабрики отправляет одну запись и обновляет только её ревизию и время', async () => {
    const { tab, requests, seeded } = server(); await seeded;
    const mine = tab();
    expect((await saveFactoryOver(mine.io, steel, withRate(steel, 77))).kind).toBe('saved');
    expect(requests).toHaveLength(1);
    const [sent] = writes(requests);
    expect(sent.factories.map(c => [c.factory.id, c.base])).toEqual([['steel', 1]]);
    expect([sent.worlds, sent.removedWorlds, sent.removedFactories]).toEqual([[], [], []]);
    expect(mine.state().revisions).toEqual({ worlds: { world: 1 }, factories: { steel: 2, motors: 1 } });
    expect(mine.state().savedAt.factories.steel).toBe('2026-12-28T10:00:02.000Z');
    expect(mine.state().savedAt.factories.motors).toBe('2026-12-28T10:00:01.000Z');
    expect(tab().state()).toEqual(mine.state());
  });

  it('другая вкладка изменила другую фабрику: запись проходит без перечитывания', async () => {
    const { tab, requests, seeded } = server(); await seeded;
    const mine = tab(), other = tab();
    await saveFactoryOver(other.io, motors, withRate(motors, 55));
    requests.length = 0;
    expect((await saveFactoryOver(mine.io, steel, withRate(steel, 77))).kind).toBe('saved');
    expect(requests).toHaveLength(1);
    expect(rates(tab().state().workspace)).toEqual([77, 55]);
  });

  it('другая вкладка сменила язык: автосохранение не останавливается', async () => {
    const { tab, seeded } = server(); await seeded;
    const mine = tab(), other = tab();
    await writeOverLatest(other.io, current => ({ ...current, locale: 'en' }));
    expect((await saveFactoryOver(mine.io, steel, withRate(steel, 77))).kind).toBe('saved');
    expect(tab().state().workspace.locale).toBe('en');
    expect(rates(tab().state().workspace)[0]).toBe(77);
  });

  it('чужая правка записи из набора: набор перечитывается и повторяется поверх неё', async () => {
    const { tab, requests, seeded } = server(); await seeded;
    const mine = tab(), other = tab();
    await saveFactoryOver(other.io, motors, withRate(motors, 55));
    requests.length = 0;
    await writeOverLatest(mine.io, current => applyWorldUpdate(current, previewWorldUpdate(current, { ...current.worlds[0]!, overclockUnlocked: !current.worlds[0]!.overclockUnlocked })));
    expect(requests.map(r => r === 'read' ? r : 'write')).toEqual(['write', 'read', 'write']);
    const saved = tab().state();
    expect(rates(saved.workspace)).toEqual([steel.plan.targets[0]!.rate, 55]);
    expect(saved.workspace.worlds[0]!.revision).toBe(2);
    expect(saved.revisions).toEqual({ worlds: { world: 2 }, factories: { steel: 2, motors: 3 } });
  });

  it('ту же фабрику изменили в другой вкладке: конфликт, чужая версия не перезаписана', async () => {
    const { tab, seeded } = server(); await seeded;
    const mine = tab(), other = tab();
    await saveFactoryOver(other.io, steel, withRate(steel, 55));
    const outcome = await saveFactoryOver(mine.io, steel, withRate(steel, 77));
    expect(outcome.kind).toBe('conflict');
    expect(rates(tab().state().workspace)[0]).toBe(55);
    expect(mine.state().savedAt.factories.steel).toBe(tab().state().savedAt.factories.steel);
  });

  it('фабрику удалили в другой вкладке: конфликт без чужой версии, фабрика не возвращается', async () => {
    const { tab, seeded } = server(); await seeded;
    const mine = tab(), other = tab();
    await writeOverLatest(other.io, current => ({ ...current, factories: current.factories.filter(f => f.id !== 'steel') }));
    expect(other.state().revisions.factories).toEqual({ motors: 1 });
    expect(await saveFactoryOver(mine.io, steel, withRate(steel, 77))).toEqual({ kind: 'conflict', remote: null });
    expect(tab().state().workspace.factories.map(f => f.id)).toEqual(['motors']);
  });

  it('отказ проверки при устаревшей копии: перечитывает и повторяет поверх свежего мира', async () => {
    const { tab, requests, seeded } = server(); await seeded;
    const mine = tab(), other = tab();
    await writeOverLatest(other.io, current => applyWorldUpdate(current, previewWorldUpdate(current, { ...current.worlds[0]!, overclockUnlocked: !current.worlds[0]!.overclockUnlocked })));
    requests.length = 0;
    await writeOverLatest(mine.io, current => ({ ...current, factories: [...current.factories, createFactory(named('Новая'), 'new', current.worlds[0])] }));
    expect(requests.map(r => r === 'read' ? r : 'write')).toEqual(['write', 'read', 'read', 'write']);
    expect(tab().state().workspace.factories.map(f => f.id)).toEqual(['steel', 'motors', 'new']);
  });

  it('отказ проверки при свежей копии — ошибка сервера, без повтора', async () => {
    const { tab, requests, seeded } = server(); await seeded;
    const mine = tab(), before = mine.state();
    const orphan = { ...createFactory(named('Сирота'), 'orphan', world), worldId: 'нет такого' };
    const unchecked = { ...mine.io, check: (next: Workspace) => next };
    await expect(writeOverLatest(unchecked, current => ({ ...current, factories: [...current.factories, orphan] }))).rejects.toBeInstanceOf(ApiError);
    expect(requests.map(r => r === 'read' ? r : 'write')).toEqual(['write', 'read']);
    expect(mine.state()).toBe(before);
  });

  it('устаревшая копия соседней фабрики: локальный отказ проверки ведёт к перечитыванию, допустимая правка сохраняется', async () => {
    const node = { id: 'shared-iron', name: 'Северное железо', itemId: 'iron-ore', limit: 100 };
    const quota = (factory: Factory, limit: number, rate = 10): Factory => {
      const plan = structuredClone(factory.plan);
      plan.targets[0]!.rate = rate;
      plan.sources = [{ id: 'quota', name: 'Квота', itemId: node.itemId, kind: 'flow', limit, count: 1, purity: 1, minerId: '', clock: 100, sharedNodeId: node.id, importPower: null }];
      return { ...factory, plan };
    };
    const { tab, requests, seeded } = server(); await seeded;
    const setup = tab();
    await writeOverLatest(setup.io, current => {
      const shared = { ...current.worlds[0]!, revision: 2, resourceNodes: [node] };
      return { ...current, worlds: [shared], factories: [quota(steel, 60), quota(motors, 40)].map(f => ({ ...f, plan: { ...f.plan, world: snapshotWorld(shared) } })) };
    });
    const mine = tab(), other = tab();
    const [mySteel, theirMotors] = mine.state().workspace.factories;
    expect((await saveFactoryOver(other.io, theirMotors!, quota(theirMotors!, 10))).kind).toBe('saved');
    const edited = quota(mySteel!, 60, 77);
    expect((await saveFactoryOver(mine.io, mySteel!, edited)).kind).toBe('saved');
    requests.length = 0;
    expect((await saveFactoryOver(mine.io, edited, quota(edited, 90, 77))).kind).toBe('saved');
    expect(requests.map(r => r === 'read' ? r : 'write')).toEqual(['read', 'write']);
    expect(tab().state().workspace.factories.map(f => f.plan.sources[0]!.limit)).toEqual([90, 10]);
    expect((await saveFactoryOver(mine.io, quota(edited, 90, 77), quota(edited, 91, 77))).kind).toBe('invalid');
    expect(tab().state().workspace.factories.map(f => f.plan.sources[0]!.limit)).toEqual([90, 10]);
  });

  it('время чужой правки: известно после конфликта, но не выдаётся за него время собственной записи', async () => {
    const { tab, seeded } = server(); await seeded;
    const mine = tab(), other = tab(), late = tab();
    await saveFactoryOver(other.io, steel, withRate(steel, 55));
    const theirs = other.state().savedAt.factories.steel;
    expect((await saveFactoryOver(mine.io, steel, withRate(steel, 77))).kind).toBe('conflict');
    expect(mine.foreignAt('steel')).toBe(theirs);
    expect(mine.foreignAt('motors')).toBe(mine.state().savedAt.factories.motors);
    await writeOverLatest(late.io, current => applyWorldUpdate(current, previewWorldUpdate(current, { ...current.worlds[0]!, overclockUnlocked: !current.worlds[0]!.overclockUnlocked })));
    expect(late.state().savedAt.factories.steel).not.toBe(theirs);
    expect((await saveFactoryOver(late.io, steel, withRate(steel, 77))).kind).toBe('conflict');
    expect(late.foreignAt('steel')).toBeNull();
    expect(foreignSavedAt({ worlds: {}, factories: { steel: null } }, {}, 'steel')).toBeNull();
    expect(foreignSavedAt({ worlds: {}, factories: {} }, {}, 'steel')).toBeNull();
  });

  it('ничего не изменилось — запрос не отправляется', async () => {
    const { tab, requests, seeded } = server(); await seeded;
    await writeOverLatest(tab().io, current => structuredClone(current));
    expect(requests).toEqual([]);
  });
});

describe('гость: время сохранения отдельно от пространства', () => {
  const none = { worlds: {}, factories: {} };
  it('ставит время изменённым и новым записям, остальным оставляет прежнее, удалённые убирает', () => {
    const first = guestTimesAfter(none, emptyWorkspace(catalog.version), workspace, 'T1');
    expect(first).toEqual({ worlds: { world: 'T1' }, factories: { steel: 'T1', motors: 'T1' } });
    const second = guestTimesAfter(first, workspace, { ...replace(withRate(steel, 77)), factories: [withRate(steel, 77)] }, 'T2');
    expect(second).toEqual({ worlds: { world: 'T1' }, factories: { steel: 'T2' } });
  });
  it('ключ времени: отсутствующий, пустой, повреждённый и чужого вида читаются как «времени нет»', () => {
    for (const raw of [null, '', '{', 'null', '[]', '5', '{"worlds":[],"factories":"x"}', '{"worlds":null}']) expect(parseGuestTimes(raw)).toEqual(none);
    expect(parseGuestTimes(JSON.stringify({ worlds: { world: '2026-12-28T10:00:00.000Z' }, factories: { steel: 'не дата', motors: 5, loose: null, ok: '2026-12-28T11:00:00.000Z' }, extra: 1 })))
      .toEqual({ worlds: { world: '2026-12-28T10:00:00.000Z' }, factories: { ok: '2026-12-28T11:00:00.000Z' } });
  });
  it('записи без известного времени остаются без него', () => {
    expect(guestTimesAfter(none, workspace, replace(withRate(motors, 55)), 'T1')).toEqual({ worlds: { world: null }, factories: { steel: null, motors: 'T1' } });
  });
});
