import { expect, test, type Page } from '@playwright/test';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Основная навигация' });
const screens = [
  { tab: 'Рецепты', chunk: 'Recipes' },
  { tab: 'Схемы разделителей', chunk: 'SplitterSchemes' },
  { tab: 'Технологии', chunk: 'Technologies' },
  { tab: 'Миры и фабрики', chunk: 'Worlds' },
  { tab: 'Профили', chunk: 'Profiles' },
];
const chunkPattern = (name: string) => new RegExp(`/assets/${name}-[\\w-]+\\.js$`);

test('первая загрузка не тянет код пяти экранов, каждый экран открывается по требованию', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', request => { if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname); });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Цели и ограничения' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const { chunk } of screens) expect(scripts.some(path => chunkPattern(chunk).test(path)), chunk).toBe(false);
  for (const { tab, chunk } of screens) {
    await nav(page).getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: tab })).toBeVisible();
    await expect(page.locator('.lazy-screen-loading')).toHaveCount(0);
    expect(scripts.some(path => chunkPattern(chunk).test(path)), chunk).toBe(true);
  }
});

test('экран, чей код не загрузился, объясняет причину, остальное работает, «Повторить» открывает его', async ({ page }) => {
  let blocked = true;
  await page.route(chunkPattern('Recipes'), route => blocked ? route.abort() : route.continue());
  await page.goto('/');
  await nav(page).getByRole('button', { name: 'Рецепты', exact: true }).click();
  const failure = page.getByRole('alert').filter({ hasText: 'Экран не загрузился' });
  await expect(failure).toBeVisible();
  await expect(failure).toContainText('обновления приложения');

  await nav(page).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30000 });

  await nav(page).getByRole('button', { name: 'Рецепты', exact: true }).click();
  await expect(failure).toBeVisible();
  blocked = false;
  await failure.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('textbox', { name: 'Поиск рецептов', exact: true })).toBeVisible();
  await expect(failure).toHaveCount(0);
});

test('файл экрана удалён после обновления: повтор не помог → «Обновить приложение» перезагружает страницу', async ({ page }) => {
  await page.route(chunkPattern('Recipes'), route => route.abort());
  await page.goto('/');
  await nav(page).getByRole('button', { name: 'Рецепты', exact: true }).click();
  const failure = page.getByRole('alert').filter({ hasText: 'Экран не загрузился' });
  await expect(failure).toBeVisible();
  await expect(failure.getByRole('button', { name: 'Обновить приложение' })).toHaveCount(0);
  await failure.getByRole('button', { name: 'Повторить' }).click();
  await expect(failure).toContainText('Обновите страницу, чтобы загрузить новую версию');
  const reload = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
  await failure.getByRole('button', { name: 'Обновить приложение' }).click();
  await reload;
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('«Миры»: фокус остаётся на пункте навигации, несохранённый ввод переживает смену вкладки', async ({ page }) => {
  await page.goto('/');
  const worlds = nav(page).getByRole('button', { name: 'Миры и фабрики', exact: true });
  await worlds.click();
  const name = page.getByRole('textbox', { name: 'Название мира', exact: true });
  await expect(name).toBeVisible();
  await expect(worlds).toBeFocused();
  await name.fill('Черновик без сохранения');
  await nav(page).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await worlds.click();
  await expect(name).toHaveValue('Черновик без сохранения');
});
