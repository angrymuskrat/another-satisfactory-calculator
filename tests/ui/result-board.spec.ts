import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';
import { largeOrder } from '../largeOrderFixture';
import { liveInserts, watchLiveInserts } from './liveInserts';
import { openSection } from './sections';

const order = () => { const plan = createDefaultPlan(catalog); plan.settings.objective = 'smooth-power'; plan.mode = 'target'; plan.targets[0].rate = 7.5; return plan; };
async function solve(page: Page, plan: Plan) {
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.getByRole('region', { name: 'Табло результата', exact: true })).toBeVisible({ timeout: 60000 });
}
const board = (page: Page) => page.getByRole('region', { name: 'Табло результата', exact: true });
const markReady = (page: Page) => board(page).getByRole('button', { name: 'Отметить построенными', exact: true });
async function openLargeOrder(page: Page) {
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), largeOrder(catalog));
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await page.getByRole('region', { name: 'Рабочие планы', exact: true }).getByRole('button', { name: 'Открыть рабочий план' }).first().click({ timeout: 20000 });
  await expect(board(page)).toBeVisible({ timeout: 60000 });
}

test('1920×1080: цель, «Дальше строим», «Построено», энергия и сырьё помещаются на первом экране', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await solve(page, order());
  await page.evaluate(() => scrollTo(0, 0));
  for (const panel of ['.board-goal', '.board-next', '.board-built', '.board-energy', '.board-raw']) {
    const box = (await page.locator(panel).boundingBox())!;
    expect(box.y, panel).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, panel).toBeLessThanOrEqual(1080);
  }
  await expect(page.locator('.board-goal')).toContainText('7,5');
  await expect(page.locator('.board-goal')).toContainText('заказ 7,5 · выполнен');
  await expect(page.locator('.board-next')).toContainText('Буровая установка');
  await expect(page.locator('.board-built')).toContainText('0/ 14');
  await expect(page.locator('.board-energy')).toContainText('65,64');
  await expect(page.locator('.board-raw')).toContainText('90 / 120 шт/мин');
  const filled = await page.locator('.board-raw .board-meter').evaluate(el => el.firstElementChild!.getBoundingClientRect().width / el.clientWidth);
  expect(filled).toBeCloseTo(0.75, 2);
});

test('блоки прежнего обзора доступны в разделах под табло, «Построить» открыт первым', async ({ page }) => {
  await solve(page, order());
  const sections = page.locator('.result-sections > details');
  await expect(sections.locator('> summary h3')).toHaveText(['Построить', 'Сводка фабрики', 'Готовая продукция', 'Загрузка источников', 'Энергия', 'Что дадут альтернативы']);
  await expect(sections.first()).toHaveAttribute('open', '');
  for (const heading of ['Инструкция для строительства', 'Этапы производства', 'Добытчики', 'Материалы зданий']) await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  const energy = sections.filter({ has: page.getByRole('heading', { name: 'Энергия', exact: true }) });
  await expect(energy.getByText('Консервативный пик физических машин')).toBeHidden();
  await energy.locator('> summary').click();
  await expect(energy.getByText('Консервативный пик физических машин')).toBeVisible();
  const summary = sections.filter({ has: page.getByRole('heading', { name: 'Сводка фабрики', exact: true }) });
  await summary.locator('> summary').click();
  await expect(summary.getByText('Разных рецептов')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Обзор', exact: true })).toHaveCount(0);
});

test('большая фабрика: «Построено» — сегментная полоса без ячейки на машину', async ({ page }) => {
  test.setTimeout(120000);
  await openLargeOrder(page);
  const total = Number((await page.locator('.board-built-count small').innerText()).replace(/\D/g, ''));
  expect(total).toBeGreaterThan(120);
  await expect(page.locator('.board-segments')).toBeVisible();
  await expect(page.locator('.board-cells i')).toHaveCount(0);
  await expect(page.locator('.board-goal')).toContainText('Ещё 9 — в разделе «Готовая продукция».');
});

test('цель на табло читается по режиму: максимум, заказ, партия', async ({ page }) => {
  await solve(page, createDefaultPlan(catalog));
  await expect(page.locator('.board-goal')).toContainText('максимум из доступного сырья');
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByLabel('Режим партии', { exact: true }).check();
  await page.getByLabel('Желаемое время партии, минут').fill('30');
  await page.getByLabel(/^Требуется:/).fill('100');
  await page.getByLabel(/^На складе:/).fill('40');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.board-goal')).toContainText('нужно 100 шт · в запасе 40 шт · 30 мин', { timeout: 60000 });
});

test('Парето: табло показывает выбранную точку', async ({ page }) => {
  test.setTimeout(90000);
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.settings.pareto = true;
  plan.targets = [{ itemId: 'wire', rate: 30, weight: 1, scale: 1 }];
  plan.settings.enabledRecipeIds = ['iron-ingot', 'copper-ingot', 'wire', 'alt-iron-wire'];
  plan.sources = ['iron-ore', 'copper-ore'].map(itemId => ({ id: itemId, itemId, kind: 'flow' as const, limit: 100, count: 1, purity: 1 as const, minerId: '', clock: 100 }));
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await page.getByRole('region', { name: 'Компромиссы по ресурсам и энергии' }).getByRole('button', { name: /^Использовать:/ }).first().click({ timeout: 65000 });
  await expect(page.locator('.board-goal')).toContainText('заказ 30 · выполнен');
  await expect(page.locator('.board-next')).toContainText('Внешняя поставка');
  const supplied = board(page).getByRole('button', { name: 'Отметить готовой', exact: true });
  for (let i = 0; i < 4 && await supplied.count(); i++) await supplied.click();
  await expect(page.locator('.board-next')).toContainText('Готово к постройке');
  await expect(page.locator('.board-built-count')).toContainText('0/');
});

test('390×844: порядок «Цель → Дальше строим → Энергия → Сырьё», отметка с клавиатуры', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await solve(page, order());
  const tops = [];
  for (const panel of ['.board-goal', '.board-next', '.board-energy', '.board-raw']) tops.push((await page.locator(panel).boundingBox())!.y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await markReady(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.board-built-count')).toContainText('1/ 14');
  await page.keyboard.press('Tab');
  await expect(board(page).getByRole('button', { name: 'Показать на схеме', exact: true })).toBeFocused();
});

test('отметка с табло видна в инструкции и схеме, отметка в инструкции меняет «Дальше строим»', async ({ page }) => {
  await solve(page, order());
  const next = page.locator('.board-next');
  await expect(next).toContainText('Буровая установка');
  await markReady(page).click();
  await expect(page.locator('.board-built-count')).toContainText('1/ 14');
  await expect(next).toContainText('Плавильня');
  await expect(next).toContainText('3из 3');
  const miner = page.getByRole('checkbox', { name: 'Построено: Железная руда', exact: true });
  await expect(miner).toBeChecked();
  await page.getByRole('tablist', { name: 'Вид строительства' }).getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(page.locator('.schematic-node[data-progress="built"]')).toHaveCount(1, { timeout: 30000 });
  await expect(page.locator('.schematic-node.next')).toContainText('Плавильня');
  await page.getByRole('tablist', { name: 'Вид строительства' }).getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await miner.uncheck();
  await expect(next).toContainText('Буровая установка');
  await expect(page.locator('.board-built-count')).toContainText('0/ 14');
});

test('390: табло на первом экране, панель плана уходит при прокрутке; «Построено» объявляет счётчик', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await solve(page, order());
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.getByRole('complementary', { name: 'Активные ограничения' }).locator('details')).not.toHaveAttribute('open', '');
  const goal = (await page.locator('.board-goal').boundingBox())!;
  expect(goal.y + 120).toBeLessThanOrEqual(844);
  await expect(board(page).locator('.primary-button')).toHaveCount(0);
  await expect(markReady(page)).toHaveClass(/secondary-button/);

  await page.evaluate(() => scrollTo(0, 900));
  const toolbar = (await page.locator('.plan-toolbar').boundingBox())!;
  expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(0);

  const miner = page.getByRole('checkbox', { name: 'Построено: Железная руда', exact: true });
  await expect(miner).toHaveAccessibleDescription(/^0 из \d+$/);
  await miner.check();
  await expect(miner).toHaveAccessibleDescription(/^(\d+) из \1$/);
});

test('все машины отмечены → «Фабрика собрана»', async ({ page }) => {
  await solve(page, order());
  for (let i = 0; i < 20 && await markReady(page).count(); i++) await markReady(page).click();
  await expect(page.locator('.board-next')).toContainText('Фабрика собрана');
  await expect(page.locator('.board-built-count')).toContainText('14/ 14');
  await expect(page.locator('.board-cells i.is-built')).toHaveCount(14);
});

test('«Показать на схеме» открывает схему и выбирает узел с меткой «Дальше»', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await solve(page, order());
  await board(page).getByRole('button', { name: 'Показать на схеме', exact: true }).click();
  await expect(page.getByRole('tablist', { name: 'Вид строительства' }).getByRole('tab', { name: 'Схема', exact: true })).toHaveAttribute('aria-selected', 'true');
  const node = page.locator('.schematic-node.next');
  await expect(node).toHaveClass(/selected/, { timeout: 30000 });
  await expect(node.locator('.schematic-next-tag')).toHaveText('Дальше');
  await expect(node).toBeInViewport();
  await expect(page.getByRole('region', { name: 'Подробности узла' })).toContainText('Буровая установка');
});

test('«Построено»: группа ведёт к узлу на схеме, панель проходится одним Tab, стрелки меняют группу', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await solve(page, order());
  const panel = board(page).getByRole('group', { name: 'Построено', exact: true });
  const groups = panel.getByRole('button');
  expect(await groups.count()).toBeGreaterThan(1);
  await expect(panel.locator('button[tabindex="0"]')).toHaveCount(1);
  await groups.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(groups.nth(1)).toBeFocused();
  await expect(panel.locator('button[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(groups.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(groups.first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(groups.first()).not.toBeFocused();
  await expect(panel.locator('button:focus')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(groups.first()).toBeFocused();
  const target = groups.last();
  const buildingName = (await target.getAttribute('aria-label'))!.split(':')[0];
  expect(await page.locator('.board-next-name').innerText()).not.toContain(buildingName);
  await target.click();
  await expect(page.getByRole('tablist', { name: 'Вид строительства' }).getByRole('tab', { name: 'Схема', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.schematic-node.selected')).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('region', { name: 'Подробности узла' })).toContainText(buildingName);
});

test('большая фабрика: сегменты «Построено» остаются кнопками не ниже 24 px', async ({ page }) => {
  test.setTimeout(120000);
  await openLargeOrder(page);
  const segments = page.locator('.board-segments button');
  expect(await segments.count()).toBeGreaterThan(1);
  for (const box of await segments.evaluateAll(list => list.map(el => el.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(24);
  await expect(page.locator('.board-segments button[tabindex="0"]')).toHaveCount(1);
});

test('390 px, большая фабрика: сегменты «Построено» переносятся, не уже 8 px и не ниже 24 px, без прокрутки вбок', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openLargeOrder(page);
  const container = page.locator('.board-segments');
  await expect(container).toBeVisible();
  expect(await container.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const sizes = await container.locator('button').evaluateAll(list => list.map(el => { const r = el.getBoundingClientRect(); return [r.width, r.height]; }));
  expect(sizes.length).toBeGreaterThan(1);
  for (const [width, height] of sizes) { expect(width).toBeGreaterThanOrEqual(8); expect(height).toBeGreaterThanOrEqual(24); }
});

test('масштаб не меняет состав карточки на большой схеме, ручная позиция сохраняется', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openLargeOrder(page);
  await page.getByRole('tablist', { name: 'Вид строительства' }).getByRole('tab', { name: 'Схема', exact: true }).click();
  const first = page.locator('.schematic-node[data-kind="building"]').first();
  await expect(first).toBeVisible({ timeout: 60000 });
  const zoom = page.getByRole('button', { name: 'Масштаб 100 процентов', exact: true });
  await zoom.click();
  const composition = () => page.locator('.schematic-canvas').evaluate(n => ({
    cards: [...n.querySelectorAll<HTMLElement>('.schematic-node')].map(card => [card.style.width, card.style.height, card.querySelectorAll('svg, img').length, card.innerText]),
    labels: [...n.querySelectorAll('.schematic-edges text')].map(label => label.textContent),
  }));
  const handle = first.getByRole('button', { name: /^Переместить:/ });
  const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([key]) => key.startsWith('satisfactory:schematic-layout:v2:'))));
  const untouched = await saved();
  await handle.focus(); await page.keyboard.press('ArrowRight');
  await expect.poll(saved).not.toBe(untouched);
  const before = await saved();
  const full = await composition();
  expect(full.labels.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Уместить', exact: true }).click();
  await expect.poll(async () => Number.parseInt(await zoom.innerText())).toBeLessThan(60);
  expect(await composition()).toEqual(full);
  await zoom.click();
  await expect(zoom).toHaveText('100%');
  expect(await composition()).toEqual(full);
  expect(await saved()).toBe(before);
});

test('«Дальше строим»: частота, число машин и поток копируются в буфер', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await solve(page, order());
  const next = page.locator('.board-next');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const copyButton = (name: RegExp) => next.getByRole('button', { name });
  for (const name of [/^Скопировать: .+: частота$/, /^Скопировать: .+: число машин$/, /^Скопировать: .+: Выход, .+$/]) {
    const button = copyButton(name).first();
    await expect(button, String(name)).toBeVisible();
    const shown = (await button.innerText()).match(/^[\d\s\u00a0.,]+/)![0].replace(/[\s\u00a0]/g, '').replace(',', '.');
    await button.click();
    await expect(next.getByRole('status')).toHaveText('Число скопировано');
    expect(Number(await clipboard()), String(name)).toBeCloseTo(Number(shown), 5);
  }
});

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`${width}×${height}: уведомление о копировании не двигает табло и гаснет`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height });
    const plan = order(); plan.targets[0].rate = 7.3;
    await solve(page, plan);
    for (let i = 0; i < 2; i++) await markReady(page).click();
    const next = page.locator('.board-next');
    await expect(next.getByRole('button', { name: /: Вход, / }).first()).toBeVisible();
    const rects = () => next.evaluate(el => ({
      panel: el.getBoundingClientRect().toJSON(),
      rows: [...el.querySelectorAll('.board-specs > div, .board-flows li')].map(row => ({
        row: row.getBoundingClientRect().toJSON(),
        text: [...row.querySelectorAll(':scope > span:first-child')].map(n => n.getBoundingClientRect().toJSON()),
        number: row.querySelector('.copy-value')?.getBoundingClientRect().toJSON(),
      })),
      scrollsX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
    await expect(next.getByRole('button', { name: /: частота$/ })).toHaveText(/\d%$/);
    const before = await rects();
    for (const name of [/: частота$/, /: число машин$/, /: Вход, /, /: Выход, /]) {
      await next.getByRole('button', { name }).first().click();
      const status = next.getByRole('status');
      await expect(status).toHaveText('Число скопировано');
      const after = await rects();
      expect(after.scrollsX).toBe(false);
      expect(after.panel.height).toBe(before.panel.height);
      after.rows.forEach((row, i) => {
        expect(row.row.y - after.panel.y).toBeCloseTo(before.rows[i].row.y - before.panel.y, 1);
        expect(row.row.height).toBe(before.rows[i].row.height);
        for (const label of row.text) if (row.number && label.width > 0) expect(label.right <= row.number.left + 0.5 || label.left >= row.number.right - 0.5, 'число не пересекается с названием').toBe(true);
      });
      const notice = (await status.boundingBox())!, panel = (await next.boundingBox())!;
      expect(notice.x + notice.width).toBeLessThanOrEqual(panel.x + panel.width);
    }
    await expect(next.getByRole('status')).toBeHidden({ timeout: 6000 });
  });
}

test('уведомление о копировании: область status смонтирована заранее, каждое копирование меняет её содержимое', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await watchLiveInserts(page);
  await solve(page, order());
  const next = page.locator('.board-next');
  const status = next.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status).toBeEmpty();
  await expect(status).not.toBeVisible();
  await status.evaluate(el => {
    const changes: number[] = [];
    (window as unknown as { statusChanges: number[] }).statusChanges = changes;
    new MutationObserver(records => { for (const r of records) changes.push(r.addedNodes.length); }).observe(el, { childList: true });
  });
  const button = next.getByRole('button', { name: /: частота$/ });
  await button.click();
  await expect(status).toHaveText('Число скопировано');
  await button.click();
  await expect(status).toHaveText('Число скопировано');
  const added = await page.evaluate(() => (window as unknown as { statusChanges: number[] }).statusChanges.filter(n => n > 0).length);
  expect(added).toBe(2);
  expect(await liveInserts(page)).toEqual([]);
});

test('отказ буфера на табло: плашка с полем числа, строки не двигаются, ошибка не гаснет по таймеру', async ({ page }) => {
  await solve(page, order());
  const next = page.locator('.board-next');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } } }));
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
  const rows = () => next.evaluate(el => ({ height: el.getBoundingClientRect().height, rows: [...el.querySelectorAll('.board-specs > div, .board-flows li')].map(r => r.getBoundingClientRect().height) }));
  const before = await rows();
  await next.getByRole('button', { name: /: частота$/ }).click();
  const alert = next.getByRole('alert');
  await expect(alert).toContainText('Не удалось скопировать');
  const field = alert.getByRole('textbox');
  await expect(field).toHaveValue('100');
  await expect(field).toHaveAttribute('aria-label', /^Число для ручного копирования: .+: частота$/);
  expect(await rows()).toEqual(before);
  await page.waitForTimeout(4500);
  await expect(alert).toBeVisible();
});

test('плашка отказа буфера: число выделено, Escape возвращает фокус на число, уход фокуса закрывает, переключение окна — нет', async ({ page }) => {
  await solve(page, order());
  const next = page.locator('.board-next');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } } }));
  const clock = next.getByRole('button', { name: /: частота$/ }), count = next.getByRole('button', { name: /: число машин$/ });
  const alert = next.getByRole('alert'), field = alert.getByRole('textbox');
  const selection = () => field.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!));
  await clock.focus();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  expect(await selection()).toBe('100');
  await page.keyboard.press('Escape');
  await expect(alert).toHaveCount(0);
  await expect(clock).toBeFocused();

  await clock.click();
  await expect(field).toBeFocused();
  await field.evaluate(input => { input.dispatchEvent(new FocusEvent('blur')); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  await expect(alert).toBeVisible();
  await count.click();
  await expect(field).toHaveAttribute('aria-label', /: число машин$/);
  await expect(field).toBeFocused();
  expect(await selection()).toBe('1');
  await page.keyboard.press('Tab');
  await expect(alert).toHaveCount(0);
  await expect(clock).not.toBeFocused();
  await clock.click();
  await expect(field).toBeFocused();
  await next.getByRole('heading', { name: 'Дальше строим', exact: true }).click();
  await expect(alert).toHaveCount(0);
});

const types = (page: Page) => page.locator('.board-types');
const typeRow = (page: Page, name: string) => types(page).locator('.board-type').filter({ hasText: name });

test('«Завод по типам»: строка раскрывается с клавиатуры и остаётся открытой после отметки, итоги равны «Построено»', async ({ page }) => {
  await solve(page, order());
  const smelter = typeRow(page, 'Плавильня');
  const recipes = smelter.locator('> ul > li');
  await expect(smelter.locator('> summary')).toContainText('0 / 3');
  await expect(recipes).toBeHidden();
  await smelter.locator('> summary').focus();
  await page.keyboard.press('Enter');
  await expect(recipes).toHaveText([/^Железный слиток × 3 \([\d,]+%\)$/]);
  await markReady(page).click();
  await expect(page.locator('.board-next')).toContainText('Плавильня');
  const clock = await page.locator('.board-next').getByRole('button', { name: /: частота$/ }).innerText();
  await expect(recipes).toContainText(`(${clock})`);
  await markReady(page).click();
  await expect(smelter.locator('> summary')).toContainText('3 / 3');
  await expect(recipes).toBeVisible();
  const sums = (await types(page).locator('.board-type > summary .board-number').allTextContents()).map(v => v.split(' / ').map(Number));
  const total = (index: number) => sums.reduce((sum, pair) => sum + pair[index], 0);
  await expect(page.locator('.board-built-count')).toContainText(`${total(0)}/ ${total(1)}`);
  expect([total(0), total(1)]).toEqual([4, 14]);
});

test('«Завод по типам» на устаревшем плане остаётся и принимает отметки', async ({ page }) => {
  await solve(page, order());
  await typeRow(page, 'Буровая установка').locator('> summary').click();
  await page.getByRole('textbox', { name: 'Название плана' }).fill('Другой');
  await expect(page.locator('.stale-notice')).toBeVisible();
  const miner = typeRow(page, 'Буровая установка');
  await expect(miner.locator('> ul')).toBeVisible();
  await markReady(page).click();
  await expect(miner.locator('> summary')).toContainText('1 / 1');
});

/** Text of one panel drawn over other text of it, or past its right edge. */
const textCollisions = (page: Page) => board(page).evaluate(el => [...el.querySelectorAll('.board-panel')].flatMap(panel => {
  const edge = panel.getBoundingClientRect().right, texts: { text: string; r: DOMRect }[] = [];
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement!.checkVisibility()) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width > 1 && node.textContent!.trim()) texts.push({ text: node.textContent!.trim(), r });
  }
  // Boxes of neighbouring lines touch, so only an overlap of half a line counts.
  const collide = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) / 2;
  return [...texts.flatMap((a, i) => texts.slice(i + 1).filter(b => collide(a.r, b.r)).map(b => `${a.text} × ${b.text}`)),
    ...texts.filter(t => t.r.right > edge).map(t => `${t.text} →`)];
}));

test('название и число не пересекаются в «Дальше строим» и других панелях на любой ширине', async ({ page }) => {
  await solve(page, order());
  for (let i = 0; i < 2; i++) await markReady(page).click();
  await expect(page.locator('.board-next').getByRole('button', { name: /: Вход, / }).first()).toBeVisible();
  for (const width of [390, 768, 1024, 1280, 1440, 1600, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await textCollisions(page), `${width} px`).toEqual([]);
  }
});

test('дробная частота не накрывает соседние числа «Дальше строим», копируемые числа стоят под подписями', async ({ page }) => {
  const plan = order(); plan.targets[0].rate = 7.3;
  await solve(page, plan);
  await markReady(page).click();
  await expect(page.locator('.board-next').getByRole('button', { name: /: частота$/ })).toHaveText(/^\d+,\d{1,3}%$/);
  for (const width of [390, 800, 1024, 1200, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await textCollisions(page), `${width} px`).toEqual([]);
  }
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const cells = await page.locator('.board-specs > div').evaluateAll(all => all.map(cell => {
      const number = cell.querySelector('.copy-value');
      return number && { shift: number.getBoundingClientRect().left - cell.querySelector('dt')!.getBoundingClientRect().left, height: number.getBoundingClientRect().height };
    }));
    for (const cell of cells) if (cell) { expect(cell.shift, `${width} px`).toBeCloseTo(0, 1); expect(cell.height).toBeGreaterThanOrEqual(24); }
  }
});

for (const width of [390, 1024, 1440, 1600, 1920]) {
  test(`${width} px: раскрытый «Завод по типам» и стоимость не дают прокрутки вбок и наложений`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openLargeOrder(page);
    await expect(types(page)).toBeVisible();
    await expect(types(page).locator('.board-type')).toHaveCount(7);
    for (const summary of await types(page).locator('summary').all()) { await summary.focus(); await page.keyboard.press('Enter'); }
    const closed = await types(page).locator('details:not([open])').count();
    expect(closed).toBe(0);
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const { overlaps, overflowing } = await board(page).evaluate(el => {
      const panels = [...el.querySelectorAll('.board-panel')].map(p => ({ name: p.className, r: p.getBoundingClientRect() }));
      return {
        overlaps: panels.flatMap((a, i) => panels.slice(i + 1).filter(b => a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom).map(b => `${a.name} × ${b.name}`)),
        overflowing: [...el.querySelectorAll('.board-types *')].filter(n => n.getBoundingClientRect().right > n.closest('.board-panel')!.getBoundingClientRect().right).map(n => n.className),
      };
    });
    expect(overlaps).toEqual([]);
    expect(overflowing).toEqual([]);
    expect(await textCollisions(page)).toEqual([]);
    if (width === 390) expect((await types(page).boundingBox())!.y).toBeGreaterThan((await page.locator('.board-next').boundingBox())!.y);
  });
}

const viewSwitch = (page: Page) => page.getByRole('group', { name: 'Вид результата', exact: true });
const viewButton = (page: Page, name: 'Проверка' | 'Стройка') => viewSwitch(page).getByRole('button', { name, exact: true });
const buildHeading = (page: Page) => page.locator('.result-sections > details > summary h3', { hasText: /^Построить$/ });
const statusLine = (page: Page) => page.locator('.plan-status');
const mediumOrder = () => { const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets = [{ itemId: 'reinforced-iron-plate', rate: 60, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'iron-ore', itemId: 'iron-ore', kind: 'flow', limit: 5000, count: 1, purity: 1, minerId: '', clock: 100 }];
  return plan;
};
async function recalculate(page: Page) {
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(board(page)).toBeVisible({ timeout: 60000 });
}
async function expectBuildOnFirstScreen(page: Page) {
  await expect(page.locator('.solve-progress')).toHaveCount(0, { timeout: 60000 });
  await viewButton(page, 'Стройка').click();
  await expect(viewButton(page, 'Стройка')).toHaveAttribute('aria-pressed', 'true');
  await expect(statusLine(page)).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  const box = (await buildHeading(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(1080);
}

test.describe('виды «Проверка» и «Стройка»', () => {
  test('«Стройка»: заголовок «Построить» на первом экране 1920×1080 для плана на ~10 машин', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await solve(page, order());
    await expectBuildOnFirstScreen(page);
  });

  test('«Стройка»: заголовок «Построить» на первом экране 1920×1080 для плана на ~80 машин', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await solve(page, mediumOrder());
    const total = Number((await page.locator('.board-built-count small').innerText()).replace(/\D/g, ''));
    expect(total).toBeGreaterThan(60);
    expect(total).toBeLessThan(100);
    await expectBuildOnFirstScreen(page);
  });

  test('«Стройка»: заголовок «Построить» на первом экране 1920×1080 для заказа из 14 продуктов', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openLargeOrder(page);
    await expectBuildOnFirstScreen(page);
  });

  test('без отметок открывается «Проверка», после отметки и перезагрузки — «Стройка», вид сам не меняется', async ({ page }) => {
    await solve(page, order());
    await expect(viewButton(page, 'Проверка')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusLine(page)).toHaveCount(0);
    await markReady(page).click();
    await expect(page.locator('.board-built-count')).toContainText('1/ 14');
    await expect(viewButton(page, 'Проверка')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusLine(page)).toHaveCount(0);
    await page.reload();
    await recalculate(page);
    await expect(viewButton(page, 'Стройка')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusLine(page)).toBeVisible();
    await expect(page.locator('.board-built-count')).toContainText('1/ 14');
  });

  test('выбранная вручную «Проверка» переживает перезагрузку и новую отметку', async ({ page }) => {
    await solve(page, order());
    await markReady(page).click();
    await page.reload();
    await recalculate(page);
    await expect(viewButton(page, 'Стройка')).toHaveAttribute('aria-pressed', 'true');
    await viewButton(page, 'Проверка').click();
    await expect(statusLine(page)).toHaveCount(0);
    await markReady(page).click();
    await expect(viewButton(page, 'Проверка')).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await recalculate(page);
    await expect(viewButton(page, 'Проверка')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusLine(page)).toHaveCount(0);
  });

  test('390×844: строка с плашкой статуса и переключателем без прокрутки вбок, кнопки видны и не ниже 24 px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await solve(page, order());
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const name of ['Проверка', 'Стройка'] as const) {
      await expect(viewButton(page, name)).toBeVisible();
      expect((await viewButton(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(24);
    }
    await viewButton(page, 'Стройка').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.results-heading').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test('390×844: переключатель вида — своей строкой под плашкой статуса, кнопки рядом', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await solve(page, order());
    const [review, build] = await Promise.all((['Проверка', 'Стройка'] as const).map(async name => (await viewButton(page, name).boundingBox())!));
    expect(build.y).toBe(review.y);
    expect(build.x).toBeGreaterThan(review.x);
    const badge = (await page.locator('.results-heading .status-badge').boundingBox())!, group = (await viewSwitch(page).boundingBox())!;
    const overlap = badge.x < group.x + group.width && group.x < badge.x + badge.width && badge.y < group.y + group.height && group.y < badge.y + badge.height;
    expect(overlap).toBe(false);
  });

  test('«Стройка» для партии показывает время партии, а не сравнение с целями', async ({ page }) => {
    const plan = order();
    plan.batch = { minutes: 30, items: [{ itemId: plan.targets[0].itemId, required: 100, stock: 40 }] };
    await solve(page, plan);
    await viewButton(page, 'Стройка').click();
    const summary = statusLine(page).locator('> summary');
    await expect(summary).toContainText(/партия: [\d,]+ мин/);
    await expect(summary).not.toContainText('не хватает');
    await expect(summary).not.toContainText('выпуск по заказу');
  });

  test('«Проверка» показывает панели в прежнем порядке, «Стройка» — строку состояния, «Построено», «Дальше строим», «Завод по типам»', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await solve(page, order());
    const tops = async (panels: string[]) => Promise.all(panels.map(async panel => (await page.locator(panel).boundingBox())!.y));
    await expect(page.locator('.plan-status')).toHaveCount(0);
    await viewButton(page, 'Стройка').click();
    await expect(page.locator('.board-goal')).toBeHidden();
    const [status, built, next, types] = await tops(['.plan-status', '.board-built', '.board-next', '.board-types']);
    expect(status).toBeLessThan(built);
    expect(built).toBeLessThanOrEqual(next);
    expect(next).toBeLessThanOrEqual(types + 1);
    await viewButton(page, 'Проверка').click();
    await expect(page.locator('.board-goal')).toBeVisible();
    await expect(page.locator('.board-raw')).toBeVisible();
  });

  test('строка состояния раскрывается с клавиатуры и показывает «Цель», «Энергию» и «Сырьё»; выпуск и мощность названы в строке', async ({ page }) => {
    await solve(page, order());
    await viewButton(page, 'Стройка').click();
    const summary = statusLine(page).locator('> summary');
    await expect(summary).toContainText('выпуск по заказу');
    await expect(summary).toContainText('средняя');
    await expect(summary).toContainText('пик');
    await expect(summary).toContainText('сырьё в лимите');
    await expect(page.locator('.board-raw')).toBeHidden();
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.board-raw')).toBeVisible();
    await expect(page.locator('.board-raw')).toContainText('90 / 120 шт/мин');
    await expect(page.locator('.board-goal')).toBeVisible();
    await expect(page.locator('.board-energy')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.locator('.board-raw')).toBeHidden();
  });
});

const sectionNamed = (page: Page, title: string) => page.locator('.result-sections details.result-section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const sectionsKey = 'satisfactory:result-sections:v1';

test.describe('разделы результата помнят открытое состояние', () => {
  test('раскрытая «Энергия» остаётся раскрытой после перезагрузки и закрыта у другой фабрики', async ({ page }) => {
    await page.addInitScript(([key]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ entries: [{ scope: JSON.stringify(['guest', 'other-factory']), open: ['build', 'sources'] }] }));
    }, [sectionsKey]);
    await solve(page, order());
    const energy = sectionNamed(page, 'Энергия');
    await expect(energy).not.toHaveAttribute('open', '');
    await expect(sectionNamed(page, 'Загрузка источников')).not.toHaveAttribute('open', '');
    await energy.locator('> summary').click();
    await expect(energy).toHaveAttribute('open', '');
    await page.reload();
    await recalculate(page);
    await expect(sectionNamed(page, 'Энергия')).toHaveAttribute('open', '');
    await expect(sectionNamed(page, 'Построить')).toHaveAttribute('open', '');
    await expect(sectionNamed(page, 'Загрузка источников')).not.toHaveAttribute('open', '');
  });

  test('свёрнутый «Построить» остаётся свёрнутым после перезагрузки, а «Показать на схеме» открывает его', async ({ page }) => {
    await solve(page, order());
    const build = sectionNamed(page, 'Построить');
    await build.locator('> summary').click();
    await expect(build).not.toHaveAttribute('open', '');
    await page.reload();
    await recalculate(page);
    await expect(sectionNamed(page, 'Построить')).not.toHaveAttribute('open', '');
    await board(page).getByRole('button', { name: 'Показать на схеме', exact: true }).click();
    await expect(sectionNamed(page, 'Построить')).toHaveAttribute('open', '');
    await expect(page.getByRole('tablist', { name: 'Вид строительства' }).getByRole('tab', { name: 'Схема', exact: true })).toHaveAttribute('aria-selected', 'true');
  });

  test('заголовки «Цель», «Энергия» и «Сырьё» остаются заголовками и открывают свои разделы', async ({ page }) => {
    await solve(page, order());
    for (const [panel, section] of [['Цель', 'Готовая продукция'], ['Энергия', 'Энергия'], ['Сырьё', 'Загрузка источников']] as const) {
      const heading = board(page).getByRole('heading', { name: `${panel}: открыть раздел`, exact: true });
      await expect(heading).toBeVisible();
      await expect(sectionNamed(page, section)).not.toHaveAttribute('open', '');
      await heading.getByRole('button').click();
      await expect(sectionNamed(page, section)).toHaveAttribute('open', '');
    }
    await page.reload();
    await recalculate(page);
    for (const section of ['Готовая продукция', 'Энергия', 'Загрузка источников']) await expect(sectionNamed(page, section)).toHaveAttribute('open', '');
  });

  test('заголовок панели открывается с клавиатуры, в «Стройке» — внутри раскрытой строки состояния', async ({ page }) => {
    await solve(page, order());
    const raw = board(page).getByRole('heading', { name: 'Сырьё: открыть раздел', exact: true }).getByRole('button');
    await raw.focus();
    await page.keyboard.press('Enter');
    await expect(sectionNamed(page, 'Загрузка источников')).toHaveAttribute('open', '');
    await viewButton(page, 'Стройка').click();
    await statusLine(page).locator('> summary').click();
    await expect(sectionNamed(page, 'Энергия')).not.toHaveAttribute('open', '');
    await board(page).getByRole('heading', { name: 'Энергия: открыть раздел', exact: true }).getByRole('button').click();
    await expect(sectionNamed(page, 'Энергия')).toHaveAttribute('open', '');
  });

  test('«О модели» внутри «Диагностики», пояснения — в справке и доступны с клавиатуры', async ({ page }) => {
    await solve(page, order());
    await expect(page.getByText('О модели', { exact: true })).toHaveCount(1);
    const diagnostics = page.locator('details.diagnostics');
    await expect(diagnostics.getByText('Стационарная модель средних потоков')).toBeHidden();
    await diagnostics.locator('> summary').click();
    await expect(diagnostics.getByRole('heading', { name: 'О модели', exact: true })).toBeVisible();
    await expect(diagnostics.getByText('Стационарная модель средних потоков')).toBeVisible();
    const sources = await openSection(page, 'Загрузка источников');
    const help = sources.locator('details.field-help');
    await expect(help.getByText('Число линий — для суммарного потока')).toBeHidden();
    await help.locator('> summary').focus();
    await page.keyboard.press('Enter');
    await expect(help.getByText('Число линий — для суммарного потока')).toBeVisible();
  });
});

test('«Построено» на плане из ~80 машин: каждая кнопка группы не меньше 24×24 px', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await solve(page, mediumOrder());
  const buttons = page.locator('.board-cells button');
  expect(await buttons.count()).toBeGreaterThan(1);
  const sizes = await buttons.evaluateAll(list => list.map(b => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
  for (const [width, height] of sizes) { expect(width).toBeGreaterThanOrEqual(24); expect(height).toBeGreaterThanOrEqual(24); }
});
