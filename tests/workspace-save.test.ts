import { describe, expect, it } from 'vitest';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import { createFactory, createWorld, emptyWorkspace, snapshotWorld, type Factory, type Workspace } from '../packages/domain/worlds';
import catalogJson from '../packages/game-data/catalog.json';
import { parseCatalogWorkspace, StaleWorkspaceError } from '../apps/web/src/planStorage';
import { ApiError, createQueue, rebaseFactory, samePlan, saveFactoryOver, writeOverLatest, type WorkspaceIo } from '../apps/web/src/workspaceSave';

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
