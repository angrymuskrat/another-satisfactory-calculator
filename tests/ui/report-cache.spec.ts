import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';
import { createFactory, createWorld, emptyWorkspace } from '../../packages/domain/worlds';
import { parseCatalogPlan } from '../../apps/web/src/planStorage';
import { REPORT_CACHE_KEY } from '../../apps/web/src/reportCache';
import { catalog } from './catalog';
import { chooseMaximum, variantContainer } from './chooseVariant';
import { liveInserts, watchLiveInserts } from './liveInserts';

const RESTORED = /^Отчёт восстановлен из браузера\. Рассчитан \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}\.$/;
const CORRUPT = 'Сохранённый отчёт повреждён и не показан. Рассчитайте заново.';
const FAILED = 'Браузер не сохранил отчёт. После перезагрузки рассчитайте заново.';
const PASSWORD = 'correct-horse-battery';

const plan = createDefaultPlan(catalog);
plan.targets = [{ itemId: 'modular-frame', rate: 1, weight: 1, scale: 1 }];
plan.sources = ['iron-ore', 'copper-ore'].map((itemId, index) => ({ id: itemId, itemId, kind: 'flow', limit: index ? 60 : 120, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }));
plan.settings.enabledRecipeIds = ['iron-ingot', 'copper-ingot', 'iron-plate', 'iron-rod', 'wire', 'screw', 'reinforced-iron-plate', 'modular-frame', 'alt-modular-frame2', 'alt-stitched-iron-plate', 'alt-screw', 'alt-iron-wire', 'alt-bolted-iron-plate'];
plan.settings.beltId = 'belt2';

const short = createDefaultPlan(catalog);
short.mode = 'target';
short.targets = [{ itemId: 'iron-ingot', rate: 30, weight: 1, scale: 1 }];
short.settings.enabledRecipeIds = ['iron-ingot'];
short.sources = [{ ...plan.sources[0], limit: 1 }];

interface Stored { entries: { scope: string; savedAt: string; accepted?: { id: string }; report: { variants: any[]; pareto?: { pass: number; attempted: number } } }[] }
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), REPORT_CACHE_KEY);
const stored = async (page: Page): Promise<Stored> => JSON.parse(await raw(page) ?? '{"entries":[]}');
const scopes = async (page: Page) => (await stored(page)).entries.map(entry => entry.scope);
const draft = (page: Page) => page.evaluate(() => localStorage.getItem('ficsit-plan-v1'));
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name, exact: true }).click();
const board = (page: Page) => page.locator('.result-board');
const note = (page: Page) => page.locator('p.hint', { hasText: 'Отчёт восстановлен из браузера' });
const problem = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

async function seed(page: Page, value: Plan = plan) {
  await page.addInitScript(json => {
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('ficsit-plan-v1', json); }
  }, JSON.stringify(value));
}
async function calculate(page: Page) {
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(board(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible({ timeout: 30_000 });
}
async function calculateAndStore(page: Page, scope = 'guest') {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await calculate(page);
  await expect.poll(() => scopes(page)).toContain(scope);
}
/** Cache reads and writes wait on their plan hash until `releaseDigests`. */
async function holdDigests(page: Page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('hold')) return;
    const held: (() => void)[] = [], digest = SubtleCrypto.prototype.digest;
    (window as any).heldDigests = held;
    SubtleCrypto.prototype.digest = async function (...args) {
      if (!(window as any).digestsReleased) await new Promise<void>(resolve => { held.push(resolve); });
      return digest.apply(this, args);
    };
    (window as any).releaseDigests = () => { (window as any).digestsReleased = true; held.forEach(resolve => resolve()); };
  });
}
async function reloadHeld(page: Page) {
  await page.evaluate(() => sessionStorage.setItem('hold', '1'));
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as any).heldDigests.length)).toBe(1);
}
/** A wrongly started cache write needs time to reach the storage. */
async function expectKeyStays(page: Page, value: string | null) {
  await page.waitForTimeout(700);
  expect(await raw(page)).toBe(value);
}
const releaseDigests = (page: Page) => page.evaluate(() => (window as any).releaseDigests());
async function editPlan(page: Page) {
  await nav(page, 'Цели и ограничения');
  await page.getByRole('textbox', { name: 'Потеря выпуска для экономичных вариантов', exact: true }).fill('7');
}
async function register(page: Page) {
  const username = 'cache' + Math.random().toString(36).slice(2, 10);
  const response = await page.request.post('/api/auth/register', { data: { username, password: PASSWORD } });
  expect(response.ok()).toBe(true);
  return { username, id: (await response.json()).user.id as string };
}

test('расчёт → перезагрузка → «Результаты»: табло с теми же числами и пометкой «восстановлен», черновик не изменился', async ({ page }) => {
  await seed(page);
  await watchLiveInserts(page);
  await calculateAndStore(page);
  await expect(note(page)).toHaveCount(0);
  const before = await draft(page), numbers = await board(page).innerText();
  await page.route(/solver\.worker/, route => route.abort());
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await expect(page.getByRole('status').filter({ hasText: 'Отчёт восстановлен из браузера' })).toHaveText(RESTORED);
  expect((await liveInserts(page)).filter(text => RESTORED.test(text))).toEqual([]);
  await expect(board(page)).toBeVisible();
  expect(await board(page).innerText()).toBe(numbers);
  await page.getByRole('group', { name: 'Показанный вариант', exact: true }).getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Экономия энергии', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toBeVisible();
  expect(await draft(page)).toBe(before);
});

test('принят второй вариант → перезагрузка → показан он, «Принять вариант» нет', async ({ page }) => {
  await seed(page);
  await calculateAndStore(page);
  await page.getByRole('group', { name: 'Показанный вариант', exact: true }).getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await page.getByRole('button', { name: 'Принять вариант', exact: true }).click();
  await expect.poll(async () => (await stored(page)).entries[0].accepted?.id).toBe('economy');
  const { savedAt } = (await stored(page)).entries[0], numbers = await board(page).innerText(), before = await draft(page);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await expect(page.getByRole('heading', { name: 'Экономия энергии', exact: true })).toBeVisible();
  expect(await board(page).innerText()).toBe(numbers);
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toHaveCount(0);
  expect(JSON.parse((await draft(page))!)).toEqual(JSON.parse(before!));

  await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
  await variantContainer(page, 'Максимальный выпуск').getByRole('button', { name: 'Использовать вариант', exact: true }).click();
  await expect.poll(async () => (await stored(page)).entries[0].accepted?.id).toBe('maximum');
  expect((await stored(page)).entries[0].savedAt).toBe(savedAt);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(page.getByRole('heading', { name: 'Максимальный выпуск', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toHaveCount(0);
});

test('вариант, принятый до конца расчёта, сохраняется с итоговым отчётом', async ({ page }) => {
  await seed(page);
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const hold = 'const __post = self.postMessage.bind(self); let __sent = 0; self.postMessage = (...args) => __sent++ ? setTimeout(() => __post(...args), 4000) : __post(...args);\n';
    await route.fulfill({ response, body: hold + await response.text() });
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await variantContainer(page, 'Максимальный выпуск').getByRole('button', { name: 'Использовать вариант', exact: true }).click({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
  expect(await raw(page)).toBeNull();
  await expect.poll(async () => (await stored(page)).entries[0]?.accepted?.id, { timeout: 30_000 }).toBe('maximum');
  expect((await stored(page)).entries[0].report.variants).toHaveLength(4);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(page.getByRole('heading', { name: 'Максимальный выпуск', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toHaveCount(0);
});

test('отчёт отменённого расчёта не сохраняется и после принятия варианта', async ({ page }) => {
  await seed(page);
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const firstOnly = 'const __post = self.postMessage.bind(self); let __sent = 0; self.postMessage = (...args) => { if (!__sent++) __post(...args); };\n';
    await route.fulfill({ response, body: firstOnly + await response.text() });
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const use = variantContainer(page, 'Максимальный выпуск').getByRole('button', { name: 'Использовать вариант', exact: true });
  await expect(use).toBeEnabled({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Отменить расчёт', exact: true }).click();
  await use.click();
  await expect(board(page)).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  expect(await raw(page)).toBeNull();
});

test('перезагрузка → правка плана → «Требуется пересчёт», табло прежнего плана, пометки «восстановлен» нет', async ({ page }) => {
  await seed(page);
  await calculateAndStore(page);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toBeVisible();
  await editPlan(page);
  await nav(page, 'Результаты');
  await expect(page.locator('.results-heading').getByText('Требуется пересчёт', { exact: true })).toBeVisible();
  await expect(page.locator('.stale-notice')).toContainText('План рассчитан для прежних настроек.');
  await expect(board(page)).toBeVisible();
  await expect(note(page)).toHaveCount(0);
});

test('восстановленный обзор продолжается с места остановки, а не начинается заново', async ({ page }) => {
  test.setTimeout(150_000);
  const order = createDefaultPlan(catalog);
  order.mode = 'target'; order.settings.pareto = true;
  order.targets = [{ itemId: 'wire', rate: 30, weight: 1, scale: 1 }];
  order.settings.enabledRecipeIds = ['iron-ingot', 'copper-ingot', 'wire', 'alt-iron-wire'];
  order.sources = ['iron-ore', 'copper-ore'].map(itemId => ({ id: itemId, itemId, kind: 'flow' as const, limit: 100, count: 1, purity: 1 as const, minerId: '', clock: 100 }));
  await seed(page, order);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await nav(page, 'Результаты');
  const limit = page.locator('.results-page').getByRole('checkbox', { name: 'Без суммарного лимита: Железная руда', exact: true });
  await limit.uncheck();
  await page.locator('.results-page').getByRole('textbox', { name: 'Суммарный лимит: Железная руда', exact: true }).fill('90');
  await expect.poll(async () => JSON.parse((await draft(page))!).settings.inputLimits?.['iron-ore']).toBe(90);
  const edited = (await draft(page))!;
  expect(JSON.stringify(parseCatalogPlan(JSON.parse(edited), catalog)), 'порядок ключей обычного черновика после правки отличается от порядка чтения').not.toBe(edited);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect.poll(async () => (await stored(page)).entries[0]?.report.pareto?.pass, { timeout: 65_000 }).toBe(1);
  const before = (await stored(page)).entries[0].report;
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await page.getByRole('button', { name: 'Продолжить поиск', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible({ timeout: 65_000 });
  await expect.poll(async () => (await stored(page)).entries[0].report.pareto?.pass).toBe(2);
  const after = (await stored(page)).entries[0].report;
  expect(after.pareto!.attempted).toBeGreaterThanOrEqual(before.pareto!.attempted);
  expect(after.variants.length).toBeGreaterThanOrEqual(before.variants.length);
});

test('заказ → принят вариант → перезагрузка → принят другой вариант → исходный заказ находит отчёт', async ({ page }) => {
  await seed(page);
  await calculateAndStore(page);
  const order = await draft(page);
  const shown = page.getByRole('group', { name: 'Показанный вариант', exact: true });
  await shown.getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await page.getByRole('button', { name: 'Принять вариант', exact: true }).click();
  await expect.poll(async () => (await stored(page)).entries[0].accepted?.id).toBe('economy');
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  const names = await shown.getByRole('button').allInnerTexts();
  const other = names.find(name => name !== 'Экономия энергии' && name !== 'Максимальный выпуск');
  expect(other, `a third distinct variant among ${names.join(', ')}`).toBeTruthy();
  await shown.getByRole('button', { name: other, exact: true }).click();
  await page.getByRole('button', { name: 'Принять вариант', exact: true }).click();
  await expect.poll(async () => (await stored(page)).entries[0].accepted?.id).not.toBe('economy');
  expect(await draft(page)).not.toBe(order);
  await page.evaluate(json => localStorage.setItem('ficsit-plan-v1', json!), order);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toHaveCount(0);
});

test('принятие, пересчёт и повторное принятие без перезагрузки остаются принятыми', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await editPlan(page);
  await calculate(page);
  const accept = page.getByRole('button', { name: 'Принять вариант', exact: true });
  const shown = page.getByRole('group', { name: 'Показанный вариант', exact: true });
  for (let round = 0; round < 2; round++) {
    await shown.getByRole('button', { name: 'Экономия энергии', exact: true }).click();
    if (round === 0) await accept.click();
    await expect(accept).toHaveCount(0);
    await calculate(page);
  }
  await expect(accept).toBeVisible();
  await accept.click();
  await expect(accept).toHaveCount(0);
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toHaveCount(0);
});

test('решатель не запустился → прежний отчёт в браузере не тронут', async ({ page }) => {
  await seed(page);
  await calculateAndStore(page);
  const before = await raw(page);
  await page.route(/highs\.wasm/, route => route.abort());
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.result-problem').or(page.locator('.results-column .alert.error')).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible({ timeout: 30_000 });
  await expectKeyStays(page, before);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
});

test('новый расчёт снимает пометку «восстановлен»', async ({ page }) => {
  await seed(page);
  await calculateAndStore(page);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toBeVisible();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(note(page)).toHaveCount(0);
  await expect(board(page)).toBeVisible({ timeout: 30_000 });
  await expect(note(page)).toHaveCount(0);
});

test('фабрика мира: расчёт → перезагрузка → открыть фабрику → отчёт восстановлен; у другой фабрики его нет', async ({ page }) => {
  await seed(page);
  const world = createWorld(catalog, 'Общий мир', 'shared', plan);
  await page.addInitScript(json => {
    if (localStorage.getItem('ficsit-workspace-v1')) return;
    localStorage.setItem('ficsit-workspace-v1', json);
    localStorage.setItem('planovy-otdel:active-factory:v1', JSON.stringify({ owner: null, factoryId: 'second' }));
  },
    JSON.stringify({ ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(plan, 'first', world), createFactory(plan, 'second', world)] }));
  await page.goto('/');
  const factories: { id: string; plan: Plan }[] = await page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-workspace-v1')!).factories);
  expect(factories[1].plan).toEqual(factories[0].plan);
  // У открытой фабрики вместо «Открыть» стоит «К расчёту»: строка выбирается по месту, а не по имени кнопки.
  const openFactory = async (index: number) => {
    await expect(page.locator('.factory-row').nth(index)).toBeVisible();
    const open = page.locator('.factory-row').nth(index).getByRole('button', { name: /^Открыть / });
    if (await open.count()) await open.click();
    await expect(page.locator('.factory-row').nth(index).getByRole('button', { name: /^К расчёту/ })).toBeVisible();
  };
  await nav(page, 'Миры и фабрики');
  await openFactory(0);
  await nav(page, 'Результаты');
  await calculate(page);
  await expect.poll(() => scopes(page)).toEqual([`guest:factory:${factories[0].id}`]);
  const numbers = await board(page).innerText();

  await page.reload();
  await nav(page, 'Миры и фабрики');
  await openFactory(1);
  await nav(page, 'Результаты');
  await page.waitForTimeout(700);
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(note(page)).toHaveCount(0);

  await nav(page, 'Миры и фабрики');
  await openFactory(0);
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  expect(await board(page).innerText()).toBe(numbers);

  await nav(page, 'Миры и фабрики');
  await openFactory(1);
  await nav(page, 'Результаты');
  await page.waitForTimeout(700);
  await expect(board(page)).toHaveCount(0);
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(note(page)).toHaveCount(0);

  await calculate(page);
  await expect.poll(() => scopes(page)).toHaveLength(2);
  const savedAt = async (id: string) => (await stored(page)).entries.find(entry => entry.scope === `guest:factory:${id}`)!.savedAt;
  const second = await savedAt(factories[1].id);
  expect(second).not.toBe(await savedAt(factories[0].id));
  await nav(page, 'Миры и фабрики');
  await openFactory(0);
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await nav(page, 'Миры и фабрики');
  await openFactory(1);
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await expect(note(page)).toContainText(new Date(second).toLocaleString('ru-RU'));
});

test('выход → вход → перезагрузка → отчёта аккаунта нет', async ({ page }) => {
  await seed(page);
  const user = await register(page);
  await calculateAndStore(page, `user:${user.id}:draft`);
  await page.reload();
  await nav(page, 'Результаты');
  await expect(note(page)).toHaveText(RESTORED);
  await nav(page, 'Профили');
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByLabel('Логин', { exact: true })).toBeVisible();
  expect(await raw(page)).not.toContain(user.id);
  await nav(page, 'Результаты');
  await expect(board(page)).toHaveCount(0);
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await nav(page, 'Профили');
  await page.getByLabel('Логин', { exact: true }).fill(user.username);
  await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: user.username, exact: true })).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  expect(await scopes(page)).toEqual([]);
});

/** The account is unknown until `release`: a calculation started before it has no cache scope. */
async function holdSession(page: Page) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/session', async route => { await held; await route.continue(); });
  return release;
}

test('отчёт, рассчитанный до ответа о входе, после правки остаётся под плашкой', async ({ page }) => {
  await seed(page);
  await register(page);
  const release = await holdSession(page);
  await page.goto('/');
  await calculate(page);
  const loaded = page.waitForResponse('**/api/workspace');
  release();
  await loaded;
  await page.waitForLoadState('networkidle');
  await expect(board(page)).toBeVisible();
  await editPlan(page);
  await nav(page, 'Результаты');
  await expect(page.locator('.stale-notice')).toContainText('План рассчитан для прежних настроек.');
  await expect(board(page)).toBeVisible();
});

test('отчёт, рассчитанный до ответа о входе, после выхода не виден ни гостю, ни другому пользователю', async ({ page, playwright, baseURL }) => {
  const other = await playwright.request.newContext({ baseURL });
  const username = 'cache' + Math.random().toString(36).slice(2, 10);
  expect((await other.post('/api/auth/register', { data: { username, password: PASSWORD } })).ok()).toBe(true);
  await other.dispose();
  await seed(page);
  await register(page);
  const release = await holdSession(page);
  await page.goto('/');
  await calculate(page);
  release();
  await page.waitForLoadState('networkidle');
  await nav(page, 'Профили');
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByLabel('Логин', { exact: true })).toBeVisible();
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(board(page)).toHaveCount(0);
  await page.route('**/api/workspace', route => route.fulfill({ status: 500, json: {} }));
  await nav(page, 'Профили');
  await page.getByLabel('Логин', { exact: true }).fill(username);
  await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
  await editPlan(page);
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(board(page)).toHaveCount(0);
});

test('ошибка прежнего расчёта не остаётся на экране после входа и выхода', async ({ page }) => {
  await seed(page);
  const { username } = await register(page);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.route(/solver\.worker/, route => route.abort());
  const error = page.locator('.results-page').getByRole('alert');
  const fail = async () => {
    await nav(page, 'Результаты');
    await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
    await expect(error).toBeVisible({ timeout: 30_000 });
  };
  await fail();
  await nav(page, 'Профили');
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByLabel('Логин', { exact: true })).toBeVisible();
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(error).toHaveCount(0);

  await fail();
  await nav(page, 'Профили');
  await page.getByLabel('Логин', { exact: true }).fill(username);
  await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(error).toHaveCount(0);
});

test('выход не ждёт рабочее пространство: отчёт аккаунта скрыт, даже если оно не загрузилось', async ({ page }) => {
  await seed(page);
  const user = await register(page);
  await calculateAndStore(page, `user:${user.id}:draft`);
  await nav(page, 'Профили');
  const exit = page.getByRole('button', { name: 'Выйти', exact: true });
  await expect(exit).toBeEnabled();
  await holdSession(page);
  await exit.click();
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(board(page)).toHaveCount(0);
});

test('выход во время записи отчёта → отчёт аккаунта не остаётся в браузере', async ({ page }) => {
  await holdDigests(page);
  await seed(page);
  const user = await register(page);
  await calculateAndStore(page, `user:${user.id}:draft`);
  await reloadHeld(page);
  await calculate(page);
  await expect.poll(() => page.evaluate(() => (window as any).heldDigests.length)).toBe(2);
  await nav(page, 'Профили');
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await releaseDigests(page);
  await expect(page.getByLabel('Логин', { exact: true })).toBeVisible();
  expect(await raw(page)).not.toContain(user.id);
});

test('повреждённый ключ → сообщение, «Рассчитать» работает', async ({ page }) => {
  await seed(page);
  await watchLiveInserts(page);
  await page.addInitScript(key => {
    if (!sessionStorage.getItem('broken')) { sessionStorage.setItem('broken', '1'); localStorage.setItem(key, '{broken'); }
  }, REPORT_CACHE_KEY);
  await page.goto('/');
  await nav(page, 'Результаты');
  await expect(problem(page, CORRUPT)).toHaveText(CORRUPT);
  expect(await liveInserts(page)).toEqual([]);
  expect(await raw(page)).toBe('{broken');
  await calculate(page);
  await expect(page.getByText(CORRUPT)).toHaveCount(0);
  await expect.poll(() => scopes(page).catch(() => [])).toEqual(['guest']);
});

const breakers: [string, (variant: any) => void][] = [
  ['нет числового поля', v => { delete v.result.maxBalanceError; }],
  ['пустой продукт', v => { v.result.products = [null]; }],
  ['план варианта не читается', v => { v.plan.targets[0].rate = 'много'; }],
];
for (const [name, breakIt] of breakers) {
  test(`запись известной формы с повреждением (${name}) → сообщение, «Рассчитать» работает`, async ({ page }) => {
    await seed(page);
    await calculateAndStore(page);
    const data = await stored(page);
    data.entries[0].report.variants.forEach(breakIt);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [REPORT_CACHE_KEY, JSON.stringify(data)]);
    const before = await draft(page);
    await page.reload();
    await nav(page, 'Результаты');
    await expect(problem(page, CORRUPT)).toHaveText(CORRUPT);
    await expect(note(page)).toHaveCount(0);
    await expect(board(page)).toHaveCount(0);
    expect(await draft(page)).toBe(before);
    await calculate(page);
    await expect(page.getByText(CORRUPT)).toHaveCount(0);
  });
}

test('ошибка показа только что рассчитанного отчёта не выдаётся за повреждение кеша', async ({ page }) => {
  await seed(page);
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const damage = 'const __post = self.postMessage.bind(self); self.postMessage = message => { message.report.variants.forEach(v => { delete v.result.maxBalanceError; }); __post(message); };\n';
    await route.fulfill({ response, body: damage + await response.text() });
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const failure = page.waitForEvent('pageerror', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  expect((await failure).message).toContain('toExponential');
  await expect(page.getByText(CORRUPT)).toHaveCount(0);
});

test('быстрый заказ и заказ в отдельном редакторе ключ кеша не меняют', async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
  await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
  await expect(quick.getByRole('region', { name: 'Результат заказа' }).getByRole('heading', { name: 'Первый производственный блок' })).toBeVisible();
  await expect(quick.getByRole('button', { name: 'Отменить расчёт', exact: true })).toHaveCount(0);
  await expectKeyStays(page, null);
  await quick.getByRole('button', { name: 'Расширенные настройки' }).click();
  await expect(page.getByRole('button', { name: 'Вернуться к своей фабрике' })).toBeVisible();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible({ timeout: 60_000 });
  await chooseMaximum(page);
  await expect(board(page)).toBeVisible();
  await expectKeyStays(page, null);
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await page.waitForLoadState('networkidle');
  await calculate(page);
  await expect.poll(() => scopes(page)).toEqual(['guest']);
});

test('проверка снабжения ключ кеша не меняет', async ({ page }) => {
  await seed(page, short);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const gap = page.getByRole('region', { name: 'Недостающее снабжение' });
  await gap.getByRole('button', { name: 'Добавить источник…' }).click({ timeout: 35_000 });
  await expect.poll(() => scopes(page)).toEqual(['guest']);
  const before = await raw(page);
  const verify = gap.getByRole('button', { name: 'Проверить снабжение' });
  await verify.click();
  await expect(gap).toContainText('С предложенным снабжением подтверждён выпуск.', { timeout: 30_000 });
  await expect(verify).toBeEnabled({ timeout: 30_000 });
  await expectKeyStays(page, before);
});

test('правка плана сразу после загрузки: чтение кеша задержано → отчёт не показан', async ({ page }) => {
  await holdDigests(page);
  await seed(page);
  await calculateAndStore(page);
  await reloadHeld(page);
  await editPlan(page);
  await releaseDigests(page);
  await nav(page, 'Результаты');
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toHaveCount(0);
  await expect.poll(async () => JSON.parse((await draft(page))!).settings.variantOptions.outputLoss).toBe(7);
});

test('расчёт, запущенный до чтения кеша, не затирается восстановленным отчётом', async ({ page }) => {
  await holdDigests(page);
  await seed(page);
  await calculateAndStore(page);
  const { savedAt } = (await stored(page)).entries[0];
  await reloadHeld(page);
  await calculate(page);
  await releaseDigests(page);
  await expect.poll(async () => (await stored(page)).entries[0].savedAt).not.toBe(savedAt);
  await expect(note(page)).toHaveCount(0);
  await expect(board(page)).toBeVisible();
});

test('браузер не записал отчёт → сообщение, результат виден', async ({ page }) => {
  await seed(page);
  await watchLiveInserts(page);
  await page.addInitScript(key => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) { if (name === key) throw new DOMException('full', 'QuotaExceededError'); setItem.call(this, name, value); };
  }, REPORT_CACHE_KEY);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await calculate(page);
  await expect(problem(page, FAILED)).toHaveText(FAILED);
  expect(await liveInserts(page)).toEqual([]);
  await expect(board(page)).toBeVisible();
});

test('закрытое хранилище браузера не мешает расчёту и выходу из аккаунта', async ({ page }) => {
  await register(page);
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(problem(page, FAILED)).toBeVisible({ timeout: 30_000 });
  await nav(page, 'Профили');
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByLabel('Логин', { exact: true })).toBeVisible();
});
