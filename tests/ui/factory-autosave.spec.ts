import { catalog } from './catalog';
import { expect, test, type Page, type Route } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';
import { createFactory, createWorld, emptyWorkspace, type Workspace } from '../../packages/domain/worlds';

const WORKSPACE = 'ficsit-workspace-v1', DRAFT = 'ficsit-plan-v1', ACTIVE = 'planovy-otdel:active-factory:v1', UNSAVED = 'planovy-otdel:unsaved-factory:v1';
const PASSWORD = 'test-password-123';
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
async function seedGuest(page: Page, { open = 'steel', draft }: { open?: string | null; draft?: Plan } = {}) {
  await page.addInitScript(({ values }) => {
    if (localStorage.getItem('test-seeded')) return;
    localStorage.setItem('test-seeded', '1');
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, { values: { [WORKSPACE]: JSON.stringify(seedWorkspace()), [ACTIVE]: JSON.stringify({ owner: null, factoryId: open }), ...(draft && { [DRAFT]: JSON.stringify(draft) }) } });
}

let accounts = 0;
async function account(page: Page, { open = 'steel', workspace = seedWorkspace() }: { open?: string | null; workspace?: Workspace } = {}) {
  const username = `save-${Date.now().toString(36)}-${process.pid}-${++accounts}`;
  const registered = await page.request.post('/api/auth/register', { data: { username, password: PASSWORD } });
  expect(registered.status()).toBe(201);
  const id = (await registered.json()).user.id as string;
  expect((await page.request.put('/api/workspace', { data: { expectedOwnerId: id, revision: 0, workspace } })).status()).toBe(200);
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, { key: ACTIVE, value: JSON.stringify({ owner: id, factoryId: open }) });
  return { id, username };
}
const accountWorkspace = async (page: Page): Promise<Workspace> => (await (await page.request.get('/api/workspace')).json()).workspace;
const accountNames = async (page: Page) => (await accountWorkspace(page)).factories.map(f => f.name);
const failWrites = (route: Route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { code: 'api.internalError' } }) : route.fallback();

test('гость: правка сохраняется сама, обновление открывает ту же фабрику', async ({ page }) => {
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await expect(status(page)).toHaveText('Основной мир / СтальСохранено в этом браузере');
  await planName(page).fill('Сталь у реки');
  await expect(status(page)).toHaveText('Основной мир / Сталь у рекиСохраняется в этом браузере');
  await expect(status(page)).toHaveText(/^Основной мир \/ Сталь у рекиСохранено в этом браузере, \d\d:\d\d$/);
  expect(await guestNames(page)).toEqual(['Сталь у реки', 'Моторы']);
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
  await page.route('**/api/workspace', failWrites);
  await planName(page).fill('Сталь после сбоя');
  await expect(status(page)).toContainText('Не сохранено в аккаунте');
  await expect(problem(page)).toHaveRole('alert');
  await expect(problem(page)).toContainText('Сервер не ответил. Правки хранятся в этом браузере');
  await page.reload();
  await expect(planName(page)).toHaveValue('Сталь после сбоя');
  await expect(status(page)).toContainText('Не сохранено в аккаунте');
  await page.unroute('**/api/workspace', failWrites);
  await problem(page).getByRole('button', { name: 'Повторить' }).click();
  await expect(status(page)).toContainText(/Сохранено в аккаунте, \d\d:\d\d/);
  await expect(problem(page)).toHaveCount(0);
  expect(await accountNames(page)).toEqual(['Сталь после сбоя', 'Моторы']);
});

test('запись прошла, а ответ потерян: следующая правка не конфликтует сама с собой', async ({ page }) => {
  await account(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  let lost = 0;
  await page.route('**/api/workspace', async route => {
    if (route.request().method() !== 'PUT' || lost++) return route.fallback();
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
  await expect(problem(other)).toContainText('Фабрику изменили в другой вкладке');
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
  await seedGuest(page); await page.goto('/');
  await expect(planName(page)).toHaveValue('Сталь');
  await nav(page, 'Миры и фабрики');
  await expect(page.getByLabel('Мир для новой фабрики', { exact: true })).toHaveValue('main');
  await button(page, 'Новая фабрика').click();
  await expect.poll(async () => (await guestWorkspace(page)).factories.length).toBe(3);
  const created = (await guestWorkspace(page)).factories[2]!;
  expect(created.worldId).toBe('main');
  expect(world.unlockedRecipeIds.every(id => created.plan.settings.enabledRecipeIds.includes(id))).toBe(true);
  expect(created.plan.world?.unlockedRecipeIds).toEqual(world.unlockedRecipeIds);
  await expect(status(page)).toContainText(`Основной мир / ${created.name}`);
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
  await button(page, 'Новая фабрика').click();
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
  await page.route('**/api/workspace', failWrites);
  await planName(page).fill('Моторы 2');
  await button(page, 'Открыть Сталь 2').click();
  const ask = page.getByRole('region', { name: 'Несохранённые правки' });
  await expect(ask).toContainText('Правки в «Моторы 2» не сохранены');
  await page.unroute('**/api/workspace', failWrites);
  await ask.getByRole('button', { name: 'Сохранить и продолжить' }).click();
  await expect(planName(page)).toHaveValue('Сталь 2');
  expect(await accountNames(page)).toEqual(['Сталь 2', 'Моторы 2']);
  await page.route('**/api/workspace', failWrites);
  await planName(page).fill('Лишняя правка');
  await button(page, 'Открыть Моторы 2').click();
  await ask.getByRole('button', { name: 'Продолжить без моих правок' }).click();
  await expect(planName(page)).toHaveValue('Моторы 2');
  await page.unroute('**/api/workspace', failWrites);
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

test('быстрая настройка не дожидается паузы автосохранения', async ({ page }) => {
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
  await page.route('**/api/workspace', failWrites);
  await planName(page).fill('Не записана');
  await button(page, 'Выйти').click();
  const ask = page.getByRole('group', { name: 'Выход без сохранения' });
  await expect(ask).toContainText('копия плана останется в этом браузере');
  await ask.getByRole('button', { name: 'Повторить' }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Выйти всё равно' }).click();
  await expect(button(page, 'Войти')).toBeVisible();
  await expect(planName(page)).not.toHaveValue('Не записана');
  await page.unroute('**/api/workspace', failWrites);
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
  await page.route('**/api/workspace', failWrites);
  await planName(page).fill('Сбой');
  await expect(problem(page)).toBeVisible();
  await fits();
});

const OWNER = '11111111-1111-4111-8111-111111111111';
/** Сервер с проверкой ревизии, у которого можно задержать запись, потерять ответ или уронить её. */
async function fakeAccount(page: Page) {
  const server = { workspace: seedWorkspace(), revision: 1, delay: 0, mode: 'ok' as 'ok' | 'down' | 'lose', names: () => server.workspace.factories.map(f => f.name) };
  const elsewhere = (name: string, rate: number) => {
    const next = structuredClone(server.workspace), factory = next.factories[0]!;
    factory.name = factory.plan.name = name; factory.plan.targets[0]!.rate = rate;
    server.workspace = next; server.revision++;
  };
  const answer = () => ({ json: { ownerId: OWNER, revision: server.revision, workspace: server.workspace } });
  await page.route('**/api/session', route => route.fulfill({ json: { user: { id: OWNER, username: 'fake' } } }));
  await page.route('**/api/profiles', route => route.fulfill({ json: { profiles: [] } }));
  await page.route('**/api/workspace', async route => {
    if (server.mode === 'down') return route.fulfill({ status: 500, json: { code: 'api.internalError' } });
    if (route.request().method() === 'GET') return route.fulfill(answer());
    const body = route.request().postDataJSON() as { revision: number; workspace: Workspace };
    if (server.delay) await new Promise(resolve => setTimeout(resolve, server.delay));
    if (body.revision !== server.revision) return route.fulfill({ status: 409, json: { code: 'api.workspaceConflict' } });
    server.workspace = body.workspace; server.revision++;
    if (server.mode === 'lose') { server.mode = 'ok'; return route.abort(); }
    return route.fulfill(answer());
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

test('ответ на быструю настройку потерян: следующая правка не конфликтует сама с собой', async ({ page }) => {
  const { server } = await fakeAccount(page);
  await page.waitForTimeout(100);
  server.mode = 'lose';
  await applySetup(page);
  await expect(page.locator('.recipe-setup').getByRole('alert')).toBeVisible();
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
  await expect(problem(page)).toHaveCount(0);
  await expect(problem(page)).toBeVisible();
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
  await button(page, 'Новая фабрика').click();
  await expect(main).toHaveAttribute('inert');
  await expect.poll(() => server.workspace.factories.length).toBe(3);
  await expect(main).not.toHaveAttribute('inert');
  expect(await focusedTag(page)).toBe('MAIN');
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
  expect(await focusedTag(page)).toBe('MAIN');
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
  await nav(page, 'Миры и фабрики');
  await button(page, 'Загрузить рабочее пространство заново').click();
  await expect(page.locator('.worlds-view').getByText('Правки фабрики не сохранены нигде', { exact: false })).toBeVisible();
  server.mode = 'ok';
  await expect(planName(page)).toHaveValue('Только здесь');
  await button(page, 'Повторить').click();
  await expect.poll(server.names).toEqual(['Только здесь', 'Моторы']);
  expect(await focusedTag(page)).toBe('MAIN');
});

test('конфликт и недоступный сервер: ошибка загрузки остаётся, экран не блокируется', async ({ page }) => {
  const { server, elsewhere } = await fakeAccount(page);
  elsewhere('Чужая', 5);
  await planName(page).fill('Моя');
  await expect(button(page, 'Сохранить мои правки копией')).toBeVisible();
  server.mode = 'down';
  await nav(page, 'Миры и фабрики');
  await button(page, 'Загрузить рабочее пространство заново').click();
  const alert = page.locator('.worlds-view').getByRole('alert').first();
  await expect(alert).toBeVisible();
  await button(page, 'Сохранить мои правки копией').click();
  await expect(alert).toBeVisible();
  await expect(page.locator('main')).not.toHaveAttribute('inert');
});
