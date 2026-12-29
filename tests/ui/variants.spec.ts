import { catalog } from './catalog';
import { showVariantCards, variantCell } from './chooseVariant';
import { liveInserts, watchLiveInserts } from './liveInserts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { largeOrder } from '../largeOrderFixture';

const cardsViewport = { width: 850, height: 900 };
const plan = createDefaultPlan(catalog);
plan.targets = [{ itemId: 'modular-frame', rate: 1, weight: 1, scale: 1 }];
plan.sources = ['iron-ore', 'copper-ore'].map((itemId, index) => ({ id: itemId, itemId, kind: 'flow', limit: index ? 60 : 120, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }));
plan.settings.enabledRecipeIds = ['iron-ingot', 'copper-ingot', 'iron-plate', 'iron-rod', 'wire', 'screw', 'reinforced-iron-plate', 'modular-frame', 'alt-modular-frame2', 'alt-stitched-iron-plate', 'alt-screw', 'alt-iron-wire', 'alt-bolted-iron-plate'];
plan.settings.beltId = 'belt2';
/** Ответы worker после первого приходят с задержкой: расчёт остаётся незавершённым на время проверки. */
async function holdLaterVariants(page: Page, ms = 4000) {
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const hold = `const __post = self.postMessage.bind(self); let __sent = 0; self.postMessage = (...args) => __sent++ ? setTimeout(() => __post(...args), ${ms}) : __post(...args);\n`;
    await route.fulfill({ response, body: hold + await response.text() });
  });
}

const comparisonName = 'Сравнение вариантов, горизонтальная прокрутка';
const tableCell = (table: Locator, rowName: string, column: number) => table.getByRole('row').filter({ has: table.page().getByRole('rowheader', { name: rowName, exact: true }) }).getByRole('cell').nth(column);
const columnChoose = (table: Locator, name: string) => table.getByRole('columnheader').filter({ hasText: name }).getByRole('button', { name: 'Использовать вариант', exact: true });

test('выбор экономичного варианта из таблицы сохраняет его настройки и открывает именно его схему', async ({ page }) => {
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Варианты производства', exact: true })).toBeVisible();
  await showVariantCards(page);
  const table = page.getByRole('region', { name: comparisonName });
  await expect(table.getByRole('button', { name: 'Выпуск продуктов', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(table).toContainText('8,889');
  await expect(columnChoose(table, 'Экономия энергии')).toBeEnabled();
  const power = (await tableCell(table, 'Средняя мощность', 1).innerText()).split('\n')[0].replace(/\s*МВт$/, '');
  await page.screenshot({ path: 'output/playwright/production-variants-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'output/playwright/production-variants-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Loading a solver again would fail: selection must use the completed result.
  await page.route(/\/solver\.worker/, route => route.abort());
  await columnChoose(table, 'Экономия энергии').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.board-energy')).toContainText(power);
  await expect(page.locator('.construction-panel')).toContainText('сборный каркас');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!));
  expect(saved.settings.outputSlack).toBe(10);
  expect(saved.settings.smoothPowerExtraMachines).toBe(0);
  await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
  await columnChoose(table, 'Максимальный выпуск').click();
  await expect(page.locator('.board-goal')).toContainText('8,889');
  await page.reload();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.outputSlack)).toBe(0);
});

test('«Переставить»: отметки выбранного варианта дают число у варианта с другими зданиями', async ({ page }) => {
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  const table = page.getByRole('region', { name: comparisonName });
  await expect(columnChoose(table, 'Экономия энергии')).toBeEnabled({ timeout: 30000 });
  await expect(table.getByRole('button', { name: 'Переставить', exact: true })).toHaveCount(0);
  await columnChoose(table, 'Максимальный выпуск').click();
  const boxes = page.getByRole('checkbox', { name: /^Построено: / });
  await expect(boxes.first()).toBeVisible();
  for (const box of await boxes.all()) await box.check();
  await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
  await table.getByRole('button', { name: 'Переставить', exact: true }).click();
  const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Построенных машин не на месте', exact: true }) });
  const count = async (title: string) => Number((await (await variantCell(page, title, row)).innerText()).split('\n')[0].replace(/\D/g, ''));
  expect(await count('Максимальный выпуск')).toBe(0);
  expect(await count('Экономия энергии')).toBeGreaterThan(0);
});

test('«Переставить» считает машины, построенные сверх расчётного числа', async ({ page }) => {
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  const table = page.getByRole('region', { name: comparisonName });
  await expect(columnChoose(table, 'Экономия энергии')).toBeEnabled({ timeout: 30000 });
  await columnChoose(table, 'Максимальный выпуск').click();
  const block = page.locator('.production-step').filter({ has: page.locator('.step-title small', { hasText: /^Конструктор$/ }) }).first();
  const machines = block.locator('> summary > span:nth-child(2)');
  const calculated = Number(await machines.innerText());
  await block.locator('.machine-multiple > summary').click();
  await block.getByRole('textbox', { name: 'Кратно' }).fill('100');
  await block.getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await expect(machines).toHaveText('100');
  await block.getByRole('checkbox', { name: /^Построено: / }).check();
  await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
  await table.getByRole('button', { name: 'Переставить', exact: true }).click();
  const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Построенных машин не на месте', exact: true }) });
  const count = async (title: string) => Number((await (await variantCell(page, title, row)).innerText()).split('\n')[0].replace(/\D/g, ''));
  expect(await count('Максимальный выпуск')).toBe(0);
  expect(await count('Экономия энергии')).toBeGreaterThan(calculated);
});

test('1440 px: видна таблица сравнения; 390 px: карточки; одинаковые строки раскрываются с клавиатуры', async ({ page }) => {
  const lossless = structuredClone(plan); lossless.mode = 'target';
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), lossless);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  const table = page.getByRole('region', { name: comparisonName });
  await expect(table).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(table.getByRole('columnheader').nth(1)).toContainText('выбран');
  await expect(table.getByText('лучшее').first()).toBeVisible();
  const equal = table.getByRole('button', { name: /^Одинаково у всех · \d+$/ });
  await expect(equal, 'в заказе с фиксированным выпуском выпуск равен у всех вариантов, группа обязана быть').toBeVisible();
  await equal.focus();
  await expect(equal).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(equal).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(equal).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 851, height: 900 });
  await expect(table).toBeVisible();
  await page.setViewportSize({ width: 850, height: 900 });
  await expect(table).toBeHidden();
  await expect(page.getByRole('article').first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(table).toBeHidden();
});

test('ошибки всех вариантов остаются видимыми отдельно', async ({ page }) => {
  const invalid = structuredClone(plan); invalid.mode = 'target'; invalid.targets[0].rate = 1e-8;
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), invalid);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(4, { timeout: 30000 });
  for (const index of [0, 1, 2, 3]) await expect(cards.nth(index)).toContainText('Ошибка расчёта');
  await expect(page.getByRole('button', { name: 'Использовать вариант' })).toHaveCount(0);
});

test('разные малые выпуски показаны как «< 0,001», не как ноль, и ни один не назван лучшим', async ({ page }) => {
  const small = createDefaultPlan(catalog);
  small.targets = [{ itemId: 'iron-ingot', rate: 1, weight: 1, scale: 1 }];
  small.settings.enabledRecipeIds = ['iron-ingot'];
  small.sources = [{ ...plan.sources[0], limit: 0.000001 }];
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), small);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  const table = page.getByRole('region', { name: comparisonName });
  await expect(table.getByRole('button', { name: 'Выпуск продуктов', exact: true })).toHaveCount(0, { timeout: 10000 });
  await table.getByRole('button', { name: /^Одинаково у всех · \d+$/ }).click();
  const output = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Железный слиток', exact: true }) });
  const cells = output.getByRole('cell');
  expect(await cells.count()).toBeGreaterThan(1);
  for (const cell of await cells.all()) await expect(cell).toContainText('< 0,001');
  await expect(output).not.toContainText('лучшее');
  await expect(output).not.toContainText('к выбранному');
  await page.setViewportSize(cardsViewport);
  await expect(page.getByRole('article', { name: 'Экономия энергии', exact: true })).toContainText('< 0,001');
});

test('изменение плана во время расчёта отменяет запрос и исключает поздний ответ', async ({ page }) => {
  await page.goto('/');
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const workerRoute = /\/solver\.worker/;
  await page.route(workerRoute, async route => { await pending; await route.continue().catch(() => {}); });
  try {
    await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
    await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
    await page.getByRole('textbox', { name: 'Потеря выпуска для экономичных вариантов' }).fill('7');
    await expect(page.getByRole('button', { name: 'Отменить расчёт' })).toHaveCount(0);
    release();
    await page.getByRole('button', { name: 'Результаты', exact: true }).click();
    await expect(page.getByText('Настройки изменились. Запустите подбор вариантов заново.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Использовать вариант' })).toHaveCount(0);
    await expect(page.locator('.result-board')).toHaveCount(0);
  } finally { release(); await page.unroute(workerRoute); }
});

test('изменённые настройки запрещают выбор старого варианта; настройки сравнения сохраняются', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  await expect(page.getByRole('article').first().getByRole('button', { name: 'Использовать вариант' })).toBeEnabled({ timeout: 30000 });
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('textbox', { name: 'Потеря выпуска для экономичных вариантов', exact: true }).fill('7');
  await page.getByRole('textbox', { name: 'Дополнительные машины для экономии', exact: true }).fill('2');
  await page.getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toBeVisible();
  for (const button of await page.getByRole('button', { name: 'Использовать вариант' }).all()) await expect(button).toBeDisabled();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Результаты', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Потеря выпуска для экономичных вариантов' })).toHaveValue('7');
  await expect(page.getByRole('textbox', { name: 'Дополнительные машины для экономии' })).toHaveValue('2');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const width of [1440, 390]) test(`${width} px: правка плана при открытых карточках вариантов → плашка с перечнем, «Пересчитать» работает`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  const cards = page.getByRole('region', { name: 'Выбор варианта производства', exact: true }), notice = page.locator('.stale-notice');
  await expect(cards).toBeVisible();
  await expect(notice).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Название плана' }).fill('Другой');
  await expect(cards.locator('.stale-notice')).toHaveText(/^План рассчитан для прежних настроек\. Изменено: название плана\. Числа ниже — до правки\./);
  await expect(notice).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: /пересчёт|прежних настроек/ })).toHaveText(['Требуется пересчёт']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await notice.getByRole('button', { name: 'Пересчитать', exact: true }).click();
  await expect(page.locator('.variant-title')).toBeFocused();
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.result-board').or(cards.getByRole('button', { name: 'Использовать вариант' }).first()).first()).toBeVisible({ timeout: 30000 });
});

test('карточка «Проще построить» показывает число рецептов и настраивается с клавиатуры', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await page.goto('/');
  const field = page.getByRole('textbox', { name: 'Дополнительные машины для простоты' });
  await field.focus();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('20');
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.variantOptions.simplerExtraPercent)).toBe(20);
  const simple = page.getByRole('article', { name: 'Проще построить', exact: true });
  const merged = page.getByText('«Проще построить» совпадает');
  await expect(simple.or(merged)).toBeVisible({ timeout: 30000 });
  if (await simple.isVisible()) {
    await expect(simple).toContainText('Разных рецептов');
    await expect(simple).toContainText('+ 20%');
  }
  await expect(page.getByRole('article', { name: 'Максимальный выпуск', exact: true })).toContainText('Разных рецептов');
});

test('сводка ограничений описывает порядок целей принятого варианта «Проще построить»', async ({ page }) => {
  const simple = structuredClone(plan);
  simple.settings.objective = 'smooth-power';
  simple.settings.recipesFirst = { extraPercent: 15 };
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), simple);
  await page.goto('/');
  const summary = page.getByRole('complementary', { name: 'Активные ограничения' });
  await expect(summary).toContainText('разные рецепты в бюджете «минимум машин + 15%»');
  await expect(summary).toContainText('здания → энергия с подбором частот → условная стоимость сырья');
});

test('основной вариант выбирается до конца расчёта, остальные дорешиваются в фоне', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await holdLaterVariants(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const maximum = page.getByRole('article', { name: 'Максимальный выпуск', exact: true });
  await maximum.getByRole('button', { name: 'Использовать вариант', exact: true }).click({ timeout: 30000 });
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Максимальный выпуск', exact: true })).toBeVisible();
  await expect(page.locator('.results-column .solve-progress')).toHaveCount(0);
  await expect(page.locator('.solve-progress')).toBeVisible();
  await expect(page.locator('.board-goal')).toContainText('8,889');
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toHaveCount(0, { timeout: 30000 });
  await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
  await expect(page.getByText('Считается…')).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Экономия энергии', exact: true }).getByRole('button', { name: 'Использовать вариант', exact: true })).toBeEnabled();
});

test('нерешённые варианты после отмены помечены отдельно, решённый остаётся выбираемым', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await holdLaterVariants(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const maximum = page.getByRole('article', { name: 'Максимальный выпуск', exact: true });
  await expect(maximum.getByRole('button', { name: 'Использовать вариант', exact: true })).toBeEnabled({ timeout: 30000 });
  await expect(page.getByText('Считается…').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Подбор завершён без доступного варианта')).toHaveCount(0);
  await page.getByRole('button', { name: 'Отменить расчёт', exact: true }).click();
  await expect(page.getByText('Не рассчитан', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await maximum.getByRole('button', { name: 'Использовать вариант', exact: true }).click();
  await expect(page.locator('.board-goal')).toContainText('8,889');
  await expect(page.locator('.results-column [role="alert"]')).toHaveCount(0);
});

test('правка плана после раннего выбора останавливает фоновые варианты', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await holdLaterVariants(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await page.getByRole('article', { name: 'Максимальный выпуск', exact: true }).getByRole('button', { name: 'Использовать вариант', exact: true }).click({ timeout: 30000 });
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.locator(':not(.field-help) > summary').filter({ hasText: 'Энергия и ограничения' }).click();
  await page.getByLabel('Резерв сети', { exact: true }).fill('5');
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible();
});

test('рабочий план на 14 продуктов открывается до завершения, отмена и продолжение сохраняют его', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), largeOrder(catalog));
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const working = page.getByRole('region', { name: 'Рабочие планы', exact: true });
  await working.getByRole('button', { name: 'Открыть рабочий план' }).first().click({ timeout: 20000 });
  await expect(page.getByRole('heading', { name: 'Построить', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.enabledRecipeIds.length)).toBe(141);
  await page.getByRole('button', { name: 'Вернуться к вариантам' }).click();
  await page.getByRole('button', { name: 'Отменить расчёт' }).click();
  await page.getByRole('button', { name: 'Продолжить оптимизацию' }).click();
  await expect(working.getByRole('button').first()).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Отменить расчёт' })).toBeVisible();
});

test('пока решается первый вариант, полоса хода расчёта бежит, а не стоит пустой', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), largeOrder(catalog));
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const firstVariant = page.locator('.solve-progress').filter({ hasText: /Решаем вариант 1 из \d+/ });
  await expect(firstVariant.locator('.solve-progress-fill.is-indeterminate')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Отменить расчёт', exact: true }).click();
});

const single = createDefaultPlan(catalog);
single.mode = 'target';
single.targets = [{ itemId: 'iron-ingot', rate: 1, weight: 1, scale: 1 }];
single.settings.enabledRecipeIds = ['iron-ingot'];
single.sources = [{ ...plan.sources[0], limit: 120 }];
const draft = (page: Page) => page.evaluate(() => localStorage.getItem('ficsit-plan-v1'));

test('совпавшие варианты → табло видно без клика, план в черновике не изменился', async ({ page }) => {
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, single);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible();
  const before = await draft(page);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.board-energy')).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('button', { name: 'Использовать вариант' })).toHaveCount(0);
  expect(await draft(page)).toBe(before);
});

test('два решённых варианта → табло первого открыто без клика, показ и переключение не меняют черновик', async ({ page }) => {
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible();
  const before = await draft(page);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const shown = page.getByRole('group', { name: 'Показанный вариант', exact: true });
  await expect(shown.getByRole('button', { name: 'Максимальный выпуск', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  await expect(page.locator('.result-board')).toBeVisible();
  expect(await draft(page)).toBe(before);
  const energy = await page.locator('.board-energy').innerText();
  await shown.getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await expect(page.locator('.board-energy')).not.toHaveText(energy);
  expect(await draft(page)).toBe(before);
  await page.getByRole('button', { name: 'Принять вариант', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.outputSlack)).toBe(10);
});

test('переключение варианта → числа табло меняются, «Требуется пересчёт» нет; «Принять вариант» записывает снимок', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  const economy = page.getByRole('article', { name: 'Экономия энергии', exact: true });
  await expect(economy.getByRole('button', { name: 'Использовать вариант', exact: true })).toBeEnabled({ timeout: 30000 });
  await page.getByRole('article', { name: 'Максимальный выпуск', exact: true }).getByRole('button', { name: 'Использовать вариант', exact: true }).click();
  const kpi = page.locator('.board-energy');
  await expect(kpi).toBeVisible();
  const first = await kpi.innerText();
  const accepted = await draft(page);
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toHaveCount(0);
  await page.getByRole('group', { name: 'Показанный вариант', exact: true }).getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Экономия энергии', exact: true })).toBeVisible();
  await expect(kpi).not.toHaveText(first);
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toHaveCount(0);
  expect(await draft(page)).toBe(accepted);
  await page.getByRole('button', { name: 'Принять вариант', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.outputSlack)).toBe(10);
});

test('показ варианта, затем правка плана → «Требуется пересчёт», «Принять вариант» недоступно', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => { if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); } }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await showVariantCards(page);
  await expect(page.getByRole('article', { name: 'Экономия энергии', exact: true }).getByRole('button', { name: 'Использовать вариант', exact: true })).toBeEnabled({ timeout: 30000 });
  await page.getByRole('article', { name: 'Максимальный выпуск', exact: true }).getByRole('button', { name: 'Использовать вариант', exact: true }).click();
  await page.getByRole('group', { name: 'Показанный вариант', exact: true }).getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('textbox', { name: 'Потеря выпуска для экономичных вариантов', exact: true }).fill('7');
  await page.getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Принять вариант', exact: true })).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Показанный вариант', exact: true }).getByRole('button').first()).toBeDisabled();
});

test('ход расчёта показывает номер варианта и растущее время без пустой иллюстрации', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await holdLaterVariants(page, 8000);
  await watchLiveInserts(page);
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const progress = page.locator('.solve-progress');
  await expect(progress.locator('.solve-progress-text')).toHaveText('Решаем вариант 2 из 4', { timeout: 30000 });
  await expect(page.locator('[role="status"]').filter({ hasText: 'Решаем вариант 2 из 4' })).toHaveCount(1);
  await expect(page.locator('[role="status"]').filter({ hasText: /Подбираем рецепты/ })).toHaveCount(0);
  expect(await liveInserts(page)).toEqual([]);
  await expect(page.locator('.results-column .solve-progress')).toHaveCount(0);
  await expect(page.locator('.empty-result')).toHaveCount(0);
  await expect(page.locator('.results-column .status-badge.optimal')).toHaveCount(0);
  const time = progress.locator('.solve-progress-time');
  await expect(time).toHaveText(/^\d+:\d\d$/);
  const before = await time.innerText();
  await page.clock.fastForward(5000);
  await expect.poll(() => time.innerText()).not.toBe(before);
  await expect(page.locator('[role="status"]').filter({ hasText: /\d+:\d\d/ })).toHaveCount(0);
  await page.getByRole('article', { name: 'Максимальный выпуск', exact: true }).getByRole('button', { name: 'Использовать вариант', exact: true }).click();
  await expect(progress).toBeVisible();
  await expect(page.locator('.results-column .spinner')).toHaveCount(0);
});

test('итоговая подсказка выбора объявляется уже существовавшей областью статуса', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await watchLiveInserts(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.solve-progress')).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByRole('heading', { name: 'Максимальный выпуск', exact: true })).toBeVisible();
  expect(await liveInserts(page)).toEqual([]);
});

test('«Продолжить оптимизацию» до первого ответа показывает общий текст, а не прошлый номер варианта', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await holdLaterVariants(page, 60000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.solve-progress-text')).toHaveText('Решаем вариант 2 из 4', { timeout: 30000 });
  await page.getByRole('button', { name: 'Отменить расчёт', exact: true }).click();
  await expect(page.locator('.solve-progress')).toHaveCount(0);
  await page.unroute(/solver\.worker/);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/solver\.worker/, async route => { await held; await route.continue().catch(() => {}); });
  try {
    await page.getByRole('button', { name: 'Продолжить оптимизацию', exact: true }).click();
    await expect(page.locator('.solve-progress-text')).toHaveText('Подбираем рецепты и балансируем потоки…');
    await expect(page.locator('.solve-progress-text')).not.toContainText('вариант');
  } finally { release(); await page.unroute(/solver\.worker/); }
});

/** Меняет ход поиска в готовом ответе worker; сами планы остаются от решателя. */
async function patchSearchProgress(page: Page, changes: Record<string, { stopped: boolean; sameAs?: string }>) {
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const patch = `const __patched = self.postMessage.bind(self); self.postMessage = message => {
      for (const variant of message.report.variants) {
        const change = ${JSON.stringify(changes)}[variant.id];
        if (!change || !message.done) continue;
        variant.sameAs = change.sameAs;
        variant.result.message = { code: change.stopped ? 'solve.numericFailureWithPlan' : 'solve.timedOutWithPlan' };
        variant.result.searchProgress = { completedTiers: 2, ...(change.stopped ? { stopped: 'numeric' } : {}) };
      }
      __patched(message);
    };\n`;
    await route.fulfill({ response, body: patch + await response.text() });
  });
}

test('вариант после численного сбоя помечен приближённым, продолжать нечего, и после перезагрузки тоже', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await patchSearchProgress(page, { economy: { stopped: true } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const check = async () => {
    await expect(page.getByRole('heading', { name: 'Максимальный выпуск', exact: true })).toBeVisible({ timeout: 30000 });
    await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
    const economy = page.getByRole('article', { name: 'Экономия энергии · приближённо', exact: true });
    await expect(economy).toContainText('Решатель дал численный сбой на одной из ступеней уточнения.');
    await expect(economy.getByRole('button', { name: 'Использовать вариант', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Продолжить оптимизацию', exact: true })).toHaveCount(0);
  };
  await check();
  await page.reload();
  await check();
});

test('скрытый как совпавший вариант, который ещё можно уточнить, оставляет «Продолжить оптимизацию»', async ({ page }) => {
  await page.setViewportSize(cardsViewport);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await patchSearchProgress(page, { maximum: { stopped: true }, economy: { stopped: false, sameAs: 'maximum' } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Продолжить оптимизацию', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('article', { name: 'Максимальный выпуск · приближённо', exact: true })).toBeVisible();
});

for (const unproven of [true, false]) {
  test(`подпись бюджета машин: ${unproven ? 'от найденного плана — минимум не доказан' : 'доказанный минимум — прежняя'}`, async ({ page }) => {
    await page.setViewportSize(cardsViewport);
    await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
    if (unproven) await page.route(/solver\.worker/, async route => {
      const response = await route.fetch();
      const patch = `const __patched = self.postMessage.bind(self); self.postMessage = message => {
        const economy = message.done ? message.report.variants.find(variant => variant.id === 'economy') : undefined;
        if (economy?.result.machineBudget) {
          const budget = economy.result.machineBudget = { ...economy.result.machineBudget, unproven: true };
          economy.result.message = { code: 'solve.unprovenMachineMinimum', params: { machines: budget.minimum, limit: budget.limit } };
          economy.result.searchProgress = { completedTiers: 1 };
        }
        __patched(message);
      };\n`;
      await route.fulfill({ response, body: patch + await response.text() });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
    await showVariantCards(page);
    const card = page.getByRole('article', { name: unproven ? 'Уточнение · Экономия энергии' : 'Экономия энергии', exact: true });
    await expect(card).toBeVisible({ timeout: 30000 });
    const budget = card.locator('.variant-metrics > div').filter({ hasText: 'Общий бюджет машин' });
    if (unproven) {
      await expect(budget).toContainText(/Найденный план: \d+, минимум не доказан\./);
      await expect(budget).not.toContainText('Компактный вариант');
      await expect(card).toContainText(/Минимум машин не доказан: бюджет до \d+ машин[ыа]? отсчитан от найденного плана на \d+ машин[уы]?\. Продолжение поиска может его сузить\./);
    } else {
      await expect(budget).toContainText(/Компактный вариант: \d+\./);
      await expect(card).not.toContainText('не доказан');
    }
  });
}
