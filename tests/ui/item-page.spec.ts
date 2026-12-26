import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { catalog } from './catalog';
import { REPORT_CACHE_KEY } from '../../apps/web/src/reportCache';
import { chooseMaximum } from './chooseVariant';
import { openSection } from './sections';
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

async function calculate(page: Page) {
  const plan = createDefaultPlan(catalog); plan.mode = 'target';
  plan.targets = [{ itemId: 'modular-frame', rate: 2, weight: 1, scale: 1 }];
  plan.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate', 'iron-rod', 'screw', 'reinforced-iron-plate', 'modular-frame'];
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30_000 });
}
const itemLink = (scope: Locator) => scope.locator('.item-link').first();
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
/** Прокрутка читается в момент клика: Playwright сам подводит ссылку, а незаконченный расчёт сдвигает страницу. */
async function follow(page: Page, link: Locator) {
  await link.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.evaluate(() => window.addEventListener('click', () => { document.documentElement.dataset.clickScroll = String(window.scrollY); }, { capture: true, once: true }));
  const name = (await link.innerText()).trim();
  await link.click();
  await expect(title(page, name)).toBeFocused();
  expect(await scrollY(page)).toBe(0);
  return Number(await page.locator('html').getAttribute('data-click-scroll'));
}
async function expectScroll(page: Page, wanted: number) {
  await expect.poll(async () => Math.abs(await scrollY(page) - wanted)).toBeLessThanOrEqual(50);
}

test('из третьего шага инструкции и обратно: вид, прокрутка, разделы и фокус на месте', async ({ page }) => {
  await calculate(page);
  await openSection(page, 'Готовая продукция');
  const steps = page.locator('.production-step');
  await steps.first().locator('> summary').click();
  const openStates = () => page.locator('.result-sections details').evaluateAll(nodes => nodes.map(node => (node as HTMLDetailsElement).open));
  const before = await openStates(), link = itemLink(steps.nth(2));
  const from = await follow(page, link);
  expect(from).toBeGreaterThan(300);
  await page.goBack();
  await expect(page).toHaveURL(/\?screen=results$/);
  await expect(link).toBeFocused();
  await expectScroll(page, from);
  expect(await openStates()).toEqual(before);
  await page.goForward();
  await page.goBack();
  await expectScroll(page, from);
  await page.evaluate(() => { location.hash = 'main-content'; });
  await expect.poll(() => scrollY(page)).toBeLessThan(from - 100);
  await page.goBack();
  await expectScroll(page, from);
});

test('браузер без checkVisibility открывает страницу предмета и возвращает фокус на ссылку', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(Element.prototype, 'checkVisibility'); });
  await calculate(page);
  const link = itemLink(page.locator('.production-step').nth(2));
  const from = await follow(page, link);
  await page.goBack();
  await expect(link).toBeFocused();
  await expectScroll(page, from);
});

test('ссылки табло и «Продуктов» открывают страницу предмета, «Назад» ведёт на ту же ссылку', async ({ page }) => {
  await calculate(page);
  const products = await openSection(page, 'Готовая продукция');
  for (const link of [itemLink(page.locator('.board-goal')), itemLink(page.locator('.board-flows')), itemLink(products)]) {
    const from = await follow(page, link);
    await page.goBack();
    await expect(link).toBeFocused();
    await expectScroll(page, from);
  }
});

test('«Назад» после перезагрузки страницы предмета возвращает прокрутку результатов', async ({ page }) => {
  await calculate(page);
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), REPORT_CACHE_KEY)).toContain('modular-frame');
  const from = await follow(page, itemLink(page.locator('.production-step').nth(2)));
  await page.reload();
  await expect(allRecipes(page)).toBeVisible();
  await page.goBack();
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30_000 });
  await expectScroll(page, from);
});

test('переход со схемы на весь экран закрывает её, «Назад» не открывает снова', async ({ page }) => {
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const expand = page.getByRole('button', { name: 'На весь экран', exact: true });
  await expand.click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  await dialog.locator('.schematic-node-button').first().click();
  const from = await scrollY(page), link = itemLink(dialog.locator('.schematic-details')), name = await link.innerText();
  await link.click();
  await expect(title(page, name)).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/view=schematic/);
  await expect(expand).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expectScroll(page, from);
});

test('переход со схемы в разделе: узел остаётся выбранным', async ({ page }) => {
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await page.locator('.schematic-node-button').first().click();
  const link = itemLink(page.locator('.schematic-details'));
  const from = await follow(page, link);
  await page.goBack();
  await expect(link).toBeFocused();
  await expectScroll(page, from);
});

test('с результатов по меню — верх страницы', async ({ page }) => {
  await calculate(page);
  await follow(page, itemLink(page.locator('.production-step').nth(2)));
  await page.getByRole('navigation').getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(page.locator('.result-board')).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await scrollY(page)).toBe(0);
});

test('«Назад» в список рецептов возвращает прокрутку и фокус на ссылку', async ({ page }) => {
  await page.goto('/?screen=recipes');
  const link = page.locator('.recipe-card').last().locator('.item-link').first();
  const from = await follow(page, link);
  expect(from).toBeGreaterThan(300);
  await page.goBack();
  await expect(link).toBeFocused();
  await expectScroll(page, from);
});

test('второе «Назад» — из списка в результаты — не теряет фокус', async ({ page }) => {
  await calculate(page);
  await page.getByRole('navigation').getByRole('button', { name: 'Рецепты', exact: true }).click();
  const link = page.locator('.recipe-card .item-link').first();
  await follow(page, link);
  await page.goBack();
  await expect(link).toBeFocused();
  await page.goBack();
  await expect(page.locator('.result-board')).toBeVisible();
  await expect(page.locator('main')).toBeFocused();
});

test('«Назад» к найденному предмету возвращает фокус, хотя счётчики списка изменились', async ({ page }) => {
  await page.goto('/?screen=recipes');
  await search(page).fill('винт');
  const group = page.locator('details.recipe-group').first(), summary = group.locator('> summary');
  const before = await summary.innerText(), name = await group.getByRole('heading', { level: 3 }).first().innerText();
  await foundItem(page, 'Винты').click();
  await enable(page, name).click({ force: true });
  await page.goBack();
  await expect(summary).not.toHaveText(before);
  await expect(foundItem(page, 'Винты')).toBeFocused();
});

test('список без прежних фильтров: фокус не уходит на такую же ссылку в чужой карточке', async ({ page }) => {
  await page.goto('/?screen=recipes');
  await search(page).fill('железный прут');
  const card = page.locator('.recipe-card').filter({ has: page.getByRole('heading', { name: 'Железный прут', exact: true }) });
  await follow(page, card.getByRole('button', { name: 'Железный слиток', exact: true }));
  await page.getByRole('navigation').getByRole('button', { name: 'Технологии', exact: true }).click();
  await page.goBack();
  await expect(allRecipes(page)).toBeVisible();
  await page.goBack();
  await expect(search(page)).toHaveValue('');
  await expect(page.locator('main .recipe-card').getByRole('button', { name: 'Железный слиток', exact: true }).first()).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.matches('main, .catalog-list'))).toBe(true);
});

test('список короче прежнего: поздние изменения не прокручивают страницу', async ({ page }) => {
  await page.goto('/?screen=recipes');
  await page.getByLabel('Сортировка рецептов', { exact: true }).selectOption('category');
  const groups = page.locator('details.recipe-group');
  for (const index of [1, 2, 3, 4, 5, 6]) await groups.nth(index).locator('> summary').click();
  const from = await follow(page, itemLink(groups.nth(6).locator('.recipe-card').last()));
  await page.getByRole('navigation').getByRole('button', { name: 'Технологии', exact: true }).click();
  await page.goBack();
  await expect(allRecipes(page)).toBeVisible();
  await page.goBack();
  await expect(search(page)).toBeVisible();
  const shown = await scrollY(page);
  expect(shown).toBeLessThan(from - 100);
  await page.waitForTimeout(3500);
  await page.evaluate(() => { const block = document.createElement('div'); block.style.height = '20000px'; document.body.append(block); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await scrollY(page)).toBe(shown);
});

test('предмет, его сырьё и «Назад» — снова первый предмет', async ({ page }) => {
  await page.goto('/?screen=recipes&item=coal');
  const link = usedIn(page).locator('.recipe-card').filter({ hasText: 'Расход в минуту' }).getByRole('button', { name: 'Вода', exact: true });
  const from = await follow(page, link);
  await page.goBack();
  await expect(title(page, 'Уголь')).toBeVisible();
  await expect(page).toHaveURL(/item=coal$/);
  await expect(link).toBeFocused();
  await expectScroll(page, from);
});

test('ссылок нет в предпросмотре заказа, summary, label и карточках узлов', async ({ page }) => {
  await calculate(page);
  await expect(itemLink(page.locator('.production-step').first())).toBeVisible();
  await expect(page.locator(':is(label, summary, button) .item-link')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await page.locator('.schematic-node-button').first().click();
  await expect(itemLink(page.locator('.schematic-details'))).toBeVisible();
  await expect(page.locator('.schematic-node .item-link')).toHaveCount(0);
  await page.getByRole('button', { name: 'Поделиться заказом' }).click();
  const field = page.getByRole('textbox', { name: 'Ссылка на заказ' });
  await expect(field).toHaveValue(/#order=1\./);
  await page.evaluate(value => { location.hash = value; }, new URL(await field.inputValue()).hash);
  await expect(page.locator('.quick-order-block')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.item-link')).toHaveCount(0);
});

test('рецепт с побочным продуктом пересчитан на текущий предмет', async ({ page }) => {
  await page.goto('/?screen=recipes&item=heavy-oil-residue');
  const byProduct = catalog.recipes.find(recipe => !recipe.generation && recipe.outputs.findIndex(output => output.itemId === 'heavy-oil-residue') > 0)!;
  const card = produced(page).locator('.recipe-card').filter({ has: page.getByRole('heading', { name: byProduct.name, exact: true }) });
  await card.getByText('Подробнее').click();
  await expect(card.getByRole('combobox')).toHaveValue('heavy-oil-residue');
});

test('после «Все рецепты» фокус списка виден', async ({ page }) => {
  await page.goto('/?screen=recipes&item=screw');
  await allRecipes(page).focus();
  await page.keyboard.press('Enter');
  const list = page.getByRole('region', { name: 'Каталог рецептов: список', exact: true });
  await expect(list).toBeFocused();
  await expect(list).toHaveCSS('outline-style', 'solid');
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
