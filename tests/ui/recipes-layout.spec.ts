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
const stateGroup = (page: Page) => page.getByRole('group', { name: 'Состояние рецептов', exact: true });
const foundStatus = (page: Page) => page.getByRole('status').filter({ hasText: 'Найдено' });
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

test('1920: поиск над фильтрами, первый ряд — область, категория, источник и состояние в одной строке и без обрезки выбранного значения', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openRecipes(page);
  const filters = page.locator('.catalog-filters .catalog-filter');
  const tops = () => filters.evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top)));
  const [scope, category, source, state, sort, mode] = await tops();
  expect(new Set([scope, category, source, state]).size).toBe(1);
  expect(mode).toBe(sort);
  await expect(page.getByText('Область поиска', { exact: true })).toBeVisible();
  const clipped = await page.locator('.catalog-toolbar select').evaluateAll(selects => {
    const context = document.createElement('canvas').getContext('2d')!;
    return selects.filter(select => {
      const style = getComputedStyle(select as HTMLSelectElement);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = (select as HTMLSelectElement).selectedOptions[0]!.text;
      const room = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((width, side) => width - parseFloat(style[side as 'paddingLeft']), select.getBoundingClientRect().width);
      return context.measureText(text).width > room + .1;
    }).map(select => (select as HTMLSelectElement).selectedOptions[0]!.text);
  });
  expect(clipped).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(async () => new Set(await tops()).size).toBeGreaterThan(1);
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
  await page.getByRole('checkbox', { name: 'Только альтернативные', exact: true }).check();
  await expect(page.getByRole('button', { name: 'Фильтры · 1', exact: true })).toBeVisible();
  await stateGroup(page).getByRole('button', { name: 'Включённые', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Фильтры · 2', exact: true })).toBeVisible();
});

test('390: переключатель состояния переносится на строки без прокрутки и обрезки, кнопки не ниже 24 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecipes(page);
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  const group = stateGroup(page);
  await expect(group.getByRole('button')).toHaveCount(5);
  const boxes = await group.getByRole('button').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: Math.round(rect.top), height: rect.height, clipped: node.scrollWidth > node.clientWidth };
  }));
  expect(new Set(boxes.map(b => b.top)).size).toBeGreaterThan(1);
  for (const box of boxes) { expect(box.left).toBeGreaterThanOrEqual(0); expect(box.right).toBeLessThanOrEqual(390); expect(box.height).toBeGreaterThanOrEqual(24); expect(box.clipped).toBe(false); }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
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
  const state = stateGroup(page);
  await state.getByRole('button', { name: 'Включённые', exact: true }).click();
  await expect(groups.nth(1)).toHaveAttribute('open', '');
  await state.getByRole('button', { name: 'Все', exact: true }).click();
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

test('состояние — пять кнопок с aria-pressed; у «Доступных» видно пояснение про здание', async ({ page }) => {
  await openRecipes(page);
  const group = stateGroup(page);
  await expect(group.getByRole('button')).toHaveText(['Все', 'Доступные', 'Включённые', 'Выключенные', 'Закрытые']);
  await expect(group.getByRole('button', { name: 'Все', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const hint = page.getByText('Рецепт открыт и включён, его здание открыто и включено', { exact: false });
  await expect(hint).toBeHidden();
  await group.getByRole('button', { name: 'Доступные', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(group.getByRole('button', { name: 'Доступные', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(group.getByRole('button', { name: 'Все', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(hint).toBeVisible();
  await expect(group).toHaveAccessibleDescription(/его здание открыто и включено/);
});

test('«Закрытые» и «Только альтернативные» без мира: пустой список называет условия, сброс возвращает все рецепты и фокус на поиск', async ({ page }) => {
  await openRecipes(page);
  const before = await foundStatus(page).textContent();
  await stateGroup(page).getByRole('button', { name: 'Закрытые', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Только альтернативные', exact: true }).check();
  const empty = page.locator('.empty-panel');
  await expect(empty).toBeVisible();
  await expect(empty).toContainText('состояние «Закрытые»');
  await expect(empty).toContainText('только альтернативные');
  await expect(empty).toContainText('Без выбранного мира закрытых рецептов нет');
  await expect(page.locator('.recipe-card')).toHaveCount(0);
  await empty.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click();
  await expect(empty).toHaveCount(0);
  await expect(foundStatus(page)).toHaveText(before!);
  await expect(page.getByLabel('Поиск рецептов', { exact: true })).toBeFocused();
  await expect(stateGroup(page).getByRole('button', { name: 'Все', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('checkbox', { name: 'Только альтернативные', exact: true })).not.toBeChecked();
});

test('сброс фильтров чистит поиск, категорию и источник, но не сортировку и не единицы', async ({ page }) => {
  await openRecipes(page);
  await page.getByLabel('Поиск рецептов', { exact: true }).fill('такого-предмета-нет');
  await page.getByLabel('Категория рецептов', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Сортировка рецептов', { exact: true }).selectOption('name');
  await page.getByLabel('Единицы карточек рецептов', { exact: true }).selectOption('minute');
  const empty = page.locator('.empty-panel');
  await expect(empty).toContainText('поиск «такого-предмета-нет»');
  await expect(empty).toContainText('категория');
  await empty.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click();
  await expect(page.getByLabel('Поиск рецептов', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Категория рецептов', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Сортировка рецептов', { exact: true })).toHaveValue('name');
  await expect(page.getByLabel('Единицы карточек рецептов', { exact: true })).toHaveValue('minute');
});

test('«Выключенные» и «Только альтернативные»: число на кнопке включения равно числу найденных', async ({ page }) => {
  await openRecipes(page);
  await stateGroup(page).getByRole('button', { name: 'Выключенные', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Только альтернативные', exact: true }).check();
  const found = Number(/Найдено (\d+)/.exec((await foundStatus(page).textContent())!)![1]);
  expect(found).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: `Включить найденные открытые: ${found}`, exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Выключить найденные: 0', exact: true })).toBeDisabled();
});

test('1920: флажок «Только альтернативные» виден, внутри панели и не пересекается с соседями', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openRecipes(page);
  const check = page.locator('.catalog-filters > .setup-check');
  await expect(check).toBeVisible();
  const { panel, boxes } = await page.evaluate(() => {
    const rect = (node: Element) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const own = document.querySelector('.catalog-filters > .setup-check')!;
    return { panel: rect(document.querySelector('.catalog-toolbar')!), boxes: [rect(own), ...[...document.querySelectorAll('.catalog-filters > *')].filter(n => n !== own).map(rect)] };
  });
  const [own, ...others] = boxes;
  expect(own!.right).toBeLessThanOrEqual(panel.right);
  expect(own!.left).toBeGreaterThanOrEqual(panel.left);
  for (const other of others) expect(own!.right <= other.left || own!.left >= other.right || own!.bottom <= other.top || own!.top >= other.bottom).toBe(true);
});

for (const fontSize of [16, 24]) test(`шрифт браузера ${fontSize} px: флажок «Только альтернативные» стоит по центру полей своего ряда, поля не шире содержимого`, async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openRecipes(page);
  await page.evaluate(size => { document.documentElement.style.fontSize = `${size * .9375}px`; }, fontSize);
  const { check, fields, toolbar } = await page.evaluate(() => {
    const rect = (node: Element) => node.getBoundingClientRect().toJSON() as DOMRect;
    return { check: rect(document.querySelector('.catalog-filters > .setup-check')!), fields: [...document.querySelectorAll('.catalog-filters select, .catalog-state > .segmented')].map(rect), toolbar: rect(document.querySelector('.catalog-toolbar')!) };
  });
  const row = fields.filter(field => field.top < check.bottom && field.bottom > check.top);
  expect(row.length).toBeGreaterThan(0);
  for (const field of row) expect(Math.abs(check.top + check.height / 2 - field.top - field.height / 2)).toBeLessThanOrEqual(1);
  for (const field of fields) expect(field.width).toBeLessThan(toolbar.width / 2);
});

test('1440: выбор «Доступных» не сдвигает «Сортировку» и «Единицы»', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRecipes(page);
  const rows = () => page.evaluate(() => ['Сортировка рецептов', 'Единицы карточек рецептов'].map(label => {
    const box = document.querySelector(`select[aria-label="${label}"]`)!.getBoundingClientRect();
    return [Math.round(box.top), Math.round(box.left)];
  }));
  const before = await rows();
  await stateGroup(page).getByRole('button', { name: 'Доступные', exact: true }).click();
  await expect(page.getByText('Рецепт открыт и включён, его здание открыто и включено', { exact: false })).toBeVisible();
  expect(await rows()).toEqual(before);
});

test('сброс при источнике MAM и выбранном дереве: источник «все», поля дерева нет, «Фильтры» без числа', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecipes(page);
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByLabel('Источник открытия рецептов', { exact: true }).selectOption('mam');
  await page.getByLabel('Направление MAM', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Поиск рецептов', { exact: true }).fill('такого-предмета-нет');
  const empty = page.locator('.empty-panel');
  await expect(empty).toContainText('направление MAM');
  await empty.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click();
  await expect(page.getByLabel('Источник открытия рецептов', { exact: true })).toHaveValue('all');
  await expect(page.getByLabel('Направление MAM', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Фильтры', exact: true })).toBeVisible();
});
