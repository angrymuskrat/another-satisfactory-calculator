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
  const filters = page.locator('.catalog-toolbar > :not(.search-field)');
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
