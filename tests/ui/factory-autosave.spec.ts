import { catalog } from './catalog';
import { expect, test, type Page, type Route } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';
import { createFactory, createWorld, emptyWorkspace, snapshotWorld, type Workspace } from '../../packages/domain/worlds';
import { applyChanges, diffWorkspace, sameRecord, type RecordRevisions, type WorkspaceChanges } from '../../packages/domain/workspaceChanges';

const WORKSPACE = 'ficsit-workspace-v1', DRAFT = 'ficsit-plan-v1', ACTIVE = 'planovy-otdel:active-factory:v1', UNSAVED = 'planovy-otdel:unsaved-factory:v1';
const PASSWORD = 'test-password-123';
const CHANGES = '/api/workspace/changes', WRITES = '**/api/workspace/changes';
const named = (name: string): Plan => ({ ...createDefaultPlan(catalog), name });
const world = createWorld(catalog, 'Основной мир', 'main', createDefaultPlan(catalog));
const seedWorkspace = (): Workspace => ({ ...emptyWorkspace(catalog.version), worlds: [world, createWorld(catalog, 'Кооператив', 'coop', createDefaultPlan(catalog))],
  factories: [createFactory(named('Сталь'), 'steel', world), createFactory(named('Моторы'), 'motors', world)] });

const planName = (page: Page) => page.getByRole('textbox', { name: 'Название плана', exact: true });
const status = (page: Page) => page.locator('.save-status');
const problem = (page: Page) => page.locator('.save-problem');
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name, exact: true }).click();
const guestWorkspace = (page: Page): Promise<Workspace> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), WORKSPACE);
const guestNames = async (page: Page) => (await guestWorkspace(page)).factories.map(f => f.name);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Начальные данные кладутся один раз: перезагрузка и вторая вкладка видят то, что записало приложение. */
async function seedGuest(page: Page, { open = 'steel', draft, workspace = seedWorkspace() }: { open?: string | null; draft?: Plan; workspace?: Workspace } = {}) {
  await page.addInitScript(({ values }) => {
    if (localStorage.getItem('test-seeded')) return;
    localStorage.setItem('test-seeded', '1');
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, { values: { [WORKSPACE]: JSON.stringify(workspace), [ACTIVE]: JSON.stringify({ owner: null, factoryId: open }), ...(draft && { [DRAFT]: JSON.stringify(draft) }) } });
}

let accounts = 0;
async function account(page: Page, { open = 'steel', workspace = seedWorkspace() }: { open?: string | null; workspace?: Workspace } = {}) {
  const username = `save-${Date.now().toString(36)}-${process.pid}-${++accounts}`;
  const registered = await page.request.post('/api/auth/register', { data: { username, password: PASSWORD } });
  expect(registered.status()).toBe(201);
  const id = (await registered.json()).user.id as string;
  const changes = diffWorkspace(emptyWorkspace(catalog.version), workspace, { worlds: {}, factories: {} });
  expect((await page.request.post(CHANGES, { data: { expectedOwnerId: id, changes } })).status()).toBe(200);
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, { key: ACTIVE, value: JSON.stringify({ owner: id, factoryId: open }) });
  return { id, username };
}
const accountWorkspace = async (page: Page): Promise<Workspace> => (await (await page.request.get('/api/workspace')).json()).workspace;
const accountNames = async (page: Page) => (await accountWorkspace(page)).factories.map(f => f.name);
const failWrites = (route: Route) => route.fulfill({ status: 500, json: { code: 'api.internalError' } });

test('гость: правка сохраняется сама, обновление открывает ту же фабрику', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await expect(status(page)).toHaveText('Основной мир / СтальСохранено в этом браузере');
  await planName(page).fill('Сталь у реки');
  await expect(status(page)).toHaveText('Основной мир / Сталь у рекиСохраняется в этом браузере');
  await expect(status(page)).toHaveText(/^Основной мир \/ Сталь у рекиСохранено в этом браузере, \d\d:\d\d$/);
  expect(await guestNames(page)).toEqual(['Сталь у реки', 'Моторы']);
  expect(Object.keys(await guestWorkspace(page)).sort()).toEqual(['catalogVersion', 'factories', 'schemaVersion', 'worlds']);
  const times = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), 'planovy-otdel:guest-saved-at:v1');
  expect(times.factories.motors).toBeNull();
  expect(Date.parse(times.factories.steel)).not.toBeNaN();
  expect(await page.evaluate(key => localStorage.getItem(key), UNSAVED)).toBeNull();
  await page.reload();
  await expect(planName(page)).toHaveValue('Сталь у реки');
  await expect(status(page)).toContainText('Сохранено');
});

test('правка и обновление через 300 мс: правка на месте и сохранена', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await planName(page).fill('Не успела');
  await page.waitForTimeout(300);
  expect(await guestNames(page)).toEqual(['Сталь', 'Моторы']);
  await page.reload();
  await expect(planName(page)).toHaveValue('Не успела');
  await expect.poll(() => guestNames(page)).toEqual(['Не успела', 'Моторы']);
  await expect(status(page)).toContainText('Сохранено');
});

test('название с пробелом и пустое название не останавливают сохранение', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await planName(page).fill('Сталь 2 ');
  await expect.poll(() => guestNames(page)).toEqual(['Сталь 2', 'Моторы']);
  await expect(planName(page)).toHaveValue('Сталь 2 ');
  await planName(page).fill('');
  await planName(page).blur();
  await expect(planName(page)).toHaveValue('Сталь 2');
  await expect(status(page)).toContainText('Сохранено');
  expect(await guestNames(page)).toEqual(['Сталь 2', 'Моторы']);
});

test('аккаунт: сервер отвечает 500 — «Не сохранено», «Повторить» сохраняет', async ({ page }) => {
  await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await page.route(WRITES, failWrites);
  await planName(page).fill('Сталь после сбоя');
  await expect(status(page)).toContainText('Не сохранено в аккаунте');
  await expect(problem(page)).toHaveRole('alert');
  await expect(problem(page)).toContainText('Сервер не ответил. Правки хранятся в этом браузере');
  await page.reload();
  await expect(planName(page)).toHaveValue('Сталь после сбоя');
  await expect(status(page)).toContainText('Не сохранено в аккаунте');
  await page.unroute(WRITES, failWrites);
  await problem(page).getByRole('button', { name: 'Повторить' }).click();
  await expect(status(page)).toContainText(/Сохранено в аккаунте, \d\d:\d\d/);
  await expect(problem(page)).toHaveCount(0);
  expect(await accountNames(page)).toEqual(['Сталь после сбоя', 'Моторы']);
});

test('запись прошла, а ответ потерян: следующая правка не конфликтует сама с собой', async ({ page }) => {
  await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  let lost = 0;
  await page.route(WRITES, async route => {
    if (lost++) return route.fallback();
    await route.fetch(); await route.abort();
  });
  await planName(page).fill('Первая');
  await expect(status(page)).toContainText('Не сохранено');
  expect(await accountNames(page)).toEqual(['Первая', 'Моторы']);
  await planName(page).fill('Вторая');
  await page.waitForTimeout(200);
  await page.reload();
  await expect(planName(page)).toHaveValue('Вторая');
  await expect.poll(() => accountNames(page)).toEqual(['Вторая', 'Моторы']);
  await expect(status(page)).toContainText('Сохранено');
});

async function conflict(page: Page) {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(planName(other)).toHaveValue('Сталь');
  await planName(page).fill('Из первой вкладки');
  await expect(status(page)).toContainText('Сохранено');
  await planName(other).fill('Из второй вкладки');
  await expect(status(other)).toContainText('Автосохранение остановлено');
  await expect(problem(other)).toHaveRole('alert');
  await expect(problem(other)).toContainText(/Фабрику изменили в другой вкладке или на другом устройстве в \d\d:\d\d\. Ваши правки/);
  expect(await guestNames(page)).toEqual(['Из первой вкладки', 'Моторы']);
  return other;
}

test('конфликт вкладок: копия оставляет обе версии', async ({ page }) => {
  const other = await conflict(page);
  await button(other, 'Сохранить мои правки копией').click();
  await expect(planName(other)).toHaveValue('Из второй вкладки (копия)');
  await expect(problem(other)).toHaveCount(0);
  expect(await guestNames(page)).toEqual(['Из первой вкладки', 'Моторы', 'Из второй вкладки (копия)']);
  await other.reload();
  await expect(planName(other)).toHaveValue('Из второй вкладки (копия)');
});

test('конфликт вкладок: свежая версия открывается вместо своих правок', async ({ page }) => {
  const other = await conflict(page);
  await button(other, 'Загрузить свежую без моих правок').click();
  await expect(planName(other)).toHaveValue('Из первой вкладки');
  await expect(problem(other)).toHaveCount(0);
  await planName(other).fill('Продолжаем');
  await expect.poll(() => guestNames(page)).toEqual(['Продолжаем', 'Моторы']);
});

test('другая фабрика и язык во второй вкладке не останавливают сохранение', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await page.evaluate(key => {
    const workspace = JSON.parse(localStorage.getItem(key)!);
    workspace.locale = 'ru'; workspace.factories[1].name = workspace.factories[1].plan.name = 'Моторы 2';
    localStorage.setItem(key, JSON.stringify(workspace));
  }, WORKSPACE);
  await planName(page).fill('Сталь 2');
  await expect.poll(() => guestNames(page)).toEqual(['Сталь 2', 'Моторы 2']);
  await expect(problem(page)).toHaveCount(0);
});

test('аккаунт: уходит одна запись фабрики; чужая смена языка и правка другой фабрики не требуют перечитывания', async ({ page }) => {
  const { id } = await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  const stored = await (await page.request.get('/api/workspace')).json();
  const theirs = structuredClone(stored.workspace) as Workspace;
  theirs.locale = 'en'; theirs.factories[1]!.name = theirs.factories[1]!.plan.name = 'Моторы 2';
  expect((await page.request.post(CHANGES, { data: { expectedOwnerId: id, changes: diffWorkspace(stored.workspace, theirs, stored.revisions) } })).status()).toBe(200);
  const reads: string[] = [], sent: WorkspaceChanges[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/workspace')) reads.push(request.method());
    if (request.url().endsWith(CHANGES)) sent.push(request.postDataJSON().changes);
  });
  await planName(page).fill('Сталь 2');
  await expect(status(page)).toContainText(/Сохранено в аккаунте, \d\d:\d\d/);
  expect(reads).toEqual([]);
  expect(sent.map(changes => [changes.worlds.length, changes.factories.map(c => c.factory.id), changes.locale])).toEqual([[0, ['steel'], undefined]]);
  const saved = await (await page.request.get('/api/workspace')).json();
  expect(saved.workspace.factories.map((f: { name: string }) => f.name)).toEqual(['Сталь 2', 'Моторы 2']);
  expect(saved.workspace.locale).toBe('en');
  expect(saved.revisions.factories).toEqual({ steel: 2, motors: 2 });
});

test('аккаунт: конфликт называет время чужой правки', async ({ page }) => {
  const { id } = await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  const stored = await (await page.request.get('/api/workspace')).json();
  const theirs = structuredClone(stored.workspace) as Workspace;
  theirs.factories[0]!.name = theirs.factories[0]!.plan.name = 'Чужая сталь';
  expect((await page.request.post(CHANGES, { data: { expectedOwnerId: id, changes: diffWorkspace(stored.workspace, theirs, stored.revisions) } })).status()).toBe(200);
  await planName(page).fill('Моя сталь');
  await expect(status(page)).toContainText('Автосохранение остановлено');
  await expect(problem(page)).toContainText(/на другом устройстве в \d\d:\d\d\. Ваши правки/);
  expect(await accountNames(page)).toEqual(['Чужая сталь', 'Моторы']);
});

test('сервер прежней версии отвечает без ревизий записей: ошибка загрузки, запись не уходит', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/session', route => route.fulfill({ json: { user: { id: OWNER, username: 'fake' } } }));
  await page.route('**/api/profiles', route => route.fulfill({ json: { profiles: [] } }));
  await page.route('**/api/workspace', route => route.fulfill({ json: { ownerId: OWNER, revision: 3, workspace: seedWorkspace() } }));
  await page.route(WRITES, route => { writes++; return route.fulfill({ status: 500, json: {} }); });
  await page.goto('/');
  await nav(page, 'Миры и фабрики');
  await expect(page.locator('.worlds-view').getByRole('alert')).toContainText('Ошибка загрузки рабочего пространства');
  await expect(page.locator('.worlds-view')).not.toContainText('Моторы');
  expect(writes).toBe(0);
});

test('фабрику удалили в другом месте: сама она не воскресает, правки уходят копией', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await page.evaluate(key => {
    const workspace = JSON.parse(localStorage.getItem(key)!);
    workspace.factories.shift();
    localStorage.setItem(key, JSON.stringify(workspace));
  }, WORKSPACE);
  await planName(page).fill('Удалённая');
  await expect(problem(page)).toContainText('Фабрику удалили');
  expect(await guestNames(page)).toEqual(['Моторы']);
  await button(page, 'Сохранить мои правки копией').click();
  await expect.poll(() => guestNames(page)).toEqual(['Моторы', 'Удалённая (копия)']);
});

test('запомненной фабрики больше нет: открыт план без фабрики и сообщение', async ({ page }) => {
  await seedGuest(page, { open: 'missing', draft: named('Личный черновик') }); await page.goto('/');
  await expect(planName(page)).toHaveValue('Личный черновик');
  await expect(page.locator('.toast')).toContainText('больше нет');
  await expect(status(page)).toHaveText('План без фабрики');
});

test('«Новая фабрика» создаётся в мире открытой и включает его рецепты', async ({ page }) => {
  const workspace = seedWorkspace(), coop = { ...workspace.worlds[1]!, unlockedRecipeIds: workspace.worlds[1]!.unlockedRecipeIds.slice(0, 40) };
  workspace.worlds[1] = coop; workspace.factories[0] = createFactory(named('Сталь'), 'steel', coop);
  await seedGuest(page, { workspace }); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Миры и фабрики');
  await expect(button(page, 'Новая фабрика в мире Кооператив')).toHaveClass(/primary-button/);
  await expect(button(page, 'Новая фабрика в мире Основной мир')).toHaveClass(/secondary-button/);
  await button(page, 'Новая фабрика в мире Кооператив').click();
  await page.getByRole('textbox', { name: 'Название', exact: true }).fill('Провод');
  await button(page, 'Создать и открыть').click();
  await expect.poll(async () => (await guestWorkspace(page)).factories.length).toBe(3);
  const created = (await guestWorkspace(page)).factories[2]!;
  expect(created).toMatchObject({ worldId: 'coop', name: 'Провод' });
  expect(created.plan.settings.enabledRecipeIds).toEqual(coop.unlockedRecipeIds);
  expect(created.plan.world?.unlockedRecipeIds).toEqual(coop.unlockedRecipeIds);
  await expect(status(page)).toContainText(`Кооператив / ${created.name}`);
});

test('план без фабрики в аккаунте: строка на расчёте и «Сохранить как фабрику» в выбранном мире', async ({ page }) => {
  await account(page, { open: null });
  await page.goto('/');
  await expect(status(page)).toHaveText('План не сохранён в аккаунте');
  const notice = page.locator('.draft-notice');
  await expect(notice).toContainText('Он есть только в этом браузере');
  await planName(page).fill('Из черновика');
  await notice.getByLabel('Мир', { exact: true }).selectOption({ label: 'Кооператив' });
  await notice.getByRole('button', { name: 'Сохранить как фабрику' }).click();
  await expect(status(page)).toContainText('Кооператив / Из черновикаСохранено в аккаунте');
  await expect(notice).toHaveCount(0);
  expect((await accountWorkspace(page)).factories[2]).toMatchObject({ name: 'Из черновика', worldId: 'coop' });
});

test('открытие фабрики поверх черновика требует выбора', async ({ page }) => {
  const draft = named('Черновик'); draft.targets[0]!.rate = 77;
  await seedGuest(page, { open: null, draft }); await page.goto('/');
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Сталь').click();
  const ask = page.getByRole('region', { name: 'Несохранённые правки' });
  await expect(ask).toContainText('План «Черновик» не сохранён как фабрика');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  await expect(button(page, 'Открыть Сталь')).toBeFocused();
  await expect(planName(page)).toHaveValue('Черновик');
  await button(page, 'Новая фабрика в мире Основной мир').click();
  await button(page, 'Создать и открыть').click();
  await ask.getByRole('button', { name: 'Сохранить как фабрику' }).click();
  await expect(page.locator('.draft-notice')).toBeVisible();
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Сталь').click();
  await ask.getByRole('button', { name: 'Открыть и заменить план' }).click();
  await expect(planName(page)).toHaveValue('Сталь');
  await expect(ask).toHaveCount(0);
});

test('открытие другой фабрики: правка записывается сразу, при сбое записи нужен выбор', async ({ page }) => {
  await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await planName(page).fill('Сталь 2');
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Моторы').click();
  await expect(planName(page)).toHaveValue('Моторы');
  expect(await accountNames(page)).toEqual(['Сталь 2', 'Моторы']);
  await page.route(WRITES, failWrites);
  await planName(page).fill('Моторы 2');
  await button(page, 'Открыть Сталь 2').click();
  const ask = page.getByRole('region', { name: 'Несохранённые правки' });
  await expect(ask).toContainText('Правки в «Моторы 2» не сохранены');
  await page.unroute(WRITES, failWrites);
  await ask.getByRole('button', { name: 'Сохранить и продолжить' }).click();
  await expect(planName(page)).toHaveValue('Сталь 2');
  expect(await accountNames(page)).toEqual(['Сталь 2', 'Моторы 2']);
  await page.route(WRITES, failWrites);
  await planName(page).fill('Лишняя правка');
  await button(page, 'Открыть Моторы 2').click();
  await ask.getByRole('button', { name: 'Продолжить без моих правок' }).click();
  await expect(planName(page)).toHaveValue('Моторы 2');
  await page.unroute(WRITES, failWrites);
  await button(page, 'Открыть Сталь 2').click();
  await expect(planName(page)).toHaveValue('Сталь 2');
});

test('быстрая настройка сразу после правки: применяется, правка сохранена, конфликта нет', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Рецепты');
  await page.getByText('Быстрая настройка по прогрессу', { exact: true }).click();
  await planName(page).fill('Перед настройкой');
  await button(page, 'Добавить все подходящие альтернативы').click();
  const preview = page.getByRole('region', { name: 'Просмотр настройки рецептов' });
  await expect(preview).toBeVisible();
  await expect(status(page)).toContainText('Сохранено');
  const apply = preview.locator('.primary-button');
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect.poll(async () => (await guestWorkspace(page)).worlds[0]!.revision).toBe(2);
  expect((await guestWorkspace(page)).factories[0]!.name).toBe('Перед настройкой');
  await planName(page).fill('После настройки');
  await expect.poll(() => guestNames(page)).toEqual(['После настройки', 'Моторы']);
  const saved = await guestWorkspace(page);
  expect(saved.factories[0]!.plan.world?.revision).toBe(2);
  await expect(problem(page)).toHaveCount(0);
});

test('быстрая настройка записывает и правку, сделанную прямо перед ней', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Рецепты');
  await page.getByText('Быстрая настройка по прогрессу', { exact: true }).click();
  await planName(page).fill('Сразу');
  await button(page, 'Добавить все подходящие альтернативы').click();
  await page.getByRole('region', { name: 'Просмотр настройки рецептов' }).locator('.primary-button').click();
  await expect.poll(async () => (await guestWorkspace(page)).worlds[0]!.revision).toBe(2);
  expect((await guestWorkspace(page)).factories[0]!.name).toBe('Сразу');
  await page.waitForTimeout(1800);
  await expect(status(page)).toContainText('Сохранено');
});

test('сброс и импорт сначала записывают фабрику и больше её не меняют', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await planName(page).fill('Перед сбросом');
  await button(page, 'Сбросить план').click();
  await button(page, 'Сбросить').click();
  await expect(status(page)).toHaveText('План без фабрики');
  expect(await guestNames(page)).toEqual(['Перед сбросом', 'Моторы']);
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Перед сбросом').click();
  await planName(page).fill('Перед импортом');
  await page.getByLabel('Файл плана JSON', { exact: true }).setInputFiles({ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(named('Из файла'))) });
  await expect(planName(page)).toHaveValue('Из файла');
  await planName(page).fill('Черновик из файла');
  await page.waitForTimeout(1800);
  expect(await guestNames(page)).toEqual(['Перед импортом', 'Моторы']);
  await page.reload();
  await expect(planName(page)).toHaveValue('Черновик из файла');
});

test('открытие профиля сначала записывает фабрику', async ({ page }) => {
  await account(page);
  expect((await page.request.post('/api/profiles', { data: { name: 'Профиль', data: named('Профиль') } })).status()).toBe(201);
  await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Профили');
  await expect(page.getByRole('heading', { name: 'Профиль', exact: true })).toBeVisible();
  await planName(page).fill('Перед профилем');
  await page.locator('.saved-profile').getByRole('button', { name: 'Открыть' }).click();
  await expect(planName(page)).toHaveValue('Профиль');
  expect(await accountNames(page)).toEqual(['Перед профилем', 'Моторы']);
});

test('сервер не ответил, кто вошёл: ошибка с «Повторить», гостевых фабрик нет, план считается', async ({ page }) => {
  await seedGuest(page, { open: null });
  await account(page);
  await page.addInitScript(key => { if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', '1'); localStorage.setItem(key.active, key.value); } }, { active: ACTIVE, value: JSON.stringify({ owner: 'someone', factoryId: 'steel' }) });
  const broken = (route: Route) => route.fulfill({ status: 500, json: {} });
  await page.route('**/api/session', broken);
  await page.goto('/');
  await expect(problem(page)).toContainText('Сервер не ответил, кто вошёл в аккаунт');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.result-board').or(page.getByRole('button', { name: /^(Выбрать|Показать|Принять)/ }).first()).first()).toBeVisible({ timeout: 30_000 });
  await nav(page, 'Миры и фабрики');
  await expect(button(page, 'Открыть Сталь')).toHaveCount(0);
  await nav(page, 'Цели и ограничения');
  await page.unroute('**/api/session', broken);
  await problem(page).getByRole('button', { name: 'Повторить' }).click();
  await expect(problem(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('План не сохранён в аккаунте');
});

test('выход из аккаунта сразу после правки сохраняет её', async ({ page }) => {
  const { username } = await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Профили');
  await expect(button(page, 'Выйти')).toBeEnabled();
  await planName(page).fill('Перед выходом');
  await button(page, 'Выйти').click();
  await expect(button(page, 'Войти')).toBeVisible();
  await page.request.post('/api/auth/login', { data: { username, password: PASSWORD } });
  expect(await accountNames(page)).toEqual(['Перед выходом', 'Моторы']);
});

test('выход при сбое записи: вопрос, а после нового входа правка возвращается', async ({ page }) => {
  const { username } = await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Профили');
  await expect(button(page, 'Выйти')).toBeEnabled();
  await page.route(WRITES, failWrites);
  await planName(page).fill('Не записана');
  await button(page, 'Выйти').click();
  const ask = page.getByRole('group', { name: 'Выход без сохранения' });
  await expect(ask).toContainText('копия плана останется в этом браузере');
  await ask.getByRole('button', { name: 'Повторить' }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Выйти всё равно' }).click();
  await expect(button(page, 'Войти')).toBeVisible();
  await expect(planName(page)).not.toHaveValue('Не записана');
  await page.unroute(WRITES, failWrites);
  await page.getByRole('textbox', { name: 'Логин', exact: true }).fill(username);
  await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
  await button(page, 'Войти').click();
  await expect(button(page, 'Выйти')).toBeVisible();
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Сталь').click();
  await expect(planName(page)).toHaveValue('Не записана');
  await expect.poll(() => accountNames(page)).toEqual(['Не записана', 'Моторы']);
});

test('отдельный заказ ничего не пишет в фабрику, после возврата она читается из хранилища', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await planName(page).fill('Перед заказом');
  await button(page, 'Рассчитать по продукту').click();
  await button(page, 'Расширенные настройки').click();
  await expect(page.locator('.order-session')).toBeVisible();
  await expect(status(page)).toHaveCount(0);
  await planName(page).fill('Заказ');
  await page.waitForTimeout(1800);
  expect(await guestNames(page)).toEqual(['Перед заказом', 'Моторы']);
  await page.evaluate(key => {
    const workspace = JSON.parse(localStorage.getItem(key)!);
    workspace.factories[0].name = workspace.factories[0].plan.name = 'Из другой вкладки';
    localStorage.setItem(key, JSON.stringify(workspace));
  }, WORKSPACE);
  await button(page, 'Вернуться к своей фабрике').click();
  await expect(planName(page)).toHaveValue('Из другой вкладки');
  await expect(problem(page)).toHaveCount(0);
  expect(await guestNames(page)).toEqual(['Из другой вкладки', 'Моторы']);
});

test('390 px: состояние и полоса сбоя видны, переполнения нет', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await planName(page).fill('Очень длинное название фабрики на северном плато у водопада');
  await expect(status(page)).toContainText('Сохранено');
  await expect(page.locator('.save-status-what')).toBeInViewport({ ratio: 1 });
  await fits();
  await page.evaluate(() => window.scrollTo(0, 1500));
  await expect(page.locator('.save-status-what')).toBeInViewport({ ratio: 1 });
  await page.route(WRITES, failWrites);
  await planName(page).fill('Сбой');
  await expect(problem(page)).toBeVisible();
  await fits();
});

const OWNER = '11111111-1111-4111-8111-111111111111';
/** Сервер с ревизиями записей, у которого можно задержать запись, потерять ответ, уронить её применить уже после обрыва связи (`late`) или отказывать после ближайшей (`last`). */
async function fakeAccount(page: Page) {
  const seeded = seedWorkspace();
  const server = { workspace: seeded, delay: 0, onLost: () => {}, mode: 'ok' as 'ok' | 'down' | 'lose' | 'hang' | 'late' | 'last', names: () => server.workspace.factories.map(f => f.name),
    revisions: { worlds: Object.fromEntries(seeded.worlds.map(w => [w.id, 1])), factories: Object.fromEntries(seeded.factories.map(f => [f.id, 1])) } as RecordRevisions,
    /** Чужая запись: пространство заменяется, ревизии изменённых записей растут. */
    put: (next: Workspace) => { server.apply(diffWorkspace(server.workspace, next, server.revisions)); },
    apply: (changes: WorkspaceChanges) => {
      server.workspace = applyChanges(server.workspace, changes);
      const bump = (list: 'worlds' | 'factories', ids: string[]) => { for (const id of ids) server.revisions[list][id] = (server.revisions[list][id] ?? 0) + 1; };
      bump('worlds', changes.worlds.map(c => c.world.id)); bump('factories', changes.factories.map(c => c.factory.id));
      for (const { id } of changes.removedWorlds) delete server.revisions.worlds[id];
      for (const { id } of changes.removedFactories) delete server.revisions.factories[id];
    } };
  const elsewhere = (name: string, rate: number) => {
    const next = structuredClone(server.workspace), factory = next.factories[0]!;
    factory.name = factory.plan.name = name; factory.plan.targets[0]!.rate = rate;
    server.put(next);
  };
  const times = () => ({ worlds: Object.fromEntries(server.workspace.worlds.map(w => [w.id, null])), factories: Object.fromEntries(server.workspace.factories.map(f => [f.id, null])) });
  /** Как настоящий сервер: повтор уже записанных данных — не конфликт. */
  const pending = (changes: WorkspaceChanges): WorkspaceChanges | null => {
    const stale = <T extends { id: string }>(list: 'worlds' | 'factories', saved: T[], incoming: { base: number; record: T }[], removed: { id: string; base: number }[]) => {
      const keep = incoming.filter(c => (server.revisions[list][c.record.id] ?? 0) === c.base);
      const lost = incoming.filter(c => !keep.includes(c) && !sameRecord(saved.find(r => r.id === c.record.id), c.record));
      const gone = removed.filter(r => saved.some(record => record.id === r.id));
      return { keep, gone, conflict: lost.length > 0 || gone.some(r => server.revisions[list][r.id] !== r.base) };
    };
    const worlds = stale('worlds', server.workspace.worlds, changes.worlds.map(c => ({ base: c.base, record: c.world })), changes.removedWorlds);
    const factories = stale('factories', server.workspace.factories, changes.factories.map(c => ({ base: c.base, record: c.factory })), changes.removedFactories);
    if (worlds.conflict || factories.conflict) return null;
    return { ...changes, worlds: worlds.keep.map(c => ({ base: c.base, world: c.record })), factories: factories.keep.map(c => ({ base: c.base, factory: c.record })), removedWorlds: worlds.gone, removedFactories: factories.gone };
  };
  await page.route('**/api/session', route => route.fulfill({ json: { user: { id: OWNER, username: 'fake' } } }));
  await page.route('**/api/profiles', route => route.fulfill({ json: { profiles: [] } }));
  await page.route('**/api/workspace', route => server.mode === 'down' ? route.fulfill({ status: 500, json: { code: 'api.internalError' } })
    : route.fulfill({ json: { ownerId: OWNER, workspace: server.workspace, revisions: server.revisions, savedAt: times() } }));
  await page.route(WRITES, async route => {
    if (server.mode === 'down') return route.fulfill({ status: 500, json: { code: 'api.internalError' } });
    if (server.mode === 'hang') return;
    const { changes } = route.request().postDataJSON() as { changes: WorkspaceChanges };
    const late = server.mode === 'late';
    if (late) { server.mode = 'ok'; void route.abort(); await new Promise(resolve => setTimeout(resolve, 4000)); }
    else if (server.delay) await new Promise(resolve => setTimeout(resolve, server.delay));
    const accepted = pending(changes);
    if (accepted) server.apply(accepted);
    if (late) return;
    if (!accepted) return route.fulfill({ status: 409, json: { code: 'api.recordConflict' } });
    if (server.mode === 'last') server.mode = 'down';
    if (server.mode === 'lose') { server.mode = 'ok'; server.onLost(); return route.abort(); }
    const at = new Date().toISOString();
    const answer = <T,>(value: (list: 'worlds' | 'factories', id: string) => T) => ({
      worlds: Object.fromEntries(changes.worlds.map(c => [c.world.id, value('worlds', c.world.id)])),
      factories: Object.fromEntries(changes.factories.map(c => [c.factory.id, value('factories', c.factory.id)])),
    });
    return route.fulfill({ json: { ownerId: OWNER, revisions: answer((list, id) => server.revisions[list][id]), savedAt: answer(() => at) } });
  });
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, { key: ACTIVE, value: JSON.stringify({ owner: OWNER, factoryId: 'steel' }) });
  await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  return { server, elsewhere };
}
async function applySetup(page: Page) {
  await nav(page, 'Рецепты');
  await page.getByText('Быстрая настройка по прогрессу', { exact: true }).click();
  await button(page, 'Добавить все подходящие альтернативы').click();
  await page.getByRole('region', { name: 'Просмотр настройки рецептов' }).locator('.primary-button').click();
}
const settled = (page: Page) => expect(status(page)).toContainText('Сохранено в аккаунте');
const focusedTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

test('быстрая настройка не перезаписывает чужую версию фабрики, а показывает конфликт', async ({ page }) => {
  const { server, elsewhere } = await fakeAccount(page);
  elsewhere('Чужая', 777);
  await applySetup(page);
  await expect(problem(page)).toContainText('Фабрику изменили в другой вкладке');
  await page.waitForTimeout(1800);
  expect(server.names()).toEqual(['Чужая', 'Моторы']);
  expect(server.workspace.factories[0]!.plan.targets[0]!.rate).toBe(777);
});

test('ответ на быструю настройку потерян: запись находится в хранилище, и следующая правка не конфликтует', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'lose';
  await applySetup(page);
  await expect(page.locator('.recipe-setup').getByRole('status')).toBeVisible();
  await expect(page.locator('.recipe-setup').getByRole('alert')).toHaveCount(0);
  await planName(page).fill('После');
  await expect.poll(server.names).toEqual(['После', 'Моторы']);
  await expect(problem(page)).toHaveCount(0);
});

for (const reload of [false, true]) test(`ответ потерян, правка отменена${reload ? ', страница обновлена' : ''}: на сервере то же, что на экране`, async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'lose';
  await planName(page).fill('Б');
  await expect(problem(page)).toBeVisible();
  expect(server.names()[0]).toBe('Б');
  await planName(page).fill('Сталь');
  if (reload) { await page.waitForTimeout(200); await page.reload(); await expect(planName(page)).toHaveValue('Сталь'); }
  await expect.poll(server.names).toEqual(['Сталь', 'Моторы']);
  await settled(page);
  await planName(page).fill('В');
  await expect.poll(server.names).toEqual(['В', 'Моторы']);
});

test('две записи без ответа и обновление страницы: ложного конфликта нет', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'lose';
  await planName(page).fill('Б');
  await expect(problem(page)).toBeVisible();
  server.mode = 'down';
  await planName(page).fill('В');
  await expect(status(page)).toContainText('Сохраняется');
  await expect(status(page)).toContainText('Не сохранено');
  server.mode = 'ok';
  await page.reload();
  await expect.poll(server.names).toEqual(['В', 'Моторы']);
  await settled(page);
});

test('исправленный после отказа план переживает обновление, об отклонённом сказано прямо', async ({ page }) => {
  await fakeAccount(page);
  await planName(page).fill('Много правок');
  const minimum = page.getByLabel('Минимум продукта 1', { exact: true }), maximum = page.getByLabel('Максимум продукта 1', { exact: true });
  await page.getByRole('checkbox', { name: 'Без максимума продукта 1', exact: true }).uncheck();
  await maximum.fill('100');
  await minimum.fill('500');
  await expect(problem(page)).toContainText('План не прошёл проверку');
  await expect(problem(page)).toContainText('есть только на этой странице');
  await minimum.fill('5');
  await page.waitForTimeout(200);
  await page.reload();
  await expect(planName(page)).toHaveValue('Много правок');
  await expect(minimum).toHaveValue('5');
});

test('пока создаётся фабрика или копия, план не принимает правок, которые пропали бы', async ({ page }) => {
  const { server, elsewhere } = await fakeAccount(page), main = page.locator('main');
  server.delay = 1200;
  await nav(page, 'Миры и фабрики');
  await button(page, 'Новая фабрика в мире Основной мир').click();
  await button(page, 'Создать и открыть').click();
  await expect(main).toHaveAttribute('inert');
  await expect.poll(() => server.workspace.factories.length).toBe(3);
  await expect(main).not.toHaveAttribute('inert');
  await expect(page.getByRole('heading', { name: /^Новая фабрика/, level: 3 })).toBeFocused();
  server.delay = 0;
  await button(page, 'Открыть Сталь').click();
  await expect(planName(page)).toHaveValue('Сталь');
  elsewhere('Чужая', 5);
  await planName(page).fill('Моя');
  server.delay = 1200;
  await button(page, 'Сохранить мои правки копией').click();
  await expect(main).toHaveAttribute('inert');
  await expect(planName(page)).toHaveValue('Моя (копия)');
  await expect(main).not.toHaveAttribute('inert');
  await expect.poll(() => focusedTag(page)).toBe('MAIN');
});

test('правки только на странице: заказ, ссылка и перечитывание их не выбрасывают', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  server.mode = 'down';
  await planName(page).fill('Только здесь');
  await expect(problem(page)).toContainText('есть только на этой странице');
  const refused = page.getByText('Правки фабрики не сохранены нигде', { exact: false });
  await button(page, 'Рассчитать по продукту').click();
  await button(page, 'Расширенные настройки').click();
  await expect(refused).toBeVisible();
  await expect(page.locator('.order-session')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#order=x'; });
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
  server.mode = 'ok';
  await expect(planName(page)).toHaveValue('Только здесь');
  await button(page, 'Повторить').click();
  await expect.poll(server.names).toEqual(['Только здесь', 'Моторы']);
  await expect.poll(() => focusedTag(page)).toBe('MAIN');
});

test('конфликт и недоступный сервер: пока загрузка не удалась, выбора нет, потом он возвращается вместе с правкой', async ({ page }) => {
  const { server, elsewhere } = await fakeAccount(page);
  elsewhere('Чужая', 5);
  await planName(page).fill('Моя');
  await expect(button(page, 'Сохранить мои правки копией')).toBeVisible();
  server.mode = 'down';
  await page.reload();
  await nav(page, 'Миры и фабрики');
  const alert = page.locator('.worlds-view').getByRole('alert').first();
  await expect(alert).toBeVisible();
  await expect(problem(page)).toHaveCount(0);
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  server.mode = 'ok';
  await button(page, 'Загрузить рабочее пространство заново').click();
  await expect(planName(page)).toHaveValue('Моя');
  await button(page, 'Сохранить мои правки копией').click();
  await expect.poll(server.names).toEqual(['Чужая', 'Моторы', 'Моя (копия)']);
});

test('быстрая настройка: цель и включённые рецепты сохранены, пока она пишется, экран не принимает правок', async ({ page }) => {
  const { server } = await fakeAccount(page), recipes = () => server.workspace.factories[0]!.plan.settings.enabledRecipeIds.length, before = recipes();
  await page.getByLabel('Минимум продукта 1', { exact: true }).fill('7');
  server.delay = 1000;
  await applySetup(page);
  await expect(page.locator('main')).toHaveAttribute('inert');
  await expect.poll(recipes).toBeGreaterThan(before);
  const applied = recipes();
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  await planName(page).fill('После настройки');
  await expect.poll(server.names).toEqual(['После настройки', 'Моторы']);
  expect(recipes()).toBe(applied);
  expect(server.workspace.factories[0]!.plan.targets[0]!.minRate).toBe(7);
});

test('сервер недоступен: полоса сбоя не мигает от правок, копия в браузере не растёт', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'down';
  await planName(page).fill('Правка 0');
  await expect(problem(page)).toBeVisible();
  await page.evaluate(() => {
    const strip = document.querySelector('.save-problem')!;
    new MutationObserver(() => { if (!strip.isConnected) document.body.dataset.blinked = '1'; }).observe(document.body, { childList: true, subtree: true });
  });
  const size = () => page.evaluate(key => localStorage.getItem(key)!.length, UNSAVED);
  const failures = async (from: number, to: number) => {
    for (let i = from; i <= to; i++) {
      await planName(page).fill(`Правка ${i}`);
      await expect(status(page)).toContainText('Сохраняется');
      await button(page, 'Повторить').click();
      await expect(status(page)).toContainText('Не сохранено');
    }
  };
  await failures(1, 2);
  const small = await size();
  await failures(3, 6);
  expect(await size()).toBeLessThan(small * 1.2);
  expect(await page.evaluate(() => document.body.dataset.blinked)).toBeUndefined();
  await expect.poll(() => focusedTag(page)).toBe('BUTTON');
});

test('копия не поместилась, затем правка сохранилась: прежняя копия не возвращается ложным конфликтом', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'down';
  await planName(page).fill('Раньше');
  await expect(problem(page)).toBeVisible();
  await page.evaluate(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) { if (name === key) throw new DOMException('full', 'QuotaExceededError'); write.call(this, name, value); };
  }, UNSAVED);
  await planName(page).fill('Не поместилась');
  await expect(problem(page)).toContainText('есть только на этой странице');
  server.mode = 'ok';
  await planName(page).fill('Итог');
  await settled(page);
  await page.reload();
  await expect(planName(page)).toHaveValue('Итог');
  await settled(page);
  await expect(problem(page)).toHaveCount(0);
});

test('зависший сервер: выход предлагает выбор, а не ждёт', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'hang';
  await planName(page).fill('Висит');
  await nav(page, 'Профили');
  await button(page, 'Выйти').click();
  await expect(page.getByRole('group', { name: 'Выход без сохранения' })).toBeVisible({ timeout: 15_000 });
});

test('отброшенные во время записи правки не возвращаются', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await nav(page, 'Миры и фабрики');
  server.mode = 'down';
  await planName(page).fill('Х');
  await button(page, 'Открыть Моторы').click();
  const ask = page.getByRole('region', { name: 'Несохранённые правки' }), discard = ask.getByRole('button', { name: 'Продолжить без моих правок' });
  await expect(discard).toBeVisible();
  server.mode = 'ok'; server.delay = 2500;
  await planName(page).fill('Х2');
  await button(page, 'Повторить').click();
  await planName(page).fill('Х3');
  await discard.click();
  await expect(planName(page)).toHaveValue('Моторы');
  await expect.poll(server.names).toEqual(['Х2', 'Моторы']);
  await page.waitForTimeout(500);
  expect(await page.evaluate(key => localStorage.getItem(key), UNSAVED)).toBeNull();
});

test('вопрос о правках исчезает, когда сбой решён в полосе; Escape его отменяет', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await nav(page, 'Миры и фабрики');
  server.mode = 'down';
  await planName(page).fill('Х');
  const ask = page.getByRole('region', { name: 'Несохранённые правки' });
  await button(page, 'Открыть Моторы').click();
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(button(page, 'Открыть Моторы')).toBeFocused();
  await button(page, 'Открыть Моторы').click();
  await expect(ask).toBeVisible();
  server.mode = 'ok';
  await button(page, 'Повторить').click();
  await settled(page);
  await expect(ask).toHaveCount(0);
});

test('гость без миров: «Сохранить как фабрику» из вопроса приводит к сохранению', async ({ page }) => {
  const draft = named('Черновик'); draft.targets[0]!.rate = 77;
  await seedGuest(page, { open: null, draft, workspace: emptyWorkspace(catalog.version) }); await page.goto('/');
  await expect(planName(page)).toHaveValue('Черновик');
  await expect(page.locator('.draft-notice')).toHaveCount(0);
  await nav(page, 'Миры и фабрики');
  await button(page, 'Создать мир').click();
  await button(page, 'Новая фабрика в мире Новое прохождение').click();
  await button(page, 'Создать и открыть').click();
  await page.getByRole('region', { name: 'Несохранённые правки' }).getByRole('button', { name: 'Сохранить как фабрику' }).click();
  await page.locator('.draft-notice').getByRole('button', { name: 'Сохранить как фабрику' }).click();
  await expect.poll(() => guestNames(page)).toEqual(['Черновик']);
});

test('сбой загрузки пространства: одна полоса, её «Повторить» открывает ту же фабрику, фокус не теряется', async ({ page }) => {
  const { server } = await fakeAccount(page);
  const refuse = (route: Route) => route.fulfill({ status: 502, body: 'Bad Gateway' });
  await page.route('**/api/workspace', refuse);
  await page.reload();
  await nav(page, 'Миры и фабрики');
  await expect(page.locator('.worlds-view').getByRole('alert')).toContainText('Ошибка загрузки');
  await expect(page.locator('.factory-row')).toHaveCount(0);
  await nav(page, 'Цели и ограничения');
  await expect(planName(page)).not.toHaveValue('Сталь');
  await expect(problem(page)).toHaveCount(1);
  await page.waitForTimeout(1800);
  await expect(problem(page)).toHaveCount(1);
  await expect(problem(page)).toContainText('Ошибка загрузки');
  await page.unroute('**/api/workspace', refuse);
  await button(page, 'Повторить').click();
  await expect(planName(page)).toHaveValue('Сталь');
  expect(server.names()).toEqual(['Сталь', 'Моторы']);
  await expect(problem(page)).toHaveCount(0);
  await expect.poll(() => focusedTag(page)).toBe('MAIN');
});

test('800 px: имя открытой фабрики видно, крупный текст не выходит за край', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await fakeAccount(page);
  await planName(page).fill('Тяжёлые модульные каркасы на северном плато у водопада');
  await settled(page);
  expect((await page.locator('.save-status-name').boundingBox())!.width).toBeGreaterThan(120);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const right = await page.locator('.save-status').evaluate(node => node.getBoundingClientRect().right);
  expect(right).toBeLessThanOrEqual((await page.locator('.language-trigger').boundingBox())!.x);
  expect((await page.locator('.topbar-line').evaluate(node => node.scrollWidth - node.clientWidth))).toBeLessThanOrEqual(0);
});

test('1440 px: длинное имя не переносит строку сохранения под крошки', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await fakeAccount(page);
  await planName(page).fill('Тяжёлые модульные каркасы '.repeat(4).slice(0, 99));
  await settled(page);
  const middle = async (selector: string) => { const box = (await page.locator(selector).boundingBox())!; return box.y + box.height / 2; };
  expect(Math.abs(await middle('.save-status') - await middle('.breadcrumbs'))).toBeLessThan(2);
});

test('план без фабрики: с другого экрана к нему ведёт кнопка', async ({ page }) => {
  await seedGuest(page, { open: null }); await page.goto('/');
  await nav(page, 'Рецепты');
  await status(page).getByRole('button', { name: 'Перейти к плану' }).click();
  await expect(page.locator('.draft-notice')).toBeVisible();
  await expect(status(page).getByRole('button')).toHaveCount(0);
});

test('сервер не отвечает вовсе: через 30 с запись считается неудавшейся, экран не остаётся заблокированным', async ({ page }) => {
  await page.clock.install();
  const { server } = await fakeAccount(page);
  server.mode = 'hang';
  await planName(page).fill('Без ответа');
  await page.clock.fastForward(1600);
  await expect(status(page)).toContainText('Сохраняется');
  await page.clock.fastForward(31_000);
  await expect(problem(page)).toContainText('Сервер не ответил');
});

test('«Сохранить копию» не принимает правок уже во время записи: в копию они не попали бы', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await nav(page, 'Миры и фабрики');
  server.delay = 1000;
  await planName(page).fill('Раз');
  await button(page, 'Сохранить копию: Сталь').click();
  await expect(page.locator('main')).toHaveAttribute('inert');
  expect(server.names()).toEqual(['Сталь', 'Моторы']);
  await expect.poll(server.names).toEqual(['Раз', 'Моторы', 'Раз (копия)']);
});

test('фабрику закрыли и открыли снова: поздний ответ не затирает новую копию правок', async ({ page }) => {
  const { server } = await fakeAccount(page), copy = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).entries[0].plan.name, UNSAVED);
  server.delay = 7000; server.mode = 'last';
  await planName(page).fill('А');
  await page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith(CHANGES));
  await planName(page).fill('Б');
  await button(page, 'Сбросить план').click();
  await button(page, 'Сбросить').click();
  await expect(planName(page)).not.toHaveValue('Б');
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Сталь').click();
  await expect(planName(page)).toHaveValue('Б');
  await planName(page).fill('В');
  await expect.poll(server.names, { timeout: 10_000 }).toEqual(['А', 'Моторы']);
  await expect(status(page)).toContainText('Не сохранено');
  expect(await copy()).toBe('В');
});

test('отброшенные правки с пробелом в конце имени не возвращаются после обновления', async ({ page }) => {
  const { server, elsewhere } = await fakeAccount(page);
  server.mode = 'down';
  await planName(page).fill('Моя ');
  await expect(problem(page)).toBeVisible();
  elsewhere('Чужая', 5);
  server.mode = 'ok';
  await page.reload();
  await button(page, 'Загрузить свежую без моих правок').click();
  await expect(planName(page)).toHaveValue('Чужая');
  await page.reload();
  await expect(planName(page)).toHaveValue('Чужая');
  await expect(problem(page)).toHaveCount(0);
});

test('раскрытый быстрый заказ не прячет «Сохранить как фабрику»', async ({ page }) => {
  await seedGuest(page, { open: null }); await page.goto('/');
  await page.locator('.quick-order-toggle').click();
  await expect(page.locator('.draft-notice')).toHaveCount(0);
  await nav(page, 'Рецепты');
  await button(page, 'Перейти к плану').click();
  await expect(page.locator('.draft-notice')).toBeVisible();
});

test('ссылка на заказ во время быстрой настройки ждёт её записи: ложного конфликта после возврата нет', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.delay = 3000;
  await applySetup(page);
  await expect(page.locator('main')).toHaveAttribute('inert');
  await page.evaluate(() => { location.hash = 'order=x'; });
  await page.waitForTimeout(500);
  await expect(planName(page)).toHaveCount(1);
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  await page.evaluate(() => { location.hash = ''; });
  await expect(planName(page)).toHaveValue('Сталь');
  server.delay = 0;
  await planName(page).fill('После заказа');
  await expect.poll(server.names).toEqual(['После заказа', 'Моторы']);
  await expect(problem(page)).toHaveCount(0);
});

test('быстрая настройка плана без фабрики: потерянный ответ не мешает её применить', async ({ page }) => {
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); },
    { key: DRAFT, value: JSON.stringify({ ...named('Сталь'), world: snapshotWorld(world) }) });
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), { key: ACTIVE, value: JSON.stringify({ owner: OWNER, factoryId: null }) });
  const { server } = await fakeAccount(page);
  server.mode = 'lose';
  await applySetup(page);
  await expect(page.locator('.recipe-setup').getByRole('status')).toBeVisible();
  expect(server.workspace.worlds[0]!.revision).toBe(2);
});

test('правку отменили после обрыва, а запись всё же дошла: конфликта с самим собой нет', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'late';
  await planName(page).fill('А');
  await expect(problem(page)).toBeVisible();
  await planName(page).fill('Сталь');
  await settled(page);
  await expect.poll(server.names, { timeout: 8000 }).toEqual(['А', 'Моторы']);
  await planName(page).fill('Б');
  await expect.poll(server.names).toEqual(['Б', 'Моторы']);
  await expect(problem(page)).toHaveCount(0);
});

test('вопрос о выходе исчезает, когда правки сохранены кнопкой в полосе', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await nav(page, 'Профили');
  server.mode = 'down';
  await planName(page).fill('Перед выходом');
  await button(page, 'Выйти').click();
  const ask = page.getByRole('group', { name: 'Выход без сохранения' });
  await expect(ask).toBeVisible();
  server.mode = 'ok';
  await problem(page).getByRole('button', { name: 'Повторить' }).click();
  await settled(page);
  await expect(ask).toHaveCount(0);
});

test('медленный сервер: выход дожидается записи и не задаёт лишнего вопроса', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await page.route('**/api/auth/logout', route => route.fulfill({ json: {} }));
  await nav(page, 'Профили');
  server.delay = 4000;
  await planName(page).fill('Медленно');
  await button(page, 'Выйти').click();
  await expect(button(page, 'Войти')).toBeVisible({ timeout: 10_000 });
  expect(server.names()).toEqual(['Медленно', 'Моторы']);
});

test('вопрос о выходе закрылся, пока печатают имя: фокус остаётся в поле', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await nav(page, 'Профили');
  server.mode = 'down';
  await planName(page).fill('Сбой');
  await button(page, 'Выйти').click();
  const ask = page.getByRole('group', { name: 'Выход без сохранения' });
  await expect(ask).toBeVisible();
  server.mode = 'ok';
  await planName(page).fill('Новая');
  await settled(page);
  await expect(ask).toHaveCount(0);
  await expect(planName(page)).toBeFocused();
});

test('ответ на быструю настройку потерян, а соседняя фабрика изменилась: настройка всё равно применена', async ({ page }) => {
  const { server } = await fakeAccount(page);
  server.mode = 'lose';
  server.onLost = () => {
    const next = structuredClone(server.workspace);
    next.factories[1]!.name = next.factories[1]!.plan.name = 'Моторы 2';
    server.put(next);
  };
  await applySetup(page);
  await expect(page.locator('.recipe-setup').getByRole('status')).toBeVisible();
  await expect(page.locator('.recipe-setup').getByRole('alert')).toHaveCount(0);
});

test('фабрику открыли и закрыли ещё раз до ответа: в копии последняя правка', async ({ page }) => {
  const { server } = await fakeAccount(page), copy = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).entries[0].plan.name, UNSAVED);
  const reset = async () => { await button(page, 'Сбросить план').click(); await button(page, 'Сбросить').click(); await expect(planName(page)).toHaveValue('Моя первая фабрика'); };
  server.delay = 9000; server.mode = 'last';
  await planName(page).fill('А');
  await page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith(CHANGES));
  await planName(page).fill('Б');
  await reset();
  await nav(page, 'Миры и фабрики');
  await button(page, 'Открыть Сталь').click();
  await expect(planName(page)).toHaveValue('Б');
  await planName(page).fill('В');
  await reset();
  await expect.poll(server.names, { timeout: 12_000 }).toEqual(['А', 'Моторы']);
  await page.waitForTimeout(500);
  expect(await copy()).toBe('В');
});
