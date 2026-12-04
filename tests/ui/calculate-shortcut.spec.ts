import { expect, test, type Page } from '@playwright/test';
import { chooseMaximum } from './chooseVariant';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Основная навигация' });
const calculate = (page: Page) => page.getByRole('button', { name: 'Рассчитать', exact: true });

test('Ctrl+Enter на «Целях» открывает результат и считает', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+Enter');
  await expect(nav(page).getByRole('button', { name: 'Результаты', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30000 });
});

test('Ctrl+Enter прямо из поля считает только что введённое количество', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Заданный выпуск Выполнить производственный заказ' }).click();
  await page.getByRole('checkbox', { name: 'Подобрать компромиссы для заданного выпуска' }).uncheck();
  const quantity = page.getByRole('textbox', { name: 'Количество продукта 1', exact: true });
  await quantity.fill('7.5');
  await quantity.press('Enter');
  await expect(nav(page).getByRole('button', { name: 'Цели и ограничения', exact: true })).toHaveAttribute('aria-current', 'page');
  await quantity.press('Control+Enter');
  await chooseMaximum(page);
  await expect(page.locator('.board-goal')).toContainText('заказ 7,5', { timeout: 60000 });
});

test('Ctrl+Enter ничего не делает во время расчёта, при окне сброса, в быстром заказе и на «Рецептах»', async ({ page }) => {
  await page.goto('/');
  let workers = 0;
  page.on('request', request => { if (/solver\.worker.*\.js/.test(request.url())) workers += 1; });

  await page.getByRole('button', { name: 'Сбросить план', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  await page.keyboard.press('Control+Enter');
  await expect(nav(page).getByRole('button', { name: 'Цели и ограничения', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();

  await nav(page).getByRole('button', { name: 'Рецепты', exact: true }).click();
  await page.keyboard.press('Control+Enter');
  await expect(nav(page).getByRole('button', { name: 'Рецепты', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(workers).toBe(0);

  await nav(page).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/solver\.worker.*\.js/, async route => { await held; await route.continue().catch(() => {}); });
  try {
    await calculate(page).click();
    await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
    await page.keyboard.press('Control+Enter');
    await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
    expect(workers).toBe(1);
  } finally { release(); await page.unroute(/\/solver\.worker.*\.js/); }
});

test('Ctrl+Enter в открытом окне «Поделиться заказом» не запускает расчёт за ним', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Поделиться заказом', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toBeVisible();
  await expect(nav(page).getByRole('button', { name: 'Цели и ограничения', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('на экранах, где сочетание не работает, кнопка его не подсказывает', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  for (const tab of ['Рецепты', 'Технологии', 'Схемы разделителей']) {
    await nav(page).getByRole('button', { name: tab, exact: true }).click();
    await expect(calculate(page)).not.toHaveAttribute('aria-keyshortcuts');
    await expect(calculate(page).locator('kbd')).toHaveCount(0);
  }
  await nav(page).getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(calculate(page)).toHaveAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
});

for (const width of [1920, 390]) test(`кнопка «Рассчитать» сохраняет имя, подсказка сочетания ${width === 390 ? 'скрыта' : 'видна'}, ширина ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await expect(calculate(page)).toHaveAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
  const hint = calculate(page).locator('kbd');
  if (width === 390) await expect(hint).toBeHidden(); else await expect(hint).toHaveText('Ctrl+Enter');
});
