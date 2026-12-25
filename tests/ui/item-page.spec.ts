import { expect, test, type Page } from '@playwright/test';
import { en } from '../../apps/web/src/i18n/en';

const search = (page: Page) => page.getByLabel('Поиск рецептов', { exact: true });
const foundItem = (page: Page, name: string) => page.getByRole('group', { name: 'Предметы', exact: true }).getByRole('button', { name, exact: true });
const title = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true });
const produced = (page: Page) => page.getByRole('region', { name: 'Рецепт', exact: true });
const usedIn = (page: Page) => page.getByRole('region', { name: 'Используется в', exact: true });
const allRecipes = (page: Page) => page.getByRole('button', { name: 'Все рецепты', exact: true });
const enable = (page: Page, name: string) => page.getByRole('checkbox', { name: `Включить рецепт ${name}`, exact: true });
const ALTERNATE = 'Альт.: литой винт';

for (const query of ['винт', 'screw']) test(`поиск «${query}» открывает страницу предмета с рецептами и потребителями`, async ({ page }) => {
  await page.goto('/?screen=recipes');
  await search(page).fill(query);
  await foundItem(page, 'Винты').click();
  await expect(page).toHaveURL(/\?screen=recipes&item=screw$/);
  await expect(title(page, 'Винты')).toBeFocused();
  await expect(produced(page).getByRole('heading', { level: 4 }).first()).toHaveText('Винты');
  await expect(usedIn(page).getByRole('heading', { level: 4, name: 'Ротор', exact: true })).toBeVisible();
  await expect(search(page)).toHaveCount(0);
});

test('включённая на странице альтернатива включена в списке после «Назад» и после перезагрузки', async ({ page }) => {
  await page.goto('/?screen=recipes');
  await search(page).fill('винт');
  await expect(enable(page, ALTERNATE)).not.toBeChecked();
  await foundItem(page, 'Винты').click();
  await enable(page, ALTERNATE).check({ force: true });
  await page.goBack();
  await expect(search(page)).toHaveValue('винт');
  await expect(enable(page, ALTERNATE)).toBeChecked();
  await page.goForward();
  await page.reload();
  await expect(title(page, 'Винты')).toBeVisible();
  await expect(enable(page, ALTERNATE)).toBeChecked();
});

test('фильтры и раскрытые группы списка переживают просмотр предмета', async ({ page }) => {
  await page.goto('/?screen=recipes');
  await page.getByLabel('Сортировка рецептов', { exact: true }).selectOption('category');
  const groups = page.locator('details.recipe-group');
  await groups.nth(2).locator('summary').click();
  const openStates = () => groups.evaluateAll(nodes => nodes.map(node => (node as HTMLDetailsElement).open));
  const before = await openStates();
  await groups.nth(2).locator('.item-link').first().click();
  await expect(allRecipes(page)).toBeVisible();
  await allRecipes(page).click();
  await expect(page).toHaveURL(/\?screen=recipes$/);
  await expect(page.getByLabel('Сортировка рецептов', { exact: true })).toHaveValue('category');
  expect(await openStates()).toEqual(before);
});

test('пункт меню «Рецепты» на странице предмета открывает список', async ({ page }) => {
  await page.goto('/?screen=recipes&item=screw');
  await expect(title(page, 'Винты')).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: 'Рецепты', exact: true }).click();
  await expect(page).toHaveURL(/\?screen=recipes$/);
  await expect(search(page)).toBeVisible();
});

test('возврат из заказа по ссылке открывает ту же страницу предмета', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Поделиться заказом' }).click();
  const field = page.getByRole('textbox', { name: 'Ссылка на заказ' });
  await expect(field).toHaveValue(/#order=1\./);
  const { hash } = new URL(await field.inputValue());
  await page.goto('/?screen=recipes&item=screw');
  await expect(title(page, 'Винты')).toBeVisible();
  await page.evaluate(value => { location.hash = value; }, hash);
  await page.getByRole('button', { name: 'Расширенные настройки' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Цели и ограничения');
  await page.getByRole('button', { name: 'Вернуться к своей фабрике' }).click();
  await expect(title(page, 'Винты')).toBeVisible();
  await expect(page).toHaveURL(/\?screen=recipes&item=screw$/);
});

for (const id of ['nope', 'constructor']) test(`неизвестный предмет «${id}» показывает список, адрес не переписан`, async ({ page }) => {
  await page.goto(`/?screen=recipes&item=${id}`);
  await expect(search(page)).toBeVisible();
  await expect(allRecipes(page)).toHaveCount(0);
  expect(new URL(page.url()).search).toBe(`?screen=recipes&item=${id}`);
});

test('пустые блоки названы: сырьё без рецептов, предмет без рецептов, предмет без потребителей', async ({ page }) => {
  await page.goto('/?screen=recipes&item=sam');
  await expect(produced(page)).toContainText('Добывается, рецептов нет');
  await page.goto('/?screen=recipes&item=wood');
  await expect(produced(page)).toContainText('Рецептов нет');
  await expect(produced(page)).not.toContainText('Добывается');
  await page.goto('/?screen=recipes&item=portable-miner');
  await expect(usedIn(page)).toContainText('Ни в одном рецепте не используется');
});

test('генератор на странице топлива — в группе выработки, вода в его карточке открывает свою страницу', async ({ page }) => {
  await page.goto('/?screen=recipes&item=coal');
  await expect(usedIn(page).getByRole('heading', { level: 4, name: 'Выработка энергии', exact: true })).toBeVisible();
  await usedIn(page).locator('.recipe-card').filter({ hasText: 'Расход в минуту' }).getByRole('button', { name: 'Вода', exact: true }).click();
  await expect(page).toHaveURL(/item=water$/);
  await expect(title(page, 'Вода')).toBeFocused();
});

test('весь путь с клавиатуры: поиск, предмет, продукт, список', async ({ page }) => {
  await page.goto('/?screen=recipes');
  await search(page).focus();
  await page.keyboard.type('винт');
  await foundItem(page, 'Винты').focus();
  await page.keyboard.press('Enter');
  await expect(title(page, 'Винты')).toBeFocused();
  await enable(page, ALTERNATE).focus();
  await page.keyboard.press('Space');
  await expect(enable(page, ALTERNATE)).toBeChecked();
  await usedIn(page).getByRole('heading', { level: 4, name: 'Ротор', exact: true }).getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(title(page, 'Ротор')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(allRecipes(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(search(page)).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(search(page)).toBeFocused();
});

test('кнопки предметов не вложены в label, summary и другие кнопки', async ({ page }) => {
  await page.goto('/?screen=recipes&item=water');
  await expect(title(page, 'Вода')).toBeVisible();
  expect(await page.locator('.item-link').count()).toBeGreaterThan(10);
  await expect(page.locator(':is(label, summary, button) .item-link')).toHaveCount(0);
});

test.describe('английский', () => {
  test.use({ locale: 'en-US' });
  test('страница предмета на английском', async ({ page }) => {
    await page.goto('/?screen=recipes&item=screw');
    await expect(title(page, 'Screws')).toBeVisible();
    await expect(page.getByRole('region', { name: en.recipes.producedBy, exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: en.recipes.usedIn, exact: true })).toBeVisible();
    expect(await page.locator('.catalog-view').innerText()).not.toMatch(/[а-яё]/i);
  });
});

test('390 px: страница не шире экрана, заголовки без пропусков уровней', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?screen=recipes&item=heavy-modular-frame');
  await expect(usedIn(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const levels = await page.locator('main').evaluate(main => [...main.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5')].filter(node => node.offsetParent).map(node => Number(node.tagName[1])));
  for (let i = 1; i < levels.length; i++) expect(levels[i]!, levels.join(',')).toBeLessThanOrEqual(levels[i - 1]! + 1);
});
