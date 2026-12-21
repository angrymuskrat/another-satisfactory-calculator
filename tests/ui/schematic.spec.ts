import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Catalog, Plan } from '../../packages/domain/types';
import type { Locator } from '@playwright/test';

async function calculate(page: Page, mode: 'target' | 'maximize' = 'target', configured?: Plan) {
  const plan = configured ?? createDefaultPlan(catalog);
  if (!configured) { plan.mode = mode; plan.settings.objective = 'smooth-power'; plan.targets[0].rate = 7.5; }
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  const fixed = plan.expansion === 'keep' && plan.lines?.every(line => line.locked);
  await expect(page.locator(fixed ? '.status-badge.optimal' : '.status-badge.approximate').first()).toBeVisible({ timeout: 30000 });
  // The final answer removes the progress row above the result and shifts the page under the next click.
  await expect(page.locator('.solve-progress')).toHaveCount(0, { timeout: 30000 });
}

const chooseDetail = (graph: Locator, name: 'Подробно' | 'Кратко') => graph.getByRole('group', { name: 'Уровень карточек', exact: true }).getByRole('button', { name, exact: true }).click();
async function switchToEnglish(page: Page) {
  await page.locator('.language-trigger').click();
  await page.locator('.language-menu button[lang="en"]').click();
}
const zoomLabel = (graph: Locator) => graph.getByRole('button', { name: 'Масштаб 100 процентов', exact: true });
async function setZoom(graph: Locator, percent: number) {
  await zoomLabel(graph).click();
  const button = graph.getByRole('button', { name: percent > 100 ? 'Увеличить масштаб' : 'Уменьшить масштаб', exact: true });
  for (let i = 0; i < Math.abs(percent - 100) / 10; i++) await button.click();
  await expect(zoomLabel(graph)).toHaveText(`${percent}%`);
}
/** The whole layout of the level fits and fills one side, capped at 90% and never below 10%. */
const atMinimumZoom = (viewport: Locator, level: string) => expect.poll(() => viewport.evaluate((n, expected) => {
  const canvas = n.querySelector<HTMLElement>('.schematic-canvas')!, scale = new DOMMatrix(getComputedStyle(canvas).transform).a;
  const width = Number.parseFloat(canvas.style.width) * scale, height = Number.parseFloat(canvas.style.height) * scale;
  const filled = n.clientWidth - width < 2 || n.clientHeight - height < 2 || Math.abs(scale - .9) < 1e-6 || Math.abs(scale - .1) < 1e-6;
  return canvas.dataset.level === expected && width <= n.clientWidth && height <= n.clientHeight && filled;
}, level)).toBe(true);

test('схема групп сохраняет количество, частоту и долю работы', async ({ page }) => {
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const group = graph.locator('.schematic-node[data-building-id="assembler"]');
  await expect(group).toHaveCount(1);
  await expect(group).toContainText('×2');
  await chooseDetail(graph, 'Подробно');
  await expect(group).toContainText('Частота 75%');
  await group.locator('.schematic-node-button').click();
  await expect(graph.locator('.schematic-details')).toContainText('Частота 75% · Работа 100% времени');
  await expect(graph.locator('.schematic-node[data-kind="split"], .schematic-node[data-kind="merge"]')).toHaveCount(0);
  await expect(graph.locator('.schematic-edges text').first()).toBeAttached();
  await expect(graph.locator('.schematic-notes').first()).toContainText('Связи идут напрямую от поставщиков к потребителям');
  for (const note of await graph.locator('.schematic-notes').all()) await expect(note).not.toContainText('условн');
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Инструкция для строительства', exact: true })).toBeVisible();
  await expect(graph).toHaveCount(0);
});

function smelters(counts: number[], rates: number[]) {
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.settings.objective = 'smooth-power'; plan.expansion = 'keep';
  plan.targets = [{ itemId: 'iron-ingot', rate: rates.reduce((s, r) => s + r, 0), weight: 1, scale: 1 }];
  plan.sources = [{ id: 'ore', name: 'Общая руда', kind: 'flow', itemId: 'iron-ore', limit: 2000, count: 1, purity: 1, clock: 100, minerId: '' }];
  plan.lines = counts.map((count, i) => ({ id: `line${i}`, name: `Плавильная линия ${i + 1}`, count, clock: rates[i] / (count * 30) * 100, recipeId: 'iron-ingot', somersloops: 0, duty: 1, locked: true }));
  return plan;
}

test('конструкторы пластин и прутов показаны разными группами', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const plan = createDefaultPlan(catalog); plan.mode = 'target';
  plan.targets = ['iron-plate', 'iron-rod'].map(itemId => ({ itemId, rate: 20, weight: 1, scale: 1 }));
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(page.locator('.schematic-node[data-building-id="constructor"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'На весь экран', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  await dialog.getByRole('button', { name: 'Уместить', exact: true }).click();
  await page.screenshot({ path: 'output/playwright/schematic-recipe-branches.png' });
});

test('малый положительный выпуск не превращается в ноль в карточке и соединениях', async ({ page }) => {
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.settings.objective = 'smooth-power';
  plan.targets = [{ itemId: 'iron-ingot', rate: .0002, weight: 1, scale: 1 }];
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await chooseDetail(graph, 'Подробно');
  await expect(graph.locator('.schematic-node[data-kind="product"] .schematic-flows strong')).toContainText('< 0,001');
  await graph.locator('.schematic-node[data-kind="product"] .schematic-node-button').click();
  await expect(graph.locator('.schematic-connections')).toContainText('< 0,001 шт/мин');
});

test('разная доля работы одного типа явно подписана как средняя при одинаковой частоте', async ({ page }) => {
  const plan = smelters([1, 1], [6, 24]);
  plan.lines!.forEach((line, i) => { line.clock = 100; line.duty = [.2, .8][i]; });
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const node = page.locator('.schematic-node[data-building-id="smelter"]');
  await node.locator('.schematic-node-button').click();
  await expect(page.locator('.schematic-details')).toContainText('Средняя доля работы 50%');
  await expect(page.locator('.schematic-details')).toContainText('Настройки различаются');
  await expect(page.locator('.schematic-configurations')).toContainText('работа 20% времени');
  await expect(page.locator('.schematic-configurations')).toContainText('работа 80% времени');
});

test('частота группы в карточке и панели схемы не ниже точной, как в инструкции', async ({ page }) => {
  await calculate(page, 'target', smelters([3], [30]));
  await expect(page.getByRole('button', { name: /: частота$/ }).first()).toHaveText('33,334 %');
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await chooseDetail(graph, 'Подробно');
  const smelter = graph.locator('.schematic-node[data-building-id="smelter"]');
  await expect(smelter).toContainText('Частота 33,334%');
  await smelter.locator('.schematic-node-button').click();
  await expect(graph.locator('.schematic-details')).toContainText('Частота 33,334% · Работа 100% времени');
  await expect(graph.locator('.schematic-configurations')).toContainText('Частота 33,334% · работа 100% времени');
});

test('«Следующие» в инструкции: ждём поставок, пока есть непостроенное, и «все отмечены», когда построено всё; пустой список блоков на схеме не выводится', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  const filter = page.getByRole('group', { name: 'Показать', exact: true });
  await filter.getByRole('button', { name: 'Следующие', exact: true }).click();
  await expect(page.getByText('Сейчас нечего строить: ждём поставок', { exact: false })).toBeVisible();
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(page.locator('.schematic-ready-list')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await filter.getByRole('button', { name: 'Все', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Построено: Плавильная линия/ }).check();
  await filter.getByRole('button', { name: 'Следующие', exact: true }).click();
  await expect(page.getByText('Все здания отмечены построенными', { exact: false })).toBeVisible();
  await expect(page.getByText('ждём поставок', { exact: false })).toHaveCount(0);
});

test('стройка связывает поставку, группу зданий и инструкцию', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  const smelter = graph.locator('[data-building-id="smelter"]');
  await expect(smelter).toHaveAttribute('data-progress', 'waiting');
  await expect(smelter).toHaveClass(/(^| )waiting( |$)/);
  await chooseDetail(graph, 'Подробно');
  await smelter.getByRole('button', { name: /^Ждёт/ }).click();
  const source = graph.locator('[data-kind="source"]');
  await expect(source.locator('.schematic-node-button')).toBeFocused();
  await source.getByRole('checkbox').check();
  await page.getByRole('group', { name: 'Показать', exact: true }).getByRole('button', { name: 'Следующие', exact: true }).click();
  await expect(graph.locator('[data-building-id="smelter"][data-progress="ready"]')).toHaveCount(1);
  await smelter.getByRole('checkbox').check();
  await expect(smelter).toContainText('Построено 4 из 4');
  await page.getByRole('group', { name: 'Показать', exact: true }).getByRole('button', { name: 'Все', exact: true }).click();
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  const group = page.getByRole('checkbox', { name: /^Построено: Плавильная линия/ });
  await expect(group).toBeChecked();
  await group.uncheck();
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await chooseDetail(graph, 'Подробно');
  await expect(graph.locator('[data-building-id="smelter"] .schematic-progress')).toHaveText(/^\s*0 из 4/);
});

test('фильтр «Построенные» оставляет в инструкции отмеченную группу, а кнопка «−» на схеме снимает по одной машине', async ({ page }) => {
  await calculate(page, 'target', smelters([2, 2], [60, 60]));
  const filter = page.getByRole('group', { name: 'Показать', exact: true });
  const groups = page.locator('.production-step');
  await expect(groups).toHaveCount(2);
  await filter.getByRole('button', { name: 'Построенные', exact: true }).click();
  await expect(page.getByText('Построенных зданий пока нет')).toBeVisible();
  await expect(groups).toHaveCount(0);
  await page.getByRole('button', { name: 'Показать все', exact: true }).click();
  await expect(groups).toHaveCount(2);
  await page.getByRole('checkbox', { name: 'Построено: Плавильная линия 1', exact: true }).check();
  await filter.getByRole('button', { name: 'Построенные', exact: true }).click();
  await expect(filter.getByRole('button', { name: 'Построенные', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(groups).toHaveCount(1);
  await expect(groups).toContainText('Плавильная линия 1');
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  const smelter = graph.locator('[data-building-id="smelter"]');
  await expect(smelter).not.toHaveClass(/muted-node/);
  await smelter.locator('.schematic-node-button').click();
  const details = graph.locator('.schematic-details');
  await expect(details.getByRole('spinbutton')).toHaveValue('2');
  await details.getByRole('button', { name: /^Убрать одно здание/ }).click();
  await expect(details.getByRole('spinbutton')).toHaveValue('1');
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await expect(groups.getByText('1 из 2', { exact: true })).toBeVisible();
});

test('состав карточки выбирает переключатель, а не масштаб; флажок подробной карточки меняет счётчик инструкции', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  const smelter = graph.locator('[data-building-id="smelter"]');
  await expect(graph.getByRole('button', { name: 'Масштаб 100 процентов', exact: true })).toHaveText('90%');
  await expect(smelter).toContainText('×4');
  await expect(smelter).not.toContainText('⚡');
  await expect(smelter).not.toContainText('Построено');
  const size = () => smelter.evaluate(n => [n.style.width, n.style.height]);
  const brief = await size();
  await setZoom(graph, 120);
  await expect(smelter).not.toContainText('⚡');
  await expect(smelter).not.toContainText('Построено');
  expect(await size()).toEqual(brief);
  await chooseDetail(graph, 'Подробно');
  await expect(zoomLabel(graph)).toHaveText('120%');
  await expect(graph.getByRole('button', { name: 'Подробно', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(graph.getByRole('button', { name: 'Кратко', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await setZoom(graph, 90);
  await expect(smelter).toContainText('⚡');
  await expect(smelter.locator('.schematic-progress')).toHaveText(/^\s*0 из 4/);
  await smelter.getByRole('checkbox', { name: /^Построено/ }).check();
  await expect(smelter).toContainText('Построено 4 из 4');
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await expect(page.getByText('Построено: Плавильная линия 1 · 4 из 4')).toBeVisible();
});

test('боковая панель на «Кратко» отмечает первые n зданий узла, а подробная карточка и инструкция видят то же', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  const types = page.getByRole('tab', { name: 'Схема', exact: true });
  await types.click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  const smelter = graph.locator('[data-building-id="smelter"]'), details = graph.locator('.schematic-details');
  await smelter.locator('.schematic-node-button').click();
  const count = details.getByRole('spinbutton', { name: /^Построено зданий/ }), all = details.getByRole('checkbox', { name: /^Построено/ });
  await expect(smelter.getByRole('checkbox')).toHaveCount(0);
  await expect(count).toHaveValue('0');
  await expect(details.locator('.schematic-progress')).toContainText('из 4');
  await count.fill('3');
  await expect(count).toHaveValue('3');
  await expect(all).toHaveJSProperty('indeterminate', true);
  await details.getByRole('button', { name: /^Добавить одно здание/ }).click();
  await expect(count).toHaveValue('4');
  await expect(all).toBeChecked();
  await details.getByRole('button', { name: /^Убрать одно здание/ }).click();
  await expect(count).toHaveValue('3');
  await chooseDetail(graph, 'Подробно');
  await expect(smelter.locator('.schematic-progress')).toHaveText(/^\s*3 из 4/);
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await expect(page.getByText('Построено: Плавильная линия 1 · 3 из 4')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^Построено: Плавильная линия/ })).toHaveJSProperty('indeterminate', true);
  await types.click();
  await smelter.locator('.schematic-node-button').click();
  await expect(count).toHaveValue('3');
  await all.check();
  await expect(count).toHaveValue('4');
});

test('ручка двигает карточку мышью и клавиатурой, сохраняет положение и обновляет стрелку', async ({ page }) => {
  await calculate(page, 'target', smelters([1], [30]));
  const types = page.getByRole('tab', { name: 'Схема', exact: true });
  await types.click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  const card = graph.locator('[data-building-id="smelter"]'), handle = card.getByRole('button', { name: /^Переместить/ });
  const position = () => card.evaluate(n => Number.parseFloat(n.style.left));
  await handle.scrollIntoViewIfNeeded();
  const initial = await position();
  const edge = graph.locator('g[data-item-id="ore"], g[data-item-id="iron-ore"]').first().locator('path').first();
  const original = await edge.getAttribute('d');
  await handle.focus(); await page.keyboard.press('ArrowRight');
  await expect.poll(position).toBe(initial + 12);
  await expect(edge).not.toHaveAttribute('d', original!);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 45, box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
  await expect.poll(position).toBeCloseTo(initial + 62);
  await expect.poll(position).toBeCloseTo(initial + 62);
  await page.reload();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await types.click();
  await expect.poll(position).toBeCloseTo(initial + 62);
  await graph.getByRole('button', { name: 'Вернуть автораскладку' }).click();
  await expect.poll(position).toBe(initial);
  await expect(edge).toHaveAttribute('d', original!);
});

test('ссылка из ожидания выбирает поставщика на той же схеме', async ({ page }) => {
  const plan = smelters([50], [1500]);
  plan.targets = [{ itemId: 'iron-plate', rate: 1000, weight: 1, scale: 1 }];
  plan.lines!.push({ id: 'plates', name: 'Пластины', count: 50, clock: 100, recipeId: 'iron-plate', somersloops: 0, locked: true, duty: 1 });
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  await chooseDetail(graph, 'Подробно');
  await graph.locator('[data-kind="building"][data-building-id="constructor"]').getByRole('button', { name: /^Ждёт/ }).click();
  const selected = graph.locator('[data-building-id="smelter"].selected');
  await expect(selected).toHaveCount(1);
  await expect(selected.locator('.schematic-node-button')).toBeFocused();
});

test('ссылка у НПЗ выводит из полноэкранной схемы к переработке его мазута', async ({ page }) => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'plastic', rate: 20, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 30, count: 1, purity: 1, clock: 100, minerId: '' }];
  plan.exports = [{ itemId: 'heavy-oil-residue', limit: 10, name: 'Топливный цех' }];
  plan.settings.enabledRecipeIds = ['plastic'];
  plan.settings.enabledBuildingIds = ['oil-refinery'];
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await page.getByRole('button', { name: 'На весь экран' }).click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства' });
  await dialog.locator('[data-building-id="oil-refinery"] .schematic-node-button').click();
  const link = dialog.getByRole('link', { name: 'Подобрать переработку — Мазут' });
  await expect(link).toHaveAttribute('href', '#residue-heavy-oil-residue');
  await link.click();
  await expect(dialog).not.toBeVisible();
  const residue = page.getByRole('combobox', { name: 'Побочный продукт', exact: true });
  await expect(residue).toBeFocused();
  await expect(residue).toHaveValue('heavy-oil-residue');
});

test('полный экран, клавиатура, список соединений и устаревание', async ({ page }) => {
  await calculate(page, 'maximize');
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const expand = page.getByRole('button', { name: 'На весь экран', exact: true });
  await expand.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  await expect(dialog).toBeVisible();
  const first = dialog.locator('.schematic-node-button').first();
  await first.focus(); await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Соединения выбранного узла', exact: true })).toBeVisible();
  await expect(dialog.locator('.schematic-connections button').first()).toBeVisible();
  await page.screenshot({ path: 'output/playwright/schematic-desktop.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible(); await expect(expand).toBeFocused();
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByLabel('Минимум продукта 1', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Схема строительства', exact: true })).toBeVisible();
  await expect(page.getByText('Требуется пересчёт', { exact: true })).toBeVisible();
});

test('мобильная схема прокручивается внутри полотна и сохраняет доступные элементы управления', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await graph.scrollIntoViewIfNeeded();
  for (const name of ['Подробно', 'Кратко'] as const) {
    await chooseDetail(graph, name);
    expect(await graph.evaluate(panel => [...panel.querySelectorAll('.schematic-heading, .schematic-controls')].flatMap(bar => [...bar.querySelectorAll('button, input, summary')])
      .filter(n => { const r = n.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || n.scrollWidth > n.clientWidth + 1 && n.tagName === 'BUTTON'; })
      .map(n => n.textContent))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await expect(graph.getByRole('button', { name: 'Уменьшить масштаб', exact: true })).toBeVisible();
  await graph.getByRole('button', { name: 'Уменьшить масштаб', exact: true }).click();
  await expect.poll(() => graph.locator('.schematic-viewport').evaluate(viewport => {
    const frame = viewport.getBoundingClientRect();
    return [...viewport.querySelectorAll('.schematic-node')].some(node => {
      const rect = node.getBoundingClientRect();
      return rect.top < frame.bottom - 50 && rect.bottom > frame.top + 50 && rect.left < frame.right && rect.right > frame.left;
    });
  })).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect.poll(() => graph.locator('.schematic-viewport').evaluate(n => n.scrollWidth > n.clientWidth)).toBe(true);
  await page.screenshot({ path: 'output/playwright/schematic-mobile.png' });
});

// Six products share the last column, so the close layout overflows the viewport vertically.
function wideFactory() {
  const plan = createDefaultPlan(catalog); plan.mode = 'target';
  plan.targets = ['iron-plate', 'iron-rod', 'screw', 'reinforced-iron-plate', 'rotor', 'modular-frame'].map(itemId => ({ itemId, rate: 1, weight: 1, scale: 1 }));
  return plan;
}

test('перетаскивание мышью перемещает полотно и не выбирает здание после жеста', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  await viewport.scrollIntoViewIfNeeded();
  for (let i = 0; i < 6; i++) await graph.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await expect(graph.getByRole('button', { name: 'Масштаб 100 процентов', exact: true })).toHaveText('150%');
  const button = graph.locator('.schematic-node-button').first();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  const bounds = (await viewport.boundingBox())!;
  // Releasing just outside the viewport before crossing the drag threshold must not leave a pending gesture.
  await page.mouse.move(bounds.x + 1, bounds.y + 30);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 1, bounds.y + 30);
  await page.mouse.up();
  await page.mouse.move(bounds.x + 45, bounds.y + 30);
  await expect(viewport).not.toHaveClass(/is-dragging/);
  const initialScroll = await viewport.evaluate(n => n.scrollLeft);
  await page.mouse.move(bounds.x + bounds.width - 25, bounds.y + 40);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(bounds.x - 30, bounds.y + 50, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(() => viewport.evaluate(n => n.scrollLeft)).toBeGreaterThan(initialScroll + 100);
  await expect(viewport).not.toHaveClass(/is-dragging/);
  const stopped = await viewport.evaluate(n => n.scrollLeft);
  await page.mouse.move(bounds.x + 20, bounds.y + 40);
  expect(await viewport.evaluate(n => n.scrollLeft)).toBe(stopped);
  await graph.getByRole('button', { name: 'Снять выделение', exact: true }).click();
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  const before = await viewport.evaluate(n => ({ x: n.scrollLeft, y: n.scrollTop }));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 85, box.y + box.height / 2 - 60, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => viewport.evaluate(n => n.scrollLeft)).toBeGreaterThan(before.x + 70);
  await expect.poll(() => viewport.evaluate(n => n.scrollTop)).toBeGreaterThan(before.y + 45);
  await expect(graph.locator('.schematic-node.selected')).toHaveCount(0);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
});

test('вся карточка выделяет здание, а перетаскивание за её нижнюю часть не выделяет', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-layout', 'elk');
  await chooseDetail(graph, 'Подробно');
  const card = graph.locator('.schematic-node[data-kind="building"]').first();
  for (const selector of ['.schematic-settings', '.schematic-flows', '.schematic-power']) {
    const part = card.locator(selector).first();
    await part.scrollIntoViewIfNeeded();
    const box = (await part.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(card.locator('.schematic-node-button')).toHaveAttribute('aria-pressed', 'true');
    await graph.getByRole('button', { name: 'Снять выделение', exact: true }).click();
  }
  const footer = card.locator('.schematic-power');
  await footer.scrollIntoViewIfNeeded();
  const box = (await footer.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 - 45, { steps: 6 });
  await page.mouse.up();
  await expect(graph.locator('.schematic-node.selected')).toHaveCount(0);
  const button = card.locator('.schematic-node-button');
  await button.focus(); await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await graph.getByRole('button', { name: 'На весь экран', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  await dialog.getByRole('button', { name: 'Уместить', exact: true }).click();
  await page.screenshot({ path: 'output/playwright/schematic-elk-fit.png' });
});

test('при переходе на «Подробно» масштаб сохраняется, а выбранный узел остаётся на месте экрана', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const node = graph.locator('.schematic-node[data-building-id="assembler"]').first();
  await node.scrollIntoViewIfNeeded();
  const scrolled = await graph.locator('.schematic-viewport').evaluate(n => n.scrollLeft);
  await node.locator('.schematic-node-button').click();
  const before = (await node.boundingBox())!;
  await chooseDetail(graph, 'Подробно');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await expect(zoomLabel(graph)).toHaveText('90%');
  const after = (await node.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(3);
  expect(await graph.locator('.schematic-viewport').evaluate(n => n.scrollLeft)).toBeGreaterThan(scrolled);
  // Scroll stops at 0 and at the bottom; vertically the node stays put only when neither limit is hit.
  const free = await graph.locator('.schematic-viewport').evaluate(n => n.scrollTop > 0 && n.scrollTop < n.scrollHeight - n.clientHeight);
  if (free) expect(Math.abs(after.y - before.y)).toBeLessThan(3);
});

test('при переходе на «Кратко» масштаб сохраняется, а выбранный узел остаётся на месте экрана', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  await chooseDetail(graph, 'Подробно');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await viewport.scrollIntoViewIfNeeded();
  await viewport.evaluate(n => n.scrollTo((n.scrollWidth - n.clientWidth) / 2, (n.scrollHeight - n.clientHeight) / 2));
  // The fully visible card nearest to the centre of the canvas.
  const id = await viewport.evaluate(n => {
    const frame = n.getBoundingClientRect(), right = frame.left + n.clientWidth, bottom = frame.top + n.clientHeight;
    const x = frame.left + n.clientWidth / 2, y = frame.top + n.clientHeight / 2;
    const inside = [...n.querySelectorAll<HTMLElement>('[data-node-id]')].map(e => ({ id: e.dataset.nodeId!, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.left > frame.left && r.right < right && r.top > frame.top && r.bottom < bottom);
    const distance = (r: DOMRect) => Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    return inside.sort((a, b) => distance(a.r) - distance(b.r))[0].id;
  });
  const node = graph.locator(`[data-node-id=${JSON.stringify(id)}]`);
  await node.locator('.schematic-node-button').click();
  const before = (await node.boundingBox())!;
  await chooseDetail(graph, 'Кратко');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'medium');
  await expect(zoomLabel(graph)).toHaveText('90%');
  const after = (await node.boundingBox())!;
  const free = await viewport.evaluate(n => ({ x: n.scrollLeft > 0 && n.scrollLeft < n.scrollWidth - n.clientWidth, y: n.scrollTop > 0 && n.scrollTop < n.scrollHeight - n.clientHeight }));
  expect(free.x || free.y).toBe(true);
  if (free.x) expect(Math.abs(after.x - before.x)).toBeLessThan(4);
  if (free.y) expect(Math.abs(after.y - before.y)).toBeLessThan(4);
});

test('колесо меняет масштаб вокруг указателя без прокрутки страницы и соблюдает пределы', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  const x = 140, y = 180;
  const position = () => viewport.evaluate((n, p) => {
    const scale = new DOMMatrix(getComputedStyle(n.querySelector('.schematic-canvas')!).transform).a;
    return { scale, x: (n.scrollLeft + p.x) / scale, y: (n.scrollTop + p.y) / scale, pageY: window.scrollY };
  }, { x, y });
  // At 120% the detailed layout overflows the canvas vertically.
  await chooseDetail(graph, 'Подробно');
  await setZoom(graph, 120);
  // Measured after the toolbar clicks: the full-height canvas makes them scroll the page.
  await viewport.scrollIntoViewIfNeeded();
  const box = (await viewport.boundingBox())!;
  const before = await position();
  await page.mouse.move(box.x + x, box.y + y);
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await position()).scale).toBeGreaterThan(before.scale);
  const after = await position();
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  expect(after.pageY).toBe(before.pageY);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await position()).scale).toBeLessThan(after.scale);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -600);
  await expect.poll(async () => (await position()).scale).toBe(1.5);
  for (let i = 0; i < 16; i++) await page.mouse.wheel(0, 600);
  await atMinimumZoom(viewport, 'close');
  await expect(graph.getByRole('button', { name: 'Уменьшить масштаб', exact: true })).toBeDisabled();
});

test('без выбора при смене уровня на месте остаётся узел у центра полотна', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  await chooseDetail(graph, 'Подробно');
  await viewport.evaluate(n => n.scrollTo((n.scrollWidth - n.clientWidth) / 2, (n.scrollHeight - n.clientHeight) / 2));
  const id = await viewport.evaluate(n => {
    const frame = n.getBoundingClientRect(), x = frame.left + n.clientWidth / 2, y = frame.top + n.clientHeight / 2;
    const distance = (r: DOMRect) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    return [...n.querySelectorAll<HTMLElement>('[data-node-id]')].sort((a, b) => distance(a.getBoundingClientRect()) - distance(b.getBoundingClientRect()))[0].dataset.nodeId!;
  });
  const node = graph.locator(`[data-node-id=${JSON.stringify(id)}]`);
  const before = (await node.boundingBox())!;
  await chooseDetail(graph, 'Кратко');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'medium');
  const after = (await node.boundingBox())!;
  const free = await viewport.evaluate(n => ({ x: n.scrollLeft > 0 && n.scrollLeft < n.scrollWidth - n.clientWidth, y: n.scrollTop > 0 && n.scrollTop < n.scrollHeight - n.clientHeight }));
  expect(free.x || free.y).toBe(true);
  if (free.x) expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  if (free.y) expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  await expect(graph.locator('.schematic-node.selected')).toHaveCount(0);
});

test('выбранный узел за пределами экрана не уводит полотно: на месте остаётся узел у центра', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  await chooseDetail(graph, 'Подробно');
  await setZoom(graph, 150);
  const top = await viewport.evaluate(n => [...n.querySelectorAll<HTMLElement>('[data-node-id]')]
    .sort((a, b) => Number.parseFloat(a.style.top) - Number.parseFloat(b.style.top))[0].dataset.nodeId!);
  await graph.locator(`[data-node-id=${JSON.stringify(top)}] .schematic-node-button`).click();
  await viewport.evaluate(n => n.scrollTo((n.scrollWidth - n.clientWidth) / 2, (n.scrollHeight - n.clientHeight) * .8));
  const { id, selectedVisible } = await viewport.evaluate(n => {
    const frame = n.getBoundingClientRect(), x = frame.left + n.clientWidth / 2, y = frame.top + n.clientHeight / 2;
    const distance = (r: DOMRect) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    const nearest = [...n.querySelectorAll<HTMLElement>('[data-node-id]')].sort((a, b) => distance(a.getBoundingClientRect()) - distance(b.getBoundingClientRect()))[0];
    const chosen = n.querySelector('.schematic-node.selected')!.getBoundingClientRect();
    return { id: nearest.dataset.nodeId!, selectedVisible: chosen.right > frame.left && chosen.left < frame.right && chosen.bottom > frame.top && chosen.top < frame.bottom };
  });
  expect(selectedVisible).toBe(false);
  const node = graph.locator(`[data-node-id=${JSON.stringify(id)}]`);
  const before = (await node.boundingBox())!;
  await chooseDetail(graph, 'Кратко');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'medium');
  const after = (await node.boundingBox())!;
  const free = await viewport.evaluate(n => ({ x: n.scrollLeft > 0 && n.scrollLeft < n.scrollWidth - n.clientWidth, y: n.scrollTop > 0 && n.scrollTop < n.scrollHeight - n.clientHeight }));
  expect(free.x || free.y).toBe(true);
  if (free.x) expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  if (free.y) expect(Math.abs(after.y - before.y)).toBeLessThan(2);
});

/** What the «Дальше» tag covers, and whether it is the topmost element at its own centre. */
const tagPlacement = (tag: Locator) => tag.evaluate(element => {
  const box = element.getBoundingClientRect(), card = element.closest('.schematic-node')!;
  const text = document.createTreeWalker(card, NodeFilter.SHOW_TEXT), rects: [string, DOMRect][] = [];
  while (text.nextNode()) {
    if (element.contains(text.currentNode)) continue;
    const range = document.createRange(), parent = text.currentNode.parentElement!.getBoundingClientRect();
    range.selectNodeContents(text.currentNode);
    const r = range.getBoundingClientRect();
    rects.push([text.currentNode.textContent!, new DOMRect(r.x, r.y, Math.min(r.right, parent.right) - r.x, r.height)]);
  }
  rects.push(['ручка', card.querySelector('.schematic-move')!.getBoundingClientRect()]);
  return {
    onTop: element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    covered: rects.filter(([, r]) => r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom).map(([label]) => label),
  };
});

test('метка «Дальше» видна на обоих уровнях и не закрывает текст и ручку', async ({ page }) => {
  await calculate(page, 'target', smelters([12], [360]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  for (const name of ['Кратко', 'Подробно'] as const) {
    await chooseDetail(graph, name);
    const tag = graph.locator('.schematic-next-tag');
    await expect(tag).toHaveCount(1);
    await tag.scrollIntoViewIfNeeded();
    expect(await tagPlacement(tag), name).toEqual({ onTop: true, covered: [] });
    await tag.click();
    await expect(graph.locator('.schematic-node.next')).toHaveClass(/selected/);
    await graph.getByRole('button', { name: 'Снять выделение', exact: true }).click();
  }
});

test('метка «Дальше» не накрывает длинный рецепт под двухстрочным названием', async ({ page }) => {
  const plan = createDefaultPlan(catalog); plan.mode = 'target';
  plan.targets = [{ itemId: 'caterium-ingot', rate: 36, weight: 1, scale: 1 }];
  plan.sources = ['caterium-ore', 'sulfuric-acid'].map(itemId => ({ id: itemId, itemId, kind: 'flow', limit: 600, count: 1, purity: 1, clock: 100, minerId: '' }));
  plan.settings.enabledRecipeIds = ['alt-leached-caterium-ingot'];
  plan.settings.enabledBuildingIds = ['oil-refinery'];
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: /^(Схема строительства|Construction schematic)$/ });
  await chooseDetail(graph, 'Подробно');
  const sources = graph.locator('.schematic-node[data-kind="source"]').getByRole('checkbox');
  await expect(sources).toHaveCount(2);
  for (const source of await sources.all()) await source.check();
  const refinery = graph.locator('.schematic-node[data-building-id="oil-refinery"]'), tag = refinery.locator('.schematic-next-tag');
  for (const [language, recipe, levels] of [['ru', 'Альт.: выщелоченный катерийный слиток', ['Кратко', 'Подробно']], ['en', 'Alternate: Leached Caterium Ingot', ['Brief', 'Detailed']]] as const) {
    if (language === 'en') await switchToEnglish(page);
    for (const level of levels) {
      await graph.getByRole('button', { name: level, exact: true }).click();
      await expect(refinery.locator('.schematic-recipe')).toHaveText(recipe);
      await tag.scrollIntoViewIfNeeded();
      if (level === 'Кратко') expect(await refinery.locator('.schematic-node-title strong').evaluate(n => n.clientHeight)).toBeGreaterThan(30);
      expect(await tagPlacement(tag), level).toEqual({ onTop: true, covered: [] });
    }
  }
});

test('имя флажка на карточке называет, сколько зданий группы построено', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: /^(Схема строительства|Construction schematic)$/ });
  await chooseDetail(graph, 'Подробно');
  const source = graph.locator('.schematic-node[data-kind="source"]').getByRole('checkbox'), smelter = graph.locator('.schematic-node[data-building-id="smelter"]').getByRole('checkbox');
  await expect(smelter).toHaveAccessibleName('Построено: Плавильня, 0 из 4');
  await expect(source).toHaveAccessibleName('Поставка готова: Железная руда · Общая руда');
  await smelter.check();
  await expect(smelter).toHaveAccessibleName('Построено: Плавильня, 4 из 4');
  await switchToEnglish(page);
  await expect(smelter).toHaveAccessibleName('Built: Smelter, 4 of 4');
  await expect(source).toHaveAccessibleName('Supply ready: Iron Ore · Общая руда');
});

for (const width of [1440, 1600]) test(`на ${width} px управление схемой занимает одну строку на обоих языках`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const oneRow = (root: Locator) => root.locator('.schematic-controls').evaluate(bar => {
    const rects = [...bar.children].map(child => child.getBoundingClientRect());
    return Math.max(...rects.map(r => r.top)) < Math.min(...rects.map(r => r.bottom)) && rects.every(r => r.right <= bar.getBoundingClientRect().right);
  });
  for (const [search, full, name] of [['Найти на схеме', 'На весь экран', 'Схема строительства'], ['Find on the schematic', 'Full screen', 'Construction schematic']]) {
    const graph = page.getByRole('region', { name, exact: true }), dialog = page.getByRole('dialog', { name, exact: true });
    await graph.getByRole('searchbox', { name: search, exact: true }).fill('a');
    await expect(graph.locator('.schematic-search-count')).toBeVisible();
    expect(await oneRow(graph), name).toBe(true);
    await graph.getByRole('button', { name: full, exact: true }).click();
    await expect(dialog.locator('.schematic-node').first()).toBeVisible();
    expect(await oneRow(dialog), name).toBe(true);
    await page.keyboard.press('Escape');
    await expect(graph.getByRole('button', { name: full, exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(graph.locator('.schematic-help summary')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(graph.getByRole('button', { name: /^(Уменьшить масштаб|Zoom out)$/ })).toBeFocused();
    if (full === 'На весь экран') await switchToEnglish(page);
  }
});

test('на подробной карточке «Железная пластина» с расходом видна целиком', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.settings.objective = 'smooth-power';
  plan.targets = [{ itemId: 'iron-plate', rate: 52.5, weight: 1, scale: 1 }];
  await calculate(page, 'target', plan);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await chooseDetail(graph, 'Подробно');
  const names = graph.locator('.schematic-flows span', { hasText: /^Железная пластина$/ });
  await expect(names.first()).toBeVisible();
  expect(await names.evaluateAll(all => all.filter(name => name.scrollWidth > name.clientWidth).map(name => name.parentElement!.textContent))).toEqual([]);
});

test('состояние постройки на подробной карточке читается целиком у поставки и группы из 12 зданий', async ({ page }) => {
  await calculate(page, 'target', smelters([12], [360]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: /^(Схема строительства|Construction schematic)$/ });
  const source = graph.locator('.schematic-node[data-kind="source"]'), smelter = graph.locator('.schematic-node[data-building-id="smelter"]');
  await chooseDetail(graph, 'Подробно');
  const cut = () => graph.locator('.schematic-node .schematic-progress').evaluateAll(all => all.flatMap(footer => {
    const inner = footer.getBoundingClientRect();
    const parts = [...footer.children].map(part => { const range = document.createRange(); range.selectNodeContents(part); return { text: part.textContent, box: range.getBoundingClientRect(), part }; });
    return parts.filter(({ box, part }, i) => box.left < inner.left || box.right > inner.right || part.scrollWidth > part.clientWidth + 1
      || box.height > 24 * inner.height / footer.clientHeight || parts.some((other, j) => j > i && other.box.left < box.right)).map(({ text }) => text);
  }));
  await expect(source.locator('.schematic-progress')).toHaveText(/^Поставка готова\s*→ Можно строить$/);
  await expect(smelter.locator('.schematic-progress')).toHaveText(/^\s*0 из 12\s*Ждёт поставку$/);
  expect(await cut()).toEqual([]);
  await source.getByRole('checkbox').check();
  await expect(smelter.locator('.schematic-progress')).toHaveText(/^\s*0 из 12\s*→ Можно строить$/);
  await expect(source.locator('.schematic-progress')).toHaveText('Поставка готова');
  expect(await cut()).toEqual([]);
  await expect(smelter.locator('.schematic-flows')).not.toContainText('·');
  await switchToEnglish(page);
  await expect(smelter.locator('.schematic-progress')).toHaveText(/^\s*0 of 12\s*→ Ready to build$/);
  expect(await cut()).toEqual([]);
  await source.getByRole('checkbox').uncheck();
  expect(await cut()).toEqual([]);
  await smelter.getByRole('checkbox').check();
  await expect(smelter.locator('.schematic-progress')).toContainText('Built 12 of 12');
  expect(await cut()).toEqual([]);
});

test('масштаб ниже предела нового уровня поднимается до предела', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  const percent = async () => Number.parseInt(await zoomLabel(graph).innerText());
  await chooseDetail(graph, 'Подробно');
  await graph.getByRole('button', { name: 'Уместить', exact: true }).click();
  await atMinimumZoom(viewport, 'close');
  const detailed = await percent();
  await chooseDetail(graph, 'Кратко');
  await atMinimumZoom(viewport, 'medium');
  expect(await percent()).toBeGreaterThan(detailed);
  await expect(graph.getByRole('button', { name: 'Уменьшить масштаб', exact: true })).toBeDisabled();
});

test('уровень общий для обычной и полноэкранной схемы и переживает перезагрузку', async ({ page }) => {
  await calculate(page);
  const types = page.getByRole('tab', { name: 'Схема', exact: true });
  await types.click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  await setZoom(graph, 130);
  await chooseDetail(graph, 'Подробно');
  await graph.getByRole('button', { name: 'На весь экран', exact: true }).click();
  await expect(dialog.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await chooseDetail(dialog, 'Кратко');
  await expect(dialog.locator('.schematic-canvas')).toHaveAttribute('data-level', 'medium');
  await chooseDetail(dialog, 'Подробно');
  await dialog.getByRole('button', { name: 'Уместить', exact: true }).click();
  await expect(dialog.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await page.keyboard.press('Escape');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await expect(zoomLabel(graph)).toHaveText('130%');
  await page.reload();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await types.click();
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await expect(graph.getByRole('button', { name: 'Подробно', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('при закрытом хранилище уровень переключается и держится до перезагрузки', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['getItem', 'setItem'] as const) {
      const original = Storage.prototype[name] as (...args: string[]) => string | null;
      Object.defineProperty(Storage.prototype, name, { value(this: Storage, key: string, ...rest: string[]) {
        if (key.includes('schematic-detail')) throw new DOMException('denied', 'SecurityError');
        return original.call(this, key, ...rest);
      } });
    }
  });
  await calculate(page);
  const types = page.getByRole('tab', { name: 'Схема', exact: true });
  await types.click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'medium');
  await chooseDetail(graph, 'Подробно');
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await types.click();
  await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'close');
});

test('передвинутая карточка после «Кратко → Подробно → Кратко» стоит в той же точке', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const card = graph.locator('.schematic-node[data-building-id="assembler"]').first();
  const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([key]) => key.startsWith('satisfactory:schematic-layout:v2:'))));
  const untouched = await saved();
  await card.getByRole('button', { name: /^Переместить/ }).focus();
  await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('ArrowRight');
  await expect.poll(saved).not.toBe(untouched);
  await card.locator('.schematic-node-button').click();
  const place = () => card.evaluate(n => [n.style.left, n.style.top]);
  const [stored, position, box] = [await saved(), await place(), (await card.boundingBox())!];
  await chooseDetail(graph, 'Подробно');
  await expect(card).toContainText('⚡');
  expect(await place()).not.toEqual(position);
  await chooseDetail(graph, 'Кратко');
  await expect(card).not.toContainText('⚡');
  expect(await place()).toEqual(position);
  expect(await saved()).toBe(stored);
  const back = (await card.boundingBox())!;
  expect(Math.abs(back.x - box.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(back.y - box.y)).toBeLessThanOrEqual(1);
});

for (const percent of [60, 150]) test(`перетаскивание на «Подробно» при ${percent}% кладёт карточку под указатель`, async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await chooseDetail(graph, 'Подробно');
  await setZoom(graph, percent);
  const handle = graph.locator('.schematic-node[data-building-id="assembler"]').first().getByRole('button', { name: /^Переместить/ });
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x - 70, y + 55, { steps: 5 }); await page.mouse.up();
  const dropped = (await handle.boundingBox())!;
  expect(Math.abs(dropped.x + dropped.width / 2 - (x - 70))).toBeLessThanOrEqual(1);
  expect(Math.abs(dropped.y + dropped.height / 2 - (y + 55))).toBeLessThanOrEqual(1);
});

test('на 1440×900 полотно выше 600 px, панель справа, а «Уместить» показывает все узлы', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport'), details = graph.locator('.schematic-details');
  await expect(graph.locator('.schematic-node').first()).toBeVisible();
  expect(await viewport.evaluate(n => n.clientHeight)).toBeGreaterThan(600);
  await expect(details).toHaveText('Выберите узел, чтобы увидеть подробности.');
  const [canvasBox, panelBox] = [(await viewport.boundingBox())!, (await details.boundingBox())!];
  expect(Math.abs(panelBox.width - 280)).toBeLessThan(2);
  expect(panelBox.x).toBeGreaterThanOrEqual(canvasBox.x + canvasBox.width - 1);
  await expect(graph.locator('.schematic-hint')).toHaveCount(0);
  await expect(graph.getByRole('button', { name: 'Только схема', exact: true })).toHaveCount(0);
  for (const note of await graph.locator('.schematic-notes').all()) await expect(note).not.toHaveAttribute('open');
  for (const [name, level] of [['Кратко', 'medium'], ['Подробно', 'close']] as const) {
    await chooseDetail(graph, name);
    await graph.getByRole('button', { name: 'Уместить', exact: true }).click();
    await expect.poll(() => viewport.evaluate(n => {
      const frame = n.getBoundingClientRect(), right = frame.left + n.clientLeft + n.clientWidth, bottom = frame.top + n.clientTop + n.clientHeight;
      return [...n.querySelectorAll('[data-node-id]')].filter(e => {
        const r = e.getBoundingClientRect();
        return r.left < frame.left - 1 || r.top < frame.top - 1 || r.right > right + 1 || r.bottom > bottom + 1;
      }).length;
    })).toBe(0);
    await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', level);
    expect(Number.parseInt(await zoomLabel(graph).innerText())).toBeLessThanOrEqual(100);
  }
  await graph.locator('.schematic-help summary').click();
  await expect(graph.locator('.schematic-help')).toContainText('Колесо меняет масштаб.');
  await page.screenshot({ path: 'output/playwright/schematic-1440-fit.png' });
});

test('Enter в поиске выделяет совпадения по очереди и прокручивает к ним', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  for (let i = 0; i < 6; i++) await graph.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await expect(graph.getByRole('button', { name: 'Масштаб 100 процентов', exact: true })).toHaveText('150%');
  await viewport.evaluate(n => n.scrollTo(0, 0));
  const search = graph.getByRole('searchbox', { name: 'Найти на схеме', exact: true }), count = graph.locator('.schematic-search-count');
  await search.fill('модульный каркас');
  await expect(count).toHaveText(/^0 из [2-9]$/);
  const total = Number((await count.textContent())!.split(' из ')[1]);
  const visible = () => viewport.evaluate(n => {
    const frame = n.getBoundingClientRect(), node = n.querySelector('.schematic-node.selected')!.getBoundingClientRect();
    return node.left >= frame.left - 1 && node.top >= frame.top - 1 && node.right <= frame.left + n.clientWidth + 1 && node.bottom <= frame.top + n.clientHeight + 1;
  });
  const seen = new Set<string>();
  for (let i = 1; i <= total; i++) {
    await search.press('Enter');
    await expect(count).toHaveText(`${i} из ${total}`);
    const selected = graph.locator('.schematic-node.selected');
    await expect(selected).toHaveCount(1);
    await expect(selected).toContainText('Модульный каркас');
    await expect(graph.locator('.schematic-canvas')).toHaveAttribute('data-level', 'medium');
    expect(await visible()).toBe(true);
    seen.add((await selected.getAttribute('data-node-id'))!);
  }
  expect(seen.size).toBe(total);
  expect(await viewport.evaluate(n => n.scrollLeft)).toBeGreaterThan(0);
  await expect(search).toBeFocused();
  await search.press('Enter');
  await expect(count).toHaveText(`1 из ${total}`);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(count).toHaveCount(0);
});

test('Escape в поиске полноэкранной схемы очищает запрос и не закрывает окно', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await page.getByRole('button', { name: 'На весь экран', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  const search = dialog.getByRole('searchbox', { name: 'Найти на схеме', exact: true });
  await search.fill('модульный каркас');
  await expect(dialog.locator('.schematic-search-count')).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(dialog.locator('.schematic-search-count')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await search.press('Escape');
  await expect(dialog).not.toBeVisible();
});

test('щелчок и перетаскивание по мини-карте двигают полотно, колесо над ней меняет масштаб', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport');
  for (let i = 0; i < 6; i++) await graph.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await viewport.evaluate(n => n.scrollTo(0, 0));
  const map = graph.locator('.schematic-minimap svg');
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(181); expect(box.height).toBeLessThanOrEqual(121);
  const frame = (await viewport.boundingBox())!;
  expect(box.x - frame.x).toBeLessThan(40); expect(frame.y + frame.height - box.y - box.height).toBeLessThan(40);
  const scroll = () => viewport.evaluate(n => ({ x: n.scrollLeft, y: n.scrollTop }));
  const end = await viewport.evaluate(n => ({ x: n.scrollWidth - n.clientWidth, y: n.scrollHeight - n.clientHeight }));
  expect(end.x).toBeGreaterThan(0);
  // The bottom-right corner of the map is the end of the canvas on both axes.
  await page.mouse.click(box.x + box.width - 1, box.y + box.height - 1);
  await expect.poll(scroll).toEqual(end);
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(scroll).toEqual({ x: 0, y: 0 });
  const pageY = await page.evaluate(() => scrollY);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 240);
  await expect(graph.getByRole('button', { name: 'Масштаб 100 процентов', exact: true })).not.toHaveText('150%');
  expect(await page.evaluate(() => scrollY)).toBe(pageY);
});

test('на телефоне выбор узла открывает нижний лист, а полотно остаётся прокручиваемым', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const viewport = graph.locator('.schematic-viewport'), details = graph.locator('.schematic-details');
  await expect(graph.locator('.schematic-node').first()).toBeVisible();
  await expect(details).toBeHidden();
  await graph.locator('.schematic-node-button').first().click();
  await expect(details).toBeVisible();
  await expect(details).toContainText('Соединения выбранного узла');
  const sheet = (await details.boundingBox())!;
  expect(sheet.height).toBeLessThanOrEqual(844 / 2 + 1);
  expect(Math.abs(sheet.y + sheet.height - 844)).toBeLessThan(2);
  expect(sheet.width).toBeGreaterThan(380);
  await expect.poll(() => viewport.evaluate(n => n.scrollWidth > n.clientWidth)).toBe(true);
  expect(await viewport.evaluate(n => { n.scrollLeft = 80; return n.scrollLeft; })).toBeGreaterThan(0);
  await page.screenshot({ path: 'output/playwright/schematic-mobile-sheet.png' });
  await details.getByRole('button', { name: 'Снять выделение', exact: true }).click();
  await expect(details).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('полноэкранная схема отдаёт полотну оставшуюся высоту и закрывается Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const expand = page.getByRole('button', { name: 'На весь экран', exact: true });
  await expand.click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  const viewport = dialog.locator('.schematic-viewport');
  await expect(viewport).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Только схема', exact: true })).toHaveCount(0);
  const [frame, canvas] = [(await dialog.boundingBox())!, (await viewport.boundingBox())!];
  expect(canvas.height).toBeGreaterThan(600);
  const notes = (await dialog.locator('.schematic-notes').last().boundingBox())!;
  expect(notes.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
  expect(frame.y + frame.height - (notes.y + notes.height)).toBeLessThan(40);
  await page.screenshot({ path: 'output/playwright/schematic-dialog-full-height.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(expand).toBeFocused();
});

test('пока раскладка считается, схема показывает «Раскладываем схему. Машины пока не двигайте.» и затем узлы', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/schematicLayout\.worker/, async route => { await gate; await route.continue(); });
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const pending = graph.getByRole('status').filter({ hasText: 'Раскладываем схему. Машины пока не двигайте.' });
  await expect(pending).toBeVisible();
  await expect(graph.locator('.schematic-node')).toHaveCount(0);
  release();
  await expect(graph.locator('.schematic-node').first()).toBeVisible();
  await expect(pending).toHaveCount(0);
});

test('при ошибке раскладки схема сообщает «Не удалось разложить схему. Откройте её заново.», а инструкция работает', async ({ page }) => {
  await page.route(/schematicLayout\.worker/, route => route.abort());
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await expect(graph.getByRole('alert').filter({ hasText: 'Не удалось разложить схему. Откройте её заново.' })).toBeVisible();
  await expect(graph.locator('.schematic-node')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Инструкция для строительства', exact: true })).toBeVisible();
  await expect(graph).toHaveCount(0);
});

test('«Нужны поставщики» выделяет поставщика на том же полотне без смены страницы', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const url = page.url();
  await graph.locator('[data-building-id="smelter"] .schematic-node-button').click();
  const blockers = graph.locator('.schematic-blockers');
  await expect(blockers.getByRole('heading', { name: 'Нужны поставщики', exact: true })).toBeVisible();
  await blockers.getByRole('button').first().click();
  const selected = graph.locator('.schematic-node.selected');
  await expect(selected).toHaveCount(1);
  await expect(selected).toHaveAttribute('data-kind', 'source');
  await expect(selected.locator('.schematic-node-button')).toBeFocused();
  await expect(graph.locator('.schematic-details')).toContainText(await selected.locator('.schematic-node-title strong').innerText());
  await expect(graph.locator('.schematic-pagination, .schematic-page-link')).toHaveCount(0);
  expect(page.url()).toBe(url);
});

test('строка выбранной связи повторяет подпись варианта в списке «Выбрать линию»', async ({ page }) => {
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await graph.locator('.schematic-node[data-building-id="assembler"] .schematic-node-button').click();
  const details = page.getByRole('region', { name: 'Подробности узла' });
  const line = details.getByLabel('Выбрать линию');
  const option = (await line.locator('option').nth(1).innerText()).trim();
  expect(option).toMatch(/^.+ → .+ · \S/);
  await line.selectOption({ index: 1 });
  await expect(details.getByRole('status').filter({ hasText: '→' })).toContainText(option);
});


test('при 90% названия узлов читаются целиком, ручка перемещения не меньше 24 px', async ({ page }) => {
  await calculate(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства' });
  await expect(zoomLabel(graph)).toHaveText('90%');
  for (const name of ['Кратко', 'Подробно'] as const) {
    await chooseDetail(graph, name);
    const clipped = await graph.locator('.schematic-node-title strong').evaluateAll(titles =>
      titles.filter(title => title.scrollHeight > title.clientHeight + 1).map(title => title.textContent));
    expect(clipped, name).toEqual([]);
  }
  const handles = await graph.getByRole('button', { name: /^Переместить/ }).all();
  expect(handles.length).toBeGreaterThan(0);
  for (const handle of handles) {
    const box = (await handle.boundingBox())!;
    expect(Math.round(box.width)).toBeGreaterThanOrEqual(24);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(24);
  }
  await expect(graph.locator('.schematic-node-button').first()).toHaveAttribute('title', /\S/);
});

const dimmedEdges = (root: Locator) => root.locator('.schematic-edges g.dim').evaluateAll(list => list.map(g => g.getAttribute('data-item-id')));

test('«Показать цепочку» оставляет непрозрачными только связи цепочки, Escape и кнопка снимают её', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const rod = graph.locator('.schematic-node[data-kind="building"]').filter({ has: page.locator('.schematic-recipe', { hasText: 'Железный прут' }) }).first();
  await rod.locator('.schematic-node-button').click();
  const edges = graph.locator('.schematic-edges g');
  const bySelection = await dimmedEdges(graph);
  const status = graph.locator('.schematic-chain [role="status"]'), reset = graph.getByRole('button', { name: 'Сбросить цепочку', exact: true });
  const stageTop = () => graph.locator('.schematic-stage').evaluate(n => n.getBoundingClientRect().top + scrollY);
  const top = await stageTop();
  await expect(status).toHaveText('');
  await expect(reset).toHaveCount(0);
  await graph.locator('.schematic-details').getByRole('button', { name: 'Показать цепочку: Железный прут', exact: true }).click();
  await expect(status).toHaveText('Цепочка: Железный прут');
  expect(await stageTop()).toBe(top);
  const chained = await edges.evaluateAll(list => list.map(g => ({ item: g.getAttribute('data-item-id'), dim: g.classList.contains('dim') })));
  expect(chained.some(e => e.dim)).toBe(true);
  expect(chained.some(e => !e.dim)).toBe(true);
  expect(chained.filter(e => !e.dim).map(e => e.item)).toContain('iron-rod');
  expect(chained.filter(e => e.dim).map(e => e.item)).not.toContain('iron-rod');
  await page.keyboard.press('Escape');
  await expect(status).toHaveText('');
  await expect(reset).toHaveCount(0);
  expect(await stageTop()).toBe(top);
  await expect(graph.locator('.schematic-details').getByRole('button', { name: 'Показать цепочку: Железный прут', exact: true })).toBeFocused();
  expect(await dimmedEdges(graph)).toEqual(bySelection);
  await graph.locator('.schematic-details').getByRole('button', { name: 'Показать цепочку: Железный прут', exact: true }).click();
  await reset.click();
  await expect(status).toHaveText('');
  expect(await stageTop()).toBe(top);
  await expect(graph.locator('.schematic-viewport')).toBeFocused();
});

test('Escape в полноэкранной схеме: сначала запрос поиска, затем цепочка, затем окно', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await page.getByRole('button', { name: 'На весь экран', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Схема строительства', exact: true });
  await dialog.locator('.schematic-node[data-kind="building"]').filter({ has: page.locator('.schematic-recipe', { hasText: 'Железный прут' }) }).first().locator('.schematic-node-button').click();
  await dialog.locator('.schematic-details').getByRole('button', { name: 'Показать цепочку: Железный прут', exact: true }).click();
  const search = dialog.getByRole('searchbox', { name: 'Найти на схеме', exact: true });
  await search.fill('прут');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  const reset = dialog.getByRole('button', { name: 'Сбросить цепочку', exact: true });
  await expect(reset).toHaveCount(1);
  await expect(dialog).toBeVisible();
  await search.press('Escape');
  await expect(reset).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
});

test('полоса прогресса узла показывает долю построенного и не получает узлы без зданий', async ({ page }) => {
  await calculate(page, 'target', smelters([4], [120]));
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  const smelter = graph.locator('[data-building-id="smelter"]'), bar = smelter.locator('.schematic-built-bar');
  const share = () => bar.evaluate(n => n.style.getPropertyValue('--built-share'));
  await expect.poll(share).toBe('0');
  await expect(smelter.locator('.sr-only')).toHaveText('построено 0 из 4');
  await smelter.locator('.schematic-node-button').click();
  await graph.locator('.schematic-details').getByRole('spinbutton', { name: /^Построено зданий/ }).fill('2');
  await expect.poll(share).toBe('0.5');
  await expect(smelter.locator('.sr-only')).toHaveText('построено 2 из 4');
  await expect(graph.locator('.schematic-node[data-kind="product"] .schematic-built-bar')).toHaveCount(0);
  await chooseDetail(graph, 'Подробно');
  await expect.poll(share).toBe('0.5');
  await expect(smelter.locator('.sr-only')).toHaveCount(0);
});

test('Escape в списке связей панели не снимает цепочку', async ({ page }) => {
  await calculate(page, 'target', wideFactory());
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await graph.locator('.schematic-node[data-kind="building"]').filter({ has: page.locator('.schematic-recipe', { hasText: 'Железный прут' }) }).first().locator('.schematic-node-button').click();
  const details = graph.locator('.schematic-details');
  await details.getByRole('button', { name: 'Показать цепочку: Железный прут', exact: true }).click();
  await details.getByRole('combobox').focus();
  await page.keyboard.press('Escape');
  await expect(graph.locator('.schematic-chain [role="status"]')).toHaveText('Цепочка: Железный прут');
});
