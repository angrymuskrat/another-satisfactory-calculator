import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../apps/api/app';
import { API_ERRORS } from '../apps/api/errors';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import type { Catalog, Plan } from '../packages/domain/types';
import catalogJson from '../packages/game-data/catalog.json';
import { createDefaultPlan } from '../packages/domain/defaults';
import { diffWorkspace } from '../packages/domain/workspaceChanges';
import { changesRequest, readStored, saveWorkspace } from './workspaceRequests';
import { applyWorldUpdate, createFactory, createWorld, emptyWorkspace, previewWorldUpdate } from '../packages/domain/worlds';

const plan: Plan = {
  schemaVersion: 1, catalogVersion: 'fixture-v1', name: 'Стальной завод',
  mode: 'maximize', policy: 'proportional',
  targets: [{ itemId: 'iron-plate', rate: 10, weight: 1, scale: 1 }],
  sources: [{ id: 'ore-1', itemId: 'iron-ore', kind: 'flow', limit: 60, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }],
  settings: {
    enabledRecipeIds: ['iron-ingot'], enabledBuildingIds: ['smelter'],
    beltId: 'mk1', pipeId: 'mk1', clock: 100, resourcePolicy: 'listed-only',
    objective: 'smooth-power', powerLimit: null, outputSlack: 0, allowSink: false,
    resourceWeights: { 'iron-ore': 2 },
    variantOptions: { outputLoss: 7, extraMachines: 2 }, smoothPowerExtraMachines: 2,
    pareto: true, inputLimits: { 'iron-ore': 40 }, selfSupply: 'coal',
  },
};
const apps: FastifyInstance[] = [];
const directories: string[] = [];
function app(databasePath = ':memory:', secureCookies = false) {
  const instance = createApp({ databasePath, secureCookies });
  apps.push(instance);
  return instance;
}
async function register(instance: FastifyInstance, username = 'alice') {
  const response = await instance.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'correct-horse-battery' } });
  expect(response.statusCode).toBe(201);
  return { cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; '), user: response.json().user, response };
}
afterEach(async () => {
  await Promise.all(apps.splice(0).map(instance => instance.close()));
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

const worldCatalog = catalogJson as Catalog;
function worldFixture() {
  const completePlan = createDefaultPlan(worldCatalog);
  const world = createWorld(worldCatalog, 'Мой мир', 'my-world', completePlan);
  return { ...emptyWorkspace(worldCatalog.version), worlds: [world], factories: [
    createFactory(completePlan, 'first', world), createFactory({ ...completePlan, name: 'Вторая фабрика' }, 'second', world),
    createFactory(completePlan, 'legacy'),
  ] };
}
describe('API миров и фабрик', () => {
  it('сохраняет включение и глубину конвейеров в профиле, отклоняет неверную глубину и чужое изменение', async () => {
    const instance = app(), alice = await register(instance), bob = await register(instance, 'bob');
    const data = createDefaultPlan(worldCatalog);
    data.settings.beltRouting = { enabled: true, maxDepth: 2 };
    const created = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie: alice.cookie }, payload: { name: 'Конвейеры', data } });
    expect(created.statusCode).toBe(201);
    const url = `/api/profiles/${created.json().profile.id}`;
    expect((await instance.inject({ url, headers: { cookie: alice.cookie } })).json().profile.data.settings.beltRouting).toEqual({ enabled: true, maxDepth: 2 });
    data.settings.beltRouting.enabled = false;
    const update = { name: 'Конвейеры', revision: 1, data };
    expect((await instance.inject({ method: 'PUT', url, headers: { cookie: bob.cookie }, payload: update })).statusCode).toBe(404);
    expect((await instance.inject({ url, headers: { cookie: bob.cookie } })).statusCode).toBe(404);
    expect((await instance.inject({ method: 'PUT', url, headers: { cookie: alice.cookie }, payload: update })).statusCode).toBe(200);
    const invalid = { ...data, settings: { ...data.settings, beltRouting: { enabled: false, maxDepth: 5 } } };
    expect((await instance.inject({ method: 'PUT', url, headers: { cookie: alice.cookie }, payload: { ...update, revision: 2, data: invalid } })).statusCode).toBe(400);
    const restored = (await instance.inject({ url, headers: { cookie: alice.cookie } })).json().profile;
    expect(restored.revision).toBe(2);
    expect(restored.data.settings.beltRouting).toEqual({ enabled: false, maxDepth: 2 });
  });
  it('сохраняет глубину конвейеров фабрики в workspace без потери при выключении и изолирует аккаунты', async () => {
    const instance = app(), alice = await register(instance), bob = await register(instance, 'bob');
    const workspace = worldFixture();
    workspace.factories[0].plan.settings.beltRouting = { enabled: true, maxDepth: 2 };
    expect((await saveWorkspace(instance, alice.cookie, workspace)).statusCode).toBe(200);
    const enabled = await readStored(instance, alice.cookie);
    expect(enabled.workspace.factories[0].plan.settings.beltRouting).toEqual({ enabled: true, maxDepth: 2 });
    workspace.factories[0].plan.settings.beltRouting.enabled = false;
    const disabled = diffWorkspace(enabled.workspace, workspace, enabled.revisions);
    expect((await instance.inject(changesRequest(bob.cookie, alice.user.id, disabled))).statusCode).toBe(409);
    expect((await readStored(instance, bob.cookie)).workspace.factories).toEqual([]);
    expect((await instance.inject(changesRequest(alice.cookie, alice.user.id, disabled))).statusCode).toBe(200);
    const invalid = JSON.parse(JSON.stringify(workspace)); invalid.factories[0].plan.settings.beltRouting.maxDepth = 5;
    expect((await saveWorkspace(instance, alice.cookie, invalid)).statusCode).toBe(400);
    const restored = await readStored(instance, alice.cookie);
    expect(restored.revisions.factories).toEqual({ first: 2, second: 1, legacy: 1 });
    expect(restored.workspace.factories[0].plan.settings.beltRouting).toEqual({ enabled: false, maxDepth: 2 });
    expect(restored.workspace.factories[1].plan.settings).not.toHaveProperty('beltRouting');
  });
  it('сохраняет выбор прогресса рецептов в профиле и отклоняет повторяющиеся схемы', async () => {
    const instance = app(); const { cookie } = await register(instance);
    const data = createDefaultPlan(worldCatalog);
    data.recipeProgress = { unlockIds: ['Schematic_StartingRecipes_C', 'Research_Quartz_2_C'] };
    const created = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Прогресс', data } });
    expect(created.statusCode).toBe(201);
    const restored = await instance.inject({ url: `/api/profiles/${created.json().profile.id}`, headers: { cookie } });
    expect(restored.json().profile.data.recipeProgress).toEqual(data.recipeProgress);
    data.recipeProgress.unlockIds.push('Research_Quartz_2_C');
    const invalid = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Ошибка', data } });
    expect(invalid.statusCode).toBe(400);
  });
  it('изолирует workspace аккаунтов, не принимает чужого владельца и сохраняет полные фабрики', async () => {
    const instance = app();
    expect((await instance.inject('/api/workspace')).statusCode).toBe(401);
    expect((await instance.inject({ method: 'POST', url: '/api/workspace/changes', payload: {} })).statusCode).toBe(401);
    const a = await register(instance);
    const b = await register(instance, 'bob');
    const workspace = worldFixture();
    expect(await readStored(instance, a.cookie)).toEqual({ ownerId: a.user.id, workspace: emptyWorkspace(worldCatalog.version), revisions: { worlds: {}, factories: {} }, savedAt: { worlds: {}, factories: {} } });
    const changes = diffWorkspace(emptyWorkspace(worldCatalog.version), workspace, { worlds: {}, factories: {} });
    const created = await instance.inject(changesRequest(a.cookie, a.user.id, changes));
    expect(created.statusCode).toBe(200);
    const at = created.json().savedAt.worlds['my-world'];
    expect(Date.parse(at)).not.toBeNaN();
    expect(created.json()).toEqual({ ownerId: a.user.id, revisions: { worlds: { 'my-world': 1 }, factories: { first: 1, second: 1, legacy: 1 } },
      savedAt: { worlds: { 'my-world': at }, factories: { first: at, second: at, legacy: at } } });
    expect((await readStored(instance, b.cookie)).workspace.factories).toEqual([]);
    expect((await instance.inject(changesRequest(b.cookie, a.user.id, changes))).statusCode).toBe(409);
    expect((await instance.inject(changesRequest(b.cookie, b.user.id, changes))).statusCode).toBe(200); // Одинаковые ID внутри другого аккаунта допустимы.
    expect((await readStored(instance, a.cookie)).workspace).toEqual(workspace);
    expect((await instance.inject({ ...changesRequest(a.cookie, a.user.id, changes), headers: { cookie: a.cookie, origin: 'https://evil.example' } })).statusCode).toBe(403);
  });
  it('набор из мира и двух фабрик применяется целиком, а правка одной из них от прежнего состояния получает конфликт', async () => {
    const instance = app(); const { cookie, user } = await register(instance);
    const workspace = worldFixture();
    await saveWorkspace(instance, cookie, workspace);
    const stored = await readStored(instance, cookie);
    const next = applyWorldUpdate(workspace, previewWorldUpdate(workspace, { ...workspace.worlds[0], unlockedRecipeIds: [] }));
    for (const factory of next.factories.slice(0, 2)) factory.name = factory.plan.name = `${factory.name} у реки`;
    const renamed = structuredClone(workspace); renamed.factories[0].name = renamed.factories[0].plan.name = 'Своя правка';
    const responses = await Promise.all([next, renamed].map(after => instance.inject(changesRequest(cookie, user.id, diffWorkspace(stored.workspace, after, stored.revisions)))));
    expect(responses.map(r => r.statusCode)).toEqual([200, 409]);
    expect(responses[0].json().revisions).toEqual({ worlds: { 'my-world': 2 }, factories: { first: 2, second: 2 } });
    expect(responses[1].json()).toEqual({ code: 'api.recordConflict', error: API_ERRORS['api.recordConflict'], ids: ['first'] });
    const saved = await readStored(instance, cookie);
    expect(saved.workspace).toEqual(next);
    expect(saved.revisions.factories.legacy).toBe(1);
  });
  it('отклоняет висячие ссылки и несовместимые snapshots, сохраняя прежние записи', async () => {
    const instance = app(); const { cookie } = await register(instance);
    const workspace = worldFixture();
    await saveWorkspace(instance, cookie, workspace);
    const before = await readStored(instance, cookie);
    const missing = structuredClone(workspace); missing.worlds = [];
    const stale = structuredClone(workspace); stale.factories[0].plan.world!.revision++;
    const badRecipe = structuredClone(workspace); badRecipe.factories[0].plan.settings.enabledRecipeIds.push('unknown-recipe');
    const otherCatalog = structuredClone(workspace); otherCatalog.worlds.push({ ...createWorld(worldCatalog, 'Чужой каталог', 'other'), catalogVersion: 'unknown' });
    const expected = [
      ['worlds.factoryWorldMissing', 'Мир фабрики отсутствует.'],
      ['worlds.snapshotMismatch', 'Снимок мира в фабрике не относится к её миру или новее него.'],
      ['worldPlanValidation.unknownIds', 'В плане есть неизвестные предметы, рецепты, здания или веса сырья.'],
      ['worlds.worldCatalogsDiffer', 'Версии каталогов миров отличаются.'],
    ];
    for (const [index, bad] of [missing, stale, badRecipe, otherCatalog].entries()) {
      const response = await saveWorkspace(instance, cookie, bad);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ code: expected[index][0], error: 'Некорректное рабочее пространство.' });
      expect(renderMessage(response.json(), ru)).toBe(expected[index][1]);
    }
    expect(await readStored(instance, cookie)).toEqual(before);
  });
  it('прежний PUT всего пространства отвечает конфликтом и ничего не записывает', async () => {
    const instance = app(); const { cookie, user } = await register(instance);
    for (const payload of [{ expectedOwnerId: user.id, revision: 0, workspace: worldFixture() }, {}]) {
      const response = await instance.inject({ method: 'PUT', url: '/api/workspace', headers: { cookie }, payload });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ code: 'api.workspaceConflict', error: API_ERRORS['api.workspaceConflict'] });
    }
    expect((await instance.inject({ method: 'PUT', url: '/api/workspace', payload: {} })).statusCode).toBe(401);
    expect((await readStored(instance, cookie)).workspace.factories).toEqual([]);
  });
  it('отклоняет изменения неверного вида и запись без ID', async () => {
    const instance = app(); const { cookie, user } = await register(instance);
    const empty = { worlds: [], factories: [], removedWorlds: [], removedFactories: [] };
    for (const changes of [undefined, {}, { ...empty, extra: 1 }, { ...empty, factories: [{ base: -1, factory: worldFixture().factories[2] }] },
      { ...empty, factories: [{ base: 0, factory: { name: 'Без ID' } }] }, { ...empty, removedWorlds: [{ id: 'x' }] }, { ...empty, locale: '' },
      { ...empty, factories: [{ base: 1, factory: worldFixture().factories[2] }], removedFactories: [{ id: 'legacy', base: 1 }] },
      { ...empty, factories: [{ base: 1, factory: worldFixture().factories[2] }, { base: 1, factory: worldFixture().factories[2] }] },
      { ...empty, removedWorlds: [{ id: 'my-world', base: 1 }, { id: 'my-world', base: 1 }] }]) {
      const response = await instance.inject(changesRequest(cookie, user.id, changes));
      expect(response.statusCode).toBe(400);
      expect(response.json().code).toBe('api.invalidFields');
    }
  });
  it('повтор уже принятого набора отвечает теми же ревизиями и временем', async () => {
    const instance = app(); const { cookie, user } = await register(instance);
    const workspace = worldFixture();
    const create = changesRequest(cookie, user.id, diffWorkspace(emptyWorkspace(worldCatalog.version), workspace, { worlds: {}, factories: {} }));
    const created = await instance.inject(create);
    expect((await instance.inject(create)).json()).toEqual(created.json());
    const stored = await readStored(instance, cookie);
    const renamed = structuredClone(workspace); renamed.factories[0].name = renamed.factories[0].plan.name = 'Иначе';
    const edit = changesRequest(cookie, user.id, diffWorkspace(stored.workspace, renamed, stored.revisions));
    const edited = await instance.inject(edit);
    expect(edited.json().revisions).toEqual({ worlds: {}, factories: { first: 2 } });
    const repeated = await instance.inject(edit);
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual(edited.json());
  });
  it('сбой хранилища при записи — 500 без внутреннего текста, данные прежние', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'satisfactory-worlds-fault-')); directories.push(directory);
    const path = join(directory, 'store.sqlite'); const instance = app(path);
    const { cookie, user } = await register(instance);
    const broken = worldFixture(); broken.factories.push(structuredClone(broken.factories[0]));
    const db = new DatabaseSync(path);
    db.prepare('INSERT INTO workspaces (user_id, revision, data) VALUES (?, 1, ?)').run(user.id, JSON.stringify(broken)); db.close();
    const response = await instance.inject(changesRequest(cookie, user.id, { worlds: [], factories: [], removedWorlds: [], removedFactories: [], locale: 'en' }));
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ code: 'api.internalError', error: API_ERRORS['api.internalError'] });
    expect((await readStored(instance, cookie)).workspace).toEqual(broken);
  });
  it('после перезапуска БД восстанавливает workspace и оставляет legacy profiles/plans', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'satisfactory-worlds-')); directories.push(directory);
    const path = join(directory, 'store.sqlite'); const first = app(path);
    const { cookie } = await register(first);
    const workspace = worldFixture();
    for (const kind of ['plans', 'profiles']) await first.inject({ method: 'POST', url: `/api/${kind}`, headers: { cookie }, payload: { name: 'Legacy', data: plan } });
    await saveWorkspace(first, cookie, workspace);
    const saved = await readStored(first, cookie);
    await first.close(); apps.splice(apps.indexOf(first), 1);
    const second = app(path);
    expect(await readStored(second, cookie)).toEqual(saved);
    expect(saved.workspace).toEqual(workspace);
    for (const kind of ['plans', 'profiles']) expect((await second.inject({ url: `/api/${kind}`, headers: { cookie } })).json()[kind][0].data).toEqual(plan);
  });
  it('миграция БД v1 добавляет workspace без изменения legacy документов и сессий', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'satisfactory-worlds-migration-')); directories.push(directory);
    const path = join(directory, 'store.sqlite'); const first = app(path);
    const { cookie } = await register(first);
    await first.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Legacy', data: plan } });
    await first.close(); apps.splice(apps.indexOf(first), 1);
    const db = new DatabaseSync(path); db.exec('DROP TABLE workspaces; PRAGMA user_version = 1;'); db.close();
    const second = app(path);
    expect((await second.inject({ url: '/api/profiles', headers: { cookie } })).json().profiles[0].data).toEqual(plan);
    expect((await readStored(second, cookie)).revisions).toEqual({ worlds: {}, factories: {} });
    await second.close(); apps.splice(apps.indexOf(second), 1);
    const reopened = new DatabaseSync(path); expect(reopened.prepare('PRAGMA user_version').get()!.user_version).toBe(2); reopened.close();
  });
});

describe('API пользователей и сохранённых конфигураций', () => {
  it('сохраняет все поля P2 без потерь и отклоняет отрицательный резерв', async () => {
    const instance = app(); const { cookie } = await register(instance);
    const data: Plan = { ...structuredClone(plan), batch: { minutes: 30, items: [{ itemId: 'iron-plate', required: 100, stock: 40 }] },
      lines: [{ id: 'old', name: 'Цех', recipeId: 'iron-ingot', count: 2, clock: 50, duty: 0.5, somersloops: 0, locked: true }], expansion: 'add', somersloopBudget: 3,
      exports: [{ itemId: 'iron-plate', limit: 5, name: 'Снабжение' }] };
    data.sources[0] = { ...data.sources[0], name: 'Запад', notes: 'Для соседней фабрики', reserve: 10, importPower: 2 };
    const created = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'P2', data } });
    expect(created.statusCode).toBe(201);
    const restored = await instance.inject({ url: `/api/profiles/${created.json().profile.id}`, headers: { cookie } });
    expect(restored.json().profile.data).toEqual(data);
    data.sources[0].reserve = -1;
    expect((await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Ошибка', data } })).statusCode).toBe(400);
  });
  it('создаёт сессию, сохраняет и восстанавливает полный профиль', async () => {
    const instance = app();
    expect((await instance.inject('/api/session')).json()).toMatchObject({ user: null });
    expect((await instance.inject('/api/profiles')).statusCode).toBe(401);
    const { cookie, user, response } = await register(instance);
    expect(user).toEqual({ id: expect.any(String), username: 'alice' });
    expect(response.headers['set-cookie']).toContain('HttpOnly');
    expect(response.headers['set-cookie']).toContain('SameSite=Lax');
    expect((await instance.inject({ url: '/api/session', headers: { cookie } })).json()).toMatchObject({ user });
    const created = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Мой профиль', data: plan } });
    expect(created.statusCode).toBe(201);
    const profile = created.json().profile;
    expect(profile).toMatchObject({ name: 'Мой профиль', revision: 1, data: plan });
    const restored = await instance.inject({ url: `/api/profiles/${profile.id}`, headers: { cookie } });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toEqual({ profile });
    expect(restored.json().profile.data).toEqual(plan);
    expect((await instance.inject({ url: '/api/profiles', headers: { cookie } })).json()).toEqual({ profiles: [profile] });
  });

  it('изолирует чтение, обновление и удаление двух пользователей', async () => {
    const instance = app();
    const a = await register(instance);
    const b = await register(instance, 'bob');
    const created = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie: a.cookie }, payload: { name: 'A', data: plan } });
    const id = created.json().profile.id;
    expect((await instance.inject({ url: '/api/profiles', headers: { cookie: b.cookie } })).json()).toEqual({ profiles: [] });
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      const response = await instance.inject({ method, url: `/api/profiles/${id}`, headers: { cookie: b.cookie }, ...(method === 'PUT' ? { payload: { name: 'Чужой', data: plan, revision: 1 } } : {}) });
      expect(response.statusCode).toBe(404);
    }
    expect((await instance.inject({ url: `/api/profiles/${id}`, headers: { cookie: a.cookie } })).json().profile.name).toBe('A');
  });

  it('отклоняет устаревшую версию без перезаписи и удаляет собственный профиль', async () => {
    const instance = app();
    const { cookie } = await register(instance);
    const created = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'A', data: plan } });
    const id = created.json().profile.id;
    const responses = await Promise.all(['B', 'C'].map(name => instance.inject({ method: 'PUT', url: `/api/profiles/${id}`, headers: { cookie }, payload: { name, data: plan, revision: 1 } })));
    expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const winner = responses.find(r => r.statusCode === 200)!.json().profile;
    expect(winner.revision).toBe(2);
    expect((await instance.inject({ url: `/api/profiles/${id}`, headers: { cookie } })).json().profile).toEqual(winner);
    expect((await instance.inject({ method: 'DELETE', url: `/api/profiles/${id}`, headers: { cookie } })).statusCode).toBe(204);
    expect((await instance.inject({ url: `/api/profiles/${id}`, headers: { cookie } })).statusCode).toBe(404);
  });

  it('проверяет пароль, уникальность логина и выход из сессии', async () => {
    const instance = app();
    const { cookie, user } = await register(instance);
    expect((await instance.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'ALICE', password: 'some-other-password' } })).statusCode).toBe(409);
    expect((await instance.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: 'wrong-password' } })).statusCode).toBe(401);
    expect((await instance.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } })).statusCode).toBe(204);
    expect((await instance.inject({ url: '/api/session', headers: { cookie } })).json()).toMatchObject({ user: null });
    const login = await instance.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ALICE', password: 'correct-horse-battery' } });
    expect(login.statusCode).toBe(200);
    expect(login.json()).toEqual({ user });
    expect(login.cookies[0].value).not.toBe(cookie.split('=')[1]);
  });

  it('сохраняет пользователей и данные после открытия БД, отклоняет истёкшую сессию', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'satisfactory-api-'));
    directories.push(directory);
    const databasePath = join(directory, 'store.sqlite');
    const first = app(databasePath);
    const { cookie } = await register(first);
    await first.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Перезапуск', data: plan } });
    await first.close();
    apps.splice(apps.indexOf(first), 1);
    const second = app(databasePath);
    expect((await second.inject({ url: '/api/profiles', headers: { cookie } })).json().profiles[0].data).toEqual(plan);
    const db = new DatabaseSync(databasePath);
    const stored = db.prepare('SELECT token_hash FROM sessions').get()!;
    expect(stored.token_hash).not.toBe(cookie.split('=')[1]);
    db.prepare('UPDATE sessions SET expires_at = 0').run();
    db.close();
    expect((await second.inject({ url: '/api/profiles', headers: { cookie } })).statusCode).toBe(401);
    expect((await second.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: 'correct-horse-battery' } })).statusCode).toBe(200);
  });

  it('валидирует полный план и запрещает произвольного владельца', async () => {
    const instance = app();
    const { cookie } = await register(instance);
    const invalid = [
      { name: 'X', data: plan, userId: 'someone-else' },
      { name: '', data: plan },
      { name: 'X', data: { ...plan, schemaVersion: 2 } },
      { name: 'X', data: { ...plan, settings: { ...plan.settings, clock: 0 } } },
      { name: 'X', data: { ...plan, settings: { ...plan.settings, powerLimit: -1 } } },
      { name: 'X', data: { ...plan, settings: { ...plan.settings, outputSlack: 101 } } },
      { name: 'X', data: { ...plan, targets: [{ itemId: 'x', rate: 2, weight: -1, scale: 1 }] } },
      { name: 'X', data: { ...plan, sources: [{ ...plan.sources[0], limit: -1 }] } },
      { name: 'X', data: { ...plan, sources: [{ ...plan.sources[0], count: 1.5 }] } },
      { name: 'X', data: { ...plan, targets: Array(257).fill(plan.targets[0]) } },
    ];
    for (const payload of invalid) {
      const response = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toEqual(expect.any(String));
    }
    const clock = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'X', data: { ...plan, settings: { ...plan.settings, clock: 0 } } } });
    expect(clock.json()).toEqual({ code: 'validation.invalidPlan', params: { path: 'settings.clock', detail: 'Too small: expected number to be >=1' }, error: 'Некорректные данные плана.' });
    expect(renderMessage(clock.json(), ru)).toBe('Некорректный план: settings.clock. Too small: expected number to be >=1');
    const zero = { ...plan, sources: [{ ...plan.sources[0], limit: 0 }], settings: { ...plan.settings, powerLimit: 0 } };
    expect((await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Ноль', data: zero } })).statusCode).toBe(201);
  });

  it('защищает изменения от чужого Origin и выставляет Secure при HTTPS', async () => {
    const instance = app(':memory:', true);
    const cross = await instance.inject({ method: 'POST', url: '/api/auth/register', headers: { origin: 'https://evil.example' }, payload: { username: 'alice', password: 'correct-horse-battery' } });
    expect(cross.statusCode).toBe(403);
    const registered = await instance.inject({ method: 'POST', url: '/api/auth/register', headers: { host: 'factory.example', origin: 'https://factory.example' }, payload: { username: 'alice', password: 'correct-horse-battery' } });
    expect(registered.statusCode).toBe(201);
    expect(registered.headers['set-cookie']).toContain('Secure');
  });

  it('ограничивает частоту попыток входа и размер пароля', async () => {
    const instance = app();
    expect((await instance.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'alice', password: 'x'.repeat(129) } })).statusCode).toBe(400);
    const responses = [];
    for (let i = 0; i < 21; i++) responses.push(await instance.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: '' } }));
    expect(responses.some(response => response.statusCode === 429)).toBe(true);
  });

  it('собственные ошибки API несут стабильный код и прежний текст', async () => {
    const instance = app();
    const { cookie, user } = await register(instance);
    const missingId = '00000000-0000-4000-8000-000000000000';
    const created = (await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'A', data: plan } })).json().profile;
    await saveWorkspace(instance, cookie, worldFixture());
    const cases = [
      [403, 'api.originForbidden', { method: 'POST', url: '/api/auth/login', headers: { origin: 'https://evil.example' }, payload: {} }],
      [400, 'api.invalidFields', { method: 'POST', url: '/api/auth/login', payload: { username: 'a' } }],
      [409, 'api.usernameTaken', { method: 'POST', url: '/api/auth/register', payload: { username: 'ALICE', password: 'correct-horse-battery' } }],
      [401, 'api.invalidCredentials', { method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: 'wrong-password' } }],
      [401, 'api.loginRequired', { url: '/api/profiles' }],
      [401, 'api.worldsLoginRequired', { url: '/api/workspace' }],
      [404, 'api.notFound', { url: `/api/profiles/${missingId}`, headers: { cookie } }],
      [404, 'api.notFound', { method: 'DELETE', url: `/api/plans/${missingId}`, headers: { cookie } }],
      [409, 'api.revisionConflict', { method: 'PUT', url: `/api/profiles/${created.id}`, headers: { cookie }, payload: { name: 'A', data: plan, revision: 5 } }],
      [404, 'api.routeNotFound', { url: '/api/nothing' }],
      [409, 'api.ownerChanged', changesRequest(cookie, missingId, { worlds: [], factories: [], removedWorlds: [], removedFactories: [] })],
      [409, 'api.workspaceConflict', { method: 'PUT', url: '/api/workspace', headers: { cookie }, payload: { expectedOwnerId: user.id, revision: 7, workspace: worldFixture() } }],
    ] as const;
    for (const [status, code, request] of cases) {
      const response = await instance.inject(request);
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ code, error: API_ERRORS[code] });
      expect(renderMessage(response.json(), ru)).toBe(API_ERRORS[code]);
    }
    let limited;
    for (let i = 0; i < 21 && limited?.statusCode !== 429; i++) limited = await instance.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: 'wrong-password' } });
    expect(limited!.statusCode).toBe(429);
    expect(limited!.json()).toEqual({ code: 'api.rateLimited', error: 'Слишком много попыток. Повторите позже.' });
    const malformed = await instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie, 'content-type': 'application/json' }, payload: '{bad' });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ code: 'api.invalidRequest', error: 'Некорректный запрос.' });
  });

  it('ошибки разбора тела запроса несут код: лимит размера, тип содержимого, пустое тело', async () => {
    const instance = app();
    const { cookie } = await register(instance);
    const post = (headers: Record<string, string>, payload: string) => instance.inject({ method: 'POST', url: '/api/profiles', headers: { cookie, ...headers }, payload });
    const json = { 'content-type': 'application/json' };
    const oversized = await post(json, JSON.stringify({ name: 'A', data: { ...plan, name: 'x'.repeat(1024 * 1024) } }));
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json()).toEqual({ code: 'api.bodyTooLarge', error: 'Запрос больше 1 МиБ, сервер его не принял.' });
    const xml = await post({ 'content-type': 'application/xml' }, '<plan/>');
    expect(xml.statusCode).toBe(415);
    expect(xml.json()).toEqual({ code: 'api.unsupportedMediaType', error: 'Сервер не принимает такой тип содержимого запроса.' });
    const empty = await post(json, '');
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ code: 'api.invalidRequest', error: 'Некорректный запрос.' });
    for (const response of [oversized, xml, empty]) expect(renderMessage(response.json(), ru)).toBe(response.json().error);
    expect((await instance.inject({ url: '/api/profiles', headers: { cookie } })).json().profiles).toEqual([]);
  });

  it('тексты собственных ошибок API совпадают с языковым пакетом', () => {
    expect(Object.keys(API_ERRORS)).toHaveLength(19);
    for (const [code, error] of Object.entries(API_ERRORS)) expect(renderMessage({ code: code as keyof typeof API_ERRORS }, ru)).toBe(error);
  });

  it('хранит планы отдельно от профилей с теми же правилами владения', async () => {
    const instance = app();
    const { cookie } = await register(instance);
    const created = await instance.inject({ method: 'POST', url: '/api/plans', headers: { cookie }, payload: { name: 'План', data: plan } });
    expect(created.statusCode).toBe(201);
    const saved = created.json().plan;
    expect((await instance.inject({ url: '/api/plans', headers: { cookie } })).json()).toEqual({ plans: [saved] });
    expect((await instance.inject({ url: `/api/profiles/${saved.id}`, headers: { cookie } })).statusCode).toBe(404);
  });
});
