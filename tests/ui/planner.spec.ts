import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { openSection } from './sections';
import { liveInserts, watchLiveInserts } from './liveInserts';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createDefaultPlan } from '../../packages/domain/defaults';

test('расчёт, русский поиск, политики и невыполнимый заказ', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('complementary', { name: 'Активные ограничения' })).toContainText('здания → энергия с подбором частот');
  await expect(page.getByRole('heading', { name: 'Цели и ограничения', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.results-heading').getByText('Допустимое приближение', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Готовая продукция' })).toBeVisible();
  await page.screenshot({ path: 'output/playwright/planner-result.png', fullPage: true });
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить продукт' }).click();
  await page.getByLabel('Распределение между продуктами').selectOption('weighted');
  await expect(page.getByRole('textbox', { name: 'Вес продукта 2', exact: true })).toBeVisible();
  await page.getByLabel('Распределение между продуктами').selectOption('priority');
  await page.getByRole('button', { name: 'Повысить приоритет продукта 2' }).click();
  await page.getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Рецепты', exact: true }).click();
  await page.getByRole('textbox', { name: 'Поиск рецептов' }).fill('желез');
  await expect(page.locator('.recipe-card').first()).toBeVisible();
  const firstRecipe = page.locator('.recipe-card').first();
  const toggle = firstRecipe.getByRole('checkbox', { name: /^Включить рецепт / });
  const wasChecked = await toggle.isChecked();
  await toggle.setChecked(!wasChecked);
  await expect(toggle).toBeChecked({ checked: !wasChecked });
  await toggle.setChecked(wasChecked);
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('button', { name: 'Заданный выпуск Выполнить производственный заказ' }).click();
  // Новый заказ предлагает Парето; этот сценарий проверяет прежний подбор.
  await expect(page.getByRole('checkbox', { name: 'Подобрать компромиссы для заданного выпуска' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Подобрать компромиссы для заданного выпуска' }).uncheck();
  await page.getByRole('textbox', { name: 'Количество продукта 1', exact: true }).fill('1');
  await page.getByRole('textbox', { name: 'Количество продукта 2', exact: true }).fill('1');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.results-heading').getByText('Допустимое приближение', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('textbox', { name: 'Количество продукта 1', exact: true }).fill('1000000');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.getByRole('heading', { name: 'Заказ невыполним' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Недостающее снабжение' })).toContainText('Железная руда');
  await expect(page.locator('.feasible-alternative')).toHaveCount(0);
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Количество продукта 1', exact: true })).toHaveValue('1000000');
});

test('выключенный добытчик подписан, не даёт руды и не предлагается новому узлу', async ({ page }) => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target'; plan.targets = [{ itemId: 'iron-ingot', rate: 30, weight: 1, scale: 1 }];
  plan.sources = [{ ...plan.sources[0], minerId: 'miner-mk1' }];
  plan.settings.disabledExtractorIds = ['miner-mk1', 'resource-well-pressurizer'];
  const minerName = (id: string) => catalog.miners.find(m => m.id === id)!.name;
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await expect(page.getByRole('complementary', { name: 'Активные ограничения' })).toContainText(`Выключенные добытчики: ${minerName('miner-mk1')} · Нагнетатель давления скважины`);
  const source = page.locator('.source-card').first();
  await expect(source.getByLabel('Добытчик 1').locator('option:checked')).toHaveText(`${minerName('miner-mk1')} — выключен в технологиях`);
  await expect(source.locator('.source-preview')).toContainText('Добытчик выключен в технологиях.');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const gap = page.getByRole('region', { name: 'Недостающее снабжение' });
  await expect(gap).toContainText('Железная руда', { timeout: 30_000 });
  await gap.getByRole('button', { name: 'Добавить источник…' }).click();
  const offered = gap.getByRole('combobox', { name: /Источник/ });
  await expect(offered).toHaveValue('miner-mk2');
  await expect(offered.locator('option[value="miner-mk1"]')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  const kind = source.getByLabel('Тип источника 1');
  await kind.selectOption('flow'); await kind.selectOption('node');
  await expect(source.getByLabel('Добытчик 1')).toHaveValue('miner-mk2');
  await expect(source.locator('.source-preview')).toContainText('120');
});

test('флажок добытчика переживает перезагрузку и обнуляет поток источника на нём', async ({ page }) => {
  const plan = createDefaultPlan(catalog);
  plan.sources = [{ ...plan.sources[0], minerId: 'miner-mk1' }];
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  const open = (name: string) => page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name, exact: true }).click();
  const available = page.getByRole('checkbox', { name: `Доступно: ${catalog.miners.find(m => m.id === 'miner-mk1')!.name}`, exact: true });
  await open('Технологии');
  await expect(available).toBeChecked();
  await available.focus();
  await page.keyboard.press('Space');
  await expect(available).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.disabledExtractorIds)).toEqual(['miner-mk1']);
  await page.reload();
  await open('Цели и ограничения');
  const preview = page.locator('.source-card').first().locator('.source-preview');
  await expect(preview).toContainText('Добытчик выключен в технологиях.');
  await expect(preview.locator('strong')).toHaveText(/^0 /);
  await open('Технологии');
  await expect(available).not.toBeChecked();
  await available.check();
  await open('Цели и ограничения');
  await expect(preview).not.toContainText('Добытчик выключен');
  await expect(preview.locator('strong')).not.toHaveText(/^0 /);
});

for (const production of [{}, { smelter: 5 }] as Record<string, number>[]) test(`сохранённый лимит добытчика виден и снимается с клавиатуры, остальные лимиты остаются (зданий производства с лимитом: ${Object.keys(production).length})`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const plan = createDefaultPlan(catalog);
  plan.settings.buildingLimits = { 'miner-mk1': 0, 'resource-well-pressurizer': 2, ...production };
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Технологии', exact: true }).click();
  const savedLimits = () => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.buildingLimits ?? null);
  const removeLimit = async (name: string) => {
    const tile = page.locator('.building-tile').filter({ has: page.getByText(name, { exact: true }) });
    await expect(tile).toContainText('Лимит:');
    await tile.getByRole('button', { name: `Снять ограничение: ${name}`, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(tile).not.toContainText('Лимит:');
    await expect(tile.getByRole('checkbox', { name: `Доступно: ${name}`, exact: true })).toBeFocused();
    await expect(tile.getByRole('checkbox')).toBeChecked();
  };
  await expect(page.getByRole('button', { name: /^Снять ограничение: / })).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await removeLimit(catalog.miners.find(m => m.id === 'miner-mk1')!.name);
  await expect.poll(savedLimits).toEqual({ 'resource-well-pressurizer': 2, ...production });
  await removeLimit('Нагнетатель давления скважины');
  await expect.poll(savedLimits).toEqual(Object.keys(production).length ? production : null);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('профиль хранит и восстанавливает план пользователя', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Профили', exact: true }).click();
  await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
  await page.getByLabel('Логин', { exact: true }).fill(`ui-${Date.now()}`);
  await page.getByLabel('Пароль', { exact: true }).fill('Factory-test-12345');
  await page.getByRole('button', { name: 'Зарегистрироваться', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Название сохраняемого плана' }).fill('Проверка сохранения');
  await page.getByRole('button', { name: 'Сохранить текущий' }).click();
  await expect(page.getByRole('heading', { name: 'Проверка сохранения' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Изменённый черновик');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Проверка сохранения');
  await page.getByRole('textbox', { name: 'Название сохраняемого плана' }).fill('Имя новой копии');
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect(page.getByText('Профиль обновлён текущими настройками.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Проверка сохранения' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Имя новой копии' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Удалить профиль Проверка сохранения' }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Проверка сохранения' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
});

test('мобильная ширина и клавиатура', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Продукт 1', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Поиск: Продукт 1', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('textbox', { name: 'Поиск: Продукт 1', exact: true })).toHaveCount(0);
});

test('черновик, экспорт и безопасный импорт JSON', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Импорт и экспорт');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1') ?? '{}').name)).toBe('Импорт и экспорт');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Импорт и экспорт');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Экспортировать JSON' }).click();
  const filePath = await (await downloading).path();
  const exported = JSON.parse(await readFile(filePath!, 'utf8'));
  expect(exported.name).toBe('Импорт и экспорт');
  await page.getByLabel('Файл плана JSON').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"bad":true}') });
  await expect(page.locator('.toast[role="status"]')).toContainText('Некорректный план');
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Импорт и экспорт');
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Другой план');
  await page.getByLabel('Файл плана JSON').setInputFiles({ name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Импорт и экспорт');
});

test('результат показывает KPI простоты и линии на входах', async ({ page }) => {
  const seeded = createDefaultPlan(catalog);
  seeded.mode = 'target';
  seeded.targets = [{ itemId: 'iron-plate', rate: 40, weight: 1, scale: 1 }];
  seeded.sources = [{ id: 'iron', itemId: 'iron-ore', kind: 'flow', limit: 600, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }];
  seeded.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate'];
  seeded.settings.beltId = 'belt1';
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), seeded);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.result-summary dl > div').filter({ hasText: 'Разных рецептов' })).toContainText('2');
  await expect(page.locator('.result-summary dl > div').filter({ hasText: 'Промежуточных предметов' })).toContainText('1');
  // 60 руды/мин при ленте Mk1 (60/мин) — ровно одна лента.
  await expect(page.locator('.utilization').filter({ hasText: 'Железная руда' })).toContainText('1 лента');
});

test('отгрузка побочного продукта показана панелью с числом труб', async ({ page }) => {
  // Пластик: 30 нефти → 20 пластика + 10 м³ остатка/мин (oil-refinery, 6 с); Sink выключен,
  // остаток обязан уйти в отгрузку. 10 м³/мин при трубе ур. 1 (300) — одна труба.
  const seeded = createDefaultPlan(catalog);
  seeded.mode = 'target';
  seeded.targets = [{ itemId: 'plastic', rate: 20, weight: 1, scale: 1 }];
  seeded.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 300, count: 1, purity: 1, minerId: 'oil-pump', clock: 100 }];
  seeded.settings.enabledRecipeIds = ['plastic'];
  seeded.settings.allowSink = false;
  seeded.settings.pipeId = 'pipe1';
  seeded.exports = [{ itemId: 'heavy-oil-residue', limit: 100, name: 'Соседняя фабрика' }];
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), seeded);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  const exportsPanel = await openSection(page, 'Отгрузки');
  await expect(exportsPanel).toContainText('1 труба');
  await expect(exportsPanel).toContainText('Соседняя фабрика');
  const link = exportsPanel.getByRole('button', { name: catalog.items.find(i => i.id === 'heavy-oil-residue')!.name, exact: true });
  await link.click();
  await expect(page).toHaveURL(/item=heavy-oil-residue$/);
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(page.getByText(/^Отгрузка:/)).toHaveCount(0);
});

const plates = () => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'iron-plate', rate: 20, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 240, count: 1, purity: 1, minerId: 'miner-mk2', clock: 100 }];
  return plan;
};

test('правка источника оставляет прежний план на месте: отметки, разделы и схема переживают правку и возврат', async ({ page }) => {
  await watchLiveInserts(page);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plates());
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  const board = page.getByRole('region', { name: 'Табло результата', exact: true });
  const notice = page.locator('.stale-notice');
  const mark = board.getByRole('button', { name: /^Отметить/ });
  const built = board.locator('.board-built-count');
  const setLimit = async (value: string) => {
    await nav.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
    await page.getByRole('textbox', { name: 'Лимит ресурса 1', exact: true }).fill(value);
    await nav.getByRole('button', { name: 'Результаты', exact: true }).click();
  };
  await expect(board).toBeVisible({ timeout: 30000 });
  await expect(notice).toHaveCount(0);
  await mark.click();
  await mark.click();
  const before = await built.innerText();
  expect(before).not.toMatch(/^0/);
  const energy = await openSection(page, 'Энергия');
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const canvas = page.locator('.schematic-canvas');
  await expect(canvas).toBeVisible();
  await canvas.evaluate(el => { (el as HTMLElement & { kept?: boolean }).kept = true; });
  const kept = () => canvas.evaluate(el => (el as HTMLElement & { kept?: boolean }).kept === true);

  await setLimit('300');
  await expect(notice).toContainText('План рассчитан для прежних настроек. Изменено: источник «Железная руда» 240 → 300. Числа ниже — до правки.');
  await expect(page.locator('.results-heading')).toContainText('Требуется пересчёт');
  await expect(board.locator('.board-raw')).toContainText('/ 240');
  await expect(built).toHaveText(before.replace(/\n/g, ''));
  await expect(energy).toHaveAttribute('open', '');
  expect(await kept()).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: 'Требуется пересчёт' })).toHaveCount(1);
  expect(await liveInserts(page)).toEqual([]);
  await mark.click();
  await expect(built).not.toHaveText(before.replace(/\n/g, ''));
  const after = (await built.innerText()).replace(/\n/g, '');

  await setLimit('240');
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.results-heading')).not.toContainText('Требуется пересчёт');
  await expect(built).toHaveText(after);
  await expect(energy).toHaveAttribute('open', '');
  expect(await kept()).toBe(true);

  await setLimit('300');
  await notice.getByRole('button', { name: 'Пересчитать', exact: true }).click();
  await expect(page.locator('h2.variant-title')).toBeFocused();
  await chooseMaximum(page);
  await expect(notice).toHaveCount(0);
  await expect(board.locator('.board-raw')).toContainText('/ 300', { timeout: 30000 });
});

test('плашка устаревшего плана: кнопка справа на широком экране и под текстом на 390 px, без прокрутки вбок', async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plates());
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30000 });
  await page.getByRole('textbox', { name: 'Название плана' }).fill('Другой');
  const notice = page.locator('.stale-notice');
  await expect(notice).toContainText('Изменено: название плана.');
  const boxes = async () => ({ text: (await notice.locator('p').boundingBox())!, button: (await notice.getByRole('button').boundingBox())! });
  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = await boxes();
  expect(wide.button.x).toBeGreaterThanOrEqual(wide.text.x + wide.text.width);
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await boxes();
  expect(narrow.button.y).toBeGreaterThanOrEqual(narrow.text.y + narrow.text.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
