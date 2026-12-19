import { catalog } from './catalog';
import { expect, test } from '@playwright/test';
import { chooseMaximum } from './chooseVariant';
import { liveInserts, watchLiveInserts } from './liveInserts';
import { createDefaultPlan } from '../../packages/domain/defaults';

test('быстрый заказ показывает сырьё и постройку, затем открывается в отдельном редакторе', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const name = page.getByRole('textbox', { name: 'Название плана' });
  await name.fill('Моя текущая фабрика');
  const open = page.getByRole('button', { name: 'Рассчитать по продукту' });
  await open.focus();
  await page.keyboard.press('Enter');
  const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
  await expect(page.getByRole('button', { name: 'Поделиться заказом' })).toHaveCount(1);
  await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
  const result = quick.getByRole('region', { name: 'Результат заказа' });
  await expect(result.getByRole('heading', { name: 'Первый производственный блок' })).toBeVisible();
  await expect(result).toContainText('20 шт/мин');
  await expect(result).toContainText('30 шт/мин');
  await expect(result).toContainText(/плавильн/i);
  const rate = quick.getByRole('textbox', { name: 'Выпуск в минуту' });
  await rate.fill('');
  await expect(result).toHaveCount(0);
  await expect(quick.getByRole('button', { name: 'Рассчитать заказ' })).toBeDisabled();
  await rate.fill('12,5');
  await quick.getByRole('button', { name: 'Расширенные настройки' }).click();
  await expect(name).toHaveValue('Железная пластина');
  await expect(page.getByRole('textbox', { name: 'Количество продукта 1' })).toHaveValue('12.5');
  await name.fill('Временный заказ');
  await expect(page.getByRole('complementary', { name: 'Активные ограничения' })).toContainText('Заданный заказ');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).name)).toBe('Моя текущая фабрика');
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).resolves.toBe(true);
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await expect(name).toHaveValue('Моя текущая фабрика');
});

test('ссылка переносит выпуск, рецепт и лимиты в чистый браузер без записи черновика', async ({ page, browser, baseURL }) => {
  const plan = createDefaultPlan(catalog);
  plan.name = 'Линия пластин';
  plan.mode = 'target';
  plan.targets = [{ itemId: 'iron-plate', rate: 20, weight: 1, scale: 1 }];
  plan.sources[0].limit = 38;
  plan.settings.inputLimits = { 'iron-ore': 33 };
  plan.settings.enabledRecipeIds = ['iron-plate', 'iron-ingot'];
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Поделиться заказом' }).click();
  const field = page.getByRole('textbox', { name: 'Ссылка на заказ' });
  await expect(field).toHaveValue(/#order=1\./);
  const url = await field.inputValue();
  const receiver = await browser.newContext({ baseURL });
  try {
    const other = await receiver.newPage();
    const api: string[] = [];
    other.on('request', req => { if (new URL(req.url()).pathname.startsWith('/api/')) api.push(req.url()); });
    await other.goto(url);
    await expect(other.getByRole('heading', { level: 1 })).toHaveText(plan.name);
    await expect(other.getByText('Версия каталога · ' + catalog.version)).toBeVisible();
    await other.getByText('Лимиты сырья', { exact: true }).click();
    await expect(other.getByText(/суммарно до 33/)).toBeVisible();
    await expect(other.getByRole('region', { name: 'Результат заказа' })).toContainText('30 шт/мин');
    await other.getByRole('button', { name: 'Расширенные настройки' }).click();
    await expect(other.getByRole('complementary', { name: 'Активные ограничения' })).toContainText('Рецептов: 2 /');
    await other.locator('.skip-link').focus();
    await other.keyboard.press('Enter');
    await expect(other.locator('#main-content')).toBeFocused();
    await expect(other).toHaveURL(url);
    await other.getByRole('textbox', { name: 'Название плана' }).fill('Копия');
    expect(await other.evaluate(() => localStorage.getItem('ficsit-plan-v1'))).toBeNull();
    expect(api).toEqual([]);
    await other.reload();
    await expect(other.getByRole('heading', { level: 1 })).toHaveText(plan.name);
    const personal = await receiver.newPage();
    await personal.goto('/');
    await personal.getByRole('textbox', { name: 'Название плана' }).fill('Обновлено в другой вкладке');
    await other.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
    await expect(other.getByRole('textbox', { name: 'Название плана' })).toHaveValue('Обновлено в другой вкладке');
    expect(new URL(other.url()).hash).toBe('');
  } finally {
    await receiver.close();
  }
});

test('повреждённая ссылка оставляет имеющийся черновик доступным', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Название плана' }).fill('Личная фабрика');
  await page.evaluate(() => { location.hash = 'order=1.gz.bad'; });
  await expect(page.getByRole('alert')).toContainText('повреждена');
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await expect(page.getByRole('textbox', { name: 'Название плана' })).toHaveValue('Личная фабрика');
});

test('возврат из предпросмотра во вкладке личного плана загружает последнее сохранение', async ({ page, context }) => {
  await page.goto('/');
  const name = page.getByRole('textbox', { name: 'Название плана' });
  await name.fill('Исходный черновик');
  await page.getByRole('button', { name: 'Поделиться заказом' }).click();
  const link = page.getByRole('textbox', { name: 'Ссылка на заказ' });
  await expect(link).toHaveValue(/#order=1\./);
  await page.goto(await link.inputValue());
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Исходный черновик');
  const editor = await context.newPage();
  await editor.goto('/');
  await editor.getByRole('textbox', { name: 'Название плана' }).fill('Сохранено в соседней вкладке');
  await expect.poll(() => editor.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).name)).toBe('Сохранено в соседней вкладке');
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await expect(name).toHaveValue('Сохранено в соседней вкладке');
});

test('возврат из заказа сохраняет исходные данные черновика, повреждённого во время просмотра', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Название плана' }).fill('Личная фабрика');
  await page.evaluate(() => { location.hash = 'order=1.gz.bad'; });
  await expect(page.getByRole('alert')).toContainText('повреждена');
  await page.evaluate(() => localStorage.setItem('ficsit-plan-v1', '{'));
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await expect(page.getByRole('alert')).toContainText('Черновик не удалось загрузить');
  expect(await page.evaluate(() => localStorage.getItem('ficsit-plan-v1'))).toBe('{');
});

test('ход расчёта быстрого заказа показывает время без номера варианта', async ({ page }) => {
  await watchLiveInserts(page);
  await page.goto('/');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/solver\.worker.*\.js/, async route => { await held; await route.continue().catch(() => {}); });
  try {
    await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
    const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
    await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
    const progress = quick.locator('.solve-progress');
    await expect(progress.locator('.solve-progress-text')).toHaveText(/Считаем заказ/);
    await expect(quick.locator('[role="status"]').filter({ hasText: /Считаем заказ/ })).toHaveCount(1);
    expect(await liveInserts(page)).toEqual([]);
    await expect(progress.locator('.solve-progress-text')).not.toContainText('вариант');
    await expect(progress.locator('.solve-progress-time')).toHaveText(/^\d+:\d\d$/);
    await expect(quick.getByRole('button', { name: 'Отменить расчёт' })).toBeVisible();
  } finally { release(); await page.unroute(/\/solver\.worker.*\.js/); }
  await expect(page.locator('.quick-order .solve-progress')).toHaveCount(0);
});

test('раздел «Вся цепочка» свёрнут, открывается с клавиатуры, показывает конструктор', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
  await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
  const result = quick.getByRole('region', { name: 'Результат заказа' });
  const summary = result.getByText('Вся цепочка · 2 блока');
  await expect(summary).toBeVisible();
  const chain = result.locator('details.quick-order-chain');
  await expect(chain).not.toHaveAttribute('open', '');
  await expect(chain.getByText(/конструктор/i)).toBeHidden();
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(chain).toHaveAttribute('open', '');
  const items = chain.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText(/плавильн/i);
  await expect(items.nth(1)).toContainText(/конструктор/i);
  await page.keyboard.press('Space');
  await expect(chain).not.toHaveAttribute('open', '');
  await quick.getByRole('button', { name: 'Продукт быстрого заказа', exact: true }).click();
  await page.getByRole('textbox', { name: 'Поиск: Продукт быстрого заказа' }).fill('Железный слиток');
  await page.getByRole('dialog').getByRole('button', { name: /^Железный слиток/ }).click();
  await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
  await expect(result.getByRole('heading', { name: 'Первый производственный блок' })).toBeVisible();
  await expect(result).toContainText(/плавильн/i);
  await expect(result.locator('details.quick-order-chain')).toHaveCount(0);
  await expect(result.getByText(/Вся цепочка/)).toHaveCount(0);
});

for (const [name, code, text] of [
  ['численный сбой', 'solve.numericFailureWithPlan', 'Решатель дал численный сбой на одной из ступеней уточнения.'],
  ['тайм-аут', 'solve.timedOutWithPlan', 'Время уточнения по полному набору рецептов истекло.'],
]) test(`быстрый заказ объясняет, почему план приближённый: ${name}`, async ({ page }) => {
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const patch = `const __patched = self.postMessage.bind(self); self.postMessage = message => {
      for (const { result } of message.report.variants) {
        result.message = { code: '${code}' };
        result.searchProgress = { completedTiers: 2 };
      }
      __patched(message);
    };\n`;
    await route.fulfill({ response, body: patch + await response.text() });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
  await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
  const result = quick.getByRole('region', { name: 'Результат заказа' });
  await expect(result.getByRole('heading', { name: 'Первый производственный блок' })).toBeVisible();
  await expect(result).toContainText(text);
});

test('расчёт своей фабрики не выдаётся за прежний план отдельного заказа и ждёт возврата', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  const board = page.locator('.result-board'), results = page.getByRole('button', { name: 'Результаты', exact: true });
  await expect(board).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  await page.getByRole('region', { name: 'Рассчитать по продукту' }).getByRole('button', { name: 'Расширенные настройки' }).click();
  await results.click();
  await expect(page.locator('.empty-result')).toBeVisible();
  await expect(board).toHaveCount(0);
  await expect(page.locator('.stale-notice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await results.click();
  await expect(board).toBeVisible();
  await expect(page.locator('.stale-notice')).toHaveCount(0);
});
