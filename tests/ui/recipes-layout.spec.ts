import { catalog } from './catalog';
import { expect, test, type Page } from '@playwright/test';
import type { Plan } from '../../packages/domain/types';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { createFactory, createWorld } from '../../packages/domain/worlds';

const draft = (page: Page): Promise<Plan> => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!));
async function openRecipes(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Рецепты', exact: true }).click();
  await expect(page.locator('.recipe-group').first()).toBeVisible();
}
const headingLevels = (page: Page) => page.locator('main').evaluate(main => [...main.querySelectorAll('h1, h2, h3, h4, h5, h6')]
  .filter(node => (node as HTMLElement).offsetParent !== null || node.closest('summary'))
  .map(node => Number(node.tagName[1])));

function expectNoSkippedLevels(levels: number[]) {
  expect(levels[0]).toBe(1);
  for (let i = 1; i < levels.length; i++) expect(levels[i]!, `уровень ${i}: ${levels.join(',')}`).toBeLessThanOrEqual(levels[i - 1]! + 1);
}

test('уровни заголовков h1 → h2 → h3 без пропусков в обеих сортировках', async ({ page }) => {
  await openRecipes(page);
  const progressLevels = await headingLevels(page);
  expectNoSkippedLevels(progressLevels);
  expect(progressLevels).toContain(3);
  await page.getByLabel('Сортировка рецептов', { exact: true }).selectOption('category');
  await expect(page.locator('.recipe-group').first().locator('h3').first()).toBeVisible();
  const categoryLevels = await headingLevels(page);
  expectNoSkippedLevels(categoryLevels);
  expect(categoryLevels).toContain(4);
});

test('1920: поиск над фильтрами, все списки в одной строке и без обрезки выбранного значения', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openRecipes(page);
  const filters = page.locator('.catalog-filters > *');
  const bottoms = () => filters.evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().bottom)));
  expect(new Set(await bottoms()).size).toBe(1);
  await expect(page.getByText('Область поиска', { exact: true })).toBeVisible();
  const clipped = await page.locator('.catalog-toolbar select').evaluateAll(selects => {
    const context = document.createElement('canvas').getContext('2d')!;
    return selects.filter(select => {
      const style = getComputedStyle(select as HTMLSelectElement);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = (select as HTMLSelectElement).selectedOptions[0]!.text;
      const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return context.measureText(text).width > room;
    }).map(select => (select as HTMLSelectElement).selectedOptions[0]!.text);
  });
  expect(clipped).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(async () => new Set(await bottoms()).size).toBeGreaterThan(1);
  await expect(page.getByRole('button', { name: /^Фильтры/ })).toBeHidden();
});

test('390: фильтры свёрнуты под кнопку, список рецептов начинается в первом экране', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecipes(page);
  const toggle = page.getByRole('button', { name: 'Фильтры', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Сортировка рецептов', { exact: true })).toBeHidden();
  expect((await page.locator('.recipe-group').first().boundingBox())!.y).toBeLessThan(844);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Фильтр рецептов', { exact: true }).selectOption('alternate');
  await expect(page.getByRole('button', { name: 'Фильтры · 1', exact: true })).toBeVisible();
});

test('390: панель сравнения появляется, когда выбран рецепт', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecipes(page);
  const compare = page.getByRole('button', { name: /^Сравнить выбранные рецепты/ });
  await expect(compare).toHaveCount(0);
  const group = page.locator('.recipe-group').first();
  for (const more of await group.getByText('Подробнее и сравнение', { exact: true }).all()) await more.click();
  await group.getByRole('checkbox', { name: /^Выбрать для совместного сравнения/ }).and(page.locator(':enabled')).first().check();
  await expect(compare).toHaveText('Сравнить выбранные рецепты (1)');
});

test('свёрнутые на телефоне фильтры видны после расширения окна', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecipes(page);
  await expect(page.getByLabel('Сортировка рецептов', { exact: true })).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByLabel('Сортировка рецептов', { exact: true })).toBeVisible();
});

test('разгон закрыт в мире → предупреждение видно без раскрытия справки', async ({ page }) => {
  const plan = createFactory(createDefaultPlan(catalog), 'factory', createWorld(catalog, 'Мир', 'world')).plan;
  plan.settings.clock = 150;
  await page.addInitScript(seeded => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', 'yes');
    localStorage.setItem('ficsit-plan-v1', JSON.stringify(seeded));
  }, plan);
  await openRecipes(page);
  await expect(page.getByText('Разгон не открыт в мире', { exact: false })).toBeVisible();
  await expect(page.locator('.catalog-notes details.field-help')).not.toHaveAttribute('open', '');
});

test('группы свёрнуты, кроме первой; поиск раскрывает группы с совпадениями', async ({ page }) => {
  await openRecipes(page);
  const groups = page.locator('details.recipe-group');
  expect(await groups.count()).toBeGreaterThan(3);
  await expect(groups.nth(0)).toHaveAttribute('open', '');
  await expect(groups.nth(1)).not.toHaveAttribute('open', '');
  await expect(groups.nth(1).locator('.recipe-card')).toHaveCount(0);
  await groups.nth(1).locator('summary').click();
  await expect(groups.nth(1).locator('.recipe-card').first()).toBeVisible();

  await page.getByLabel('Поиск рецептов', { exact: true }).fill('слиток');
  const found = await groups.count();
  expect(found).toBeGreaterThan(1);
  for (let i = 0; i < found; i++) await expect(groups.nth(i)).toHaveAttribute('open', '');
});

test('после сброса фильтра раскрыты те же группы, что выбрал пользователь до него', async ({ page }) => {
  await openRecipes(page);
  const groups = page.locator('details.recipe-group');
  await groups.nth(2).locator('summary').click();
  const openStates = () => groups.evaluateAll(nodes => nodes.map(node => (node as HTMLDetailsElement).open));
  const before = await openStates();
  const cards = await page.locator('.recipe-card').count();
  const filter = page.getByLabel('Фильтр рецептов', { exact: true });
  await filter.selectOption('enabled');
  await expect(groups.nth(1)).toHaveAttribute('open', '');
  await filter.selectOption('all');
  await expect.poll(openStates).toEqual(before);
  await expect(page.locator('.recipe-card')).toHaveCount(cards);
});

for (const replace of ['импорт', 'сброс'] as const) test(`${replace} плана снимает отмену массового действия; новый план не меняется`, async ({ page }) => {
  await openRecipes(page);
  await page.getByLabel('Поиск рецептов', { exact: true }).fill('слиток');
  await page.getByRole('button', { name: /^Выключить найденные: \d+$/ }).click();
  const undo = page.getByRole('button', { name: 'Отменить', exact: true });
  await expect(undo).toBeVisible();
  let expected: string[];
  if (replace === 'импорт') {
    const imported = createDefaultPlan(catalog);
    imported.name = 'Импортированный';
    imported.settings.enabledRecipeIds = [];
    expected = [];
    await page.getByLabel('Файл плана JSON').setInputFiles({ name: 'imported.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(imported)) });
    await expect.poll(async () => (await draft(page)).name).toBe('Импортированный');
  } else {
    expected = createDefaultPlan(catalog).settings.enabledRecipeIds;
    await page.getByRole('button', { name: 'Сбросить план', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Сбросить', exact: true }).click();
  }
  await expect(undo).toHaveCount(0);
  expect([...(await draft(page)).settings.enabledRecipeIds].sort()).toEqual([...expected].sort());
});

test('массовое выключение показывает число и отменяется в течение 10 с', async ({ page }) => {
  await openRecipes(page);
  const before = (await draft(page)).settings.enabledRecipeIds;
  await page.getByLabel('Поиск рецептов', { exact: true }).fill('слиток');
  const disable = page.getByRole('button', { name: /^Выключить найденные: \d+$/ });
  const count = Number((await disable.textContent())!.split(': ')[1]);
  expect(count).toBeGreaterThan(0);
  await disable.click();
  await expect(page.getByRole('status').filter({ hasText: `Выключено рецептов: ${count}.` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Выключить найденные: 0', exact: true })).toBeDisabled();
  expect((await draft(page)).settings.enabledRecipeIds).toHaveLength(before.length - count);
  await page.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect.poll(async () => [...(await draft(page)).settings.enabledRecipeIds].sort()).toEqual([...before].sort());
  await expect(page.getByRole('button', { name: 'Отменить', exact: true })).toHaveCount(0);
});
