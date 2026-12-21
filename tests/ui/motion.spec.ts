import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { largeOrder } from '../largeOrderFixture';

const order = () => { const plan = createDefaultPlan(catalog); plan.settings.objective = 'smooth-power'; plan.mode = 'target'; plan.targets[0].rate = 7.5; return plan; };
async function solve(page: Page) {
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, order());
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(board(page)).toBeVisible({ timeout: 60000 });
}
const board = (page: Page) => page.getByRole('region', { name: 'Табло результата', exact: true });
const markReady = (page: Page) => board(page).getByRole('button', { name: 'Отметить построенными', exact: true });
const animationNames = (page: Page, selector: string) => page.locator(selector).evaluateAll(list => list.map(e => getComputedStyle(e).animationName));
const energySection = (page: Page) => page.locator('.result-sections > details').filter({ has: page.getByRole('heading', { name: 'Энергия', exact: true }) });

async function holdQuickOrder(page: Page, check: (fill: ReturnType<Page['locator']>) => Promise<void>) {
  await page.goto('/');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/solver\.worker.*\.js/, async route => { await held; await route.continue().catch(() => {}); });
  try {
    await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
    const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
    await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
    const fill = quick.locator('.solve-progress-fill');
    await expect(fill).toBeAttached();
    await check(fill);
  } finally { release(); await page.unroute(/\/solver\.worker.*\.js/); }
}

test('обычный режим: после расчёта у панелей табло есть анимация появления', async ({ page }) => {
  await solve(page);
  const names = await animationNames(page, '.board-panel');
  expect(names).toHaveLength(6);
  for (const name of names) expect(name).not.toBe('none');
});

test('обычный режим: отметка заменяет содержимое «Дальше строим» с анимацией, кнопки действия остаются прежними', async ({ page }) => {
  await solve(page);
  const step = await page.locator('.board-next-step').elementHandle({ timeout: 5000 });
  const actions = await page.locator('.board-actions').elementHandle();
  await markReady(page).click();
  await expect(page.locator('.board-next')).toContainText('Плавильня');
  expect(await step!.evaluate(e => e.isConnected)).toBe(false);
  expect(await actions!.evaluate(e => e.isConnected)).toBe(true);
  expect(await animationNames(page, '.board-next-step')).not.toEqual(['none']);
});

test('фокус: после «Отметить построенными» с клавиатуры фокус остаётся на кнопке действия', async ({ page }) => {
  await solve(page);
  await markReady(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.board-next')).toContainText('Плавильня');
  await expect(page.locator('.board-built-count')).toContainText('1/ 14');
  await expect(markReady(page)).toBeFocused();
});

test('обычный режим: раскрытый раздел проявляется, содержимое доступно сразу', async ({ page }) => {
  await solve(page);
  const section = energySection(page);
  await section.locator('> summary').click();
  await expect(section.getByText('Консервативный пик физических машин')).toBeVisible();
  expect(await animationNames(page, '.result-sections > details[open] > .result-section-body')).not.toContain('none');
});

test('reducedMotion: отметка меняет «Дальше строим» и ячейку, document.getAnimations() пуст, панели непрозрачны', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await solve(page);
  await markReady(page).click();
  await expect(page.locator('.board-next')).toContainText('Плавильня');
  const built = page.locator('.board-cells i.is-built');
  await expect(built).toHaveCount(1);
  expect(await built.evaluate(cell => getComputedStyle(cell).backgroundColor)).toBe('rgb(130, 195, 157)');
  await energySection(page).locator('> summary').click();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  const opacities = await page.locator('.board-panel, .board-next-step, .result-section-body').evaluateAll(list => list.map(e => getComputedStyle(e).opacity));
  expect(opacities.length).toBeGreaterThan(5);
  for (const opacity of opacities) expect(opacity).toBe('1');
});

test('ход расчёта без номера варианта: бегущая полоса', async ({ page }) => {
  await holdQuickOrder(page, async fill => {
    expect(await fill.evaluate(e => getComputedStyle(e, '::after').animationName)).not.toBe('none');
  });
});

test('reducedMotion: ход расчёта без номера варианта — статичная видимая полоса', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdQuickOrder(page, async fill => {
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    const box = (await fill.boundingBox())!;
    expect(box.width).toBeGreaterThan(0);
    expect(await fill.evaluate(e => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  });
});

async function markSmelterOnSchematic(page: Page) {
  await solve(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await graph.getByRole('group', { name: 'Уровень карточек', exact: true }).getByRole('button', { name: 'Подробно', exact: true }).click();
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seenAnimations: string[] }).seenAnimations = seen;
    document.addEventListener('animationstart', e => seen.push(e.animationName), true);
  });
  const id = (await graph.locator('.schematic-node[data-progress="ready"]').first().getAttribute('data-node-id'))!;
  const node = graph.locator('.schematic-node').and(page.locator(`[data-node-id=${JSON.stringify(id)}]`));
  await expect(graph.locator('.schematic-node.built')).toHaveCount(0);
  await node.getByRole('checkbox').check();
  await expect(node).toHaveAttribute('data-progress', 'built');
  return node;
}

test('схема: при отметке узел проявляется анимацией и повторяет её после снятия и новой отметки', async ({ page }) => {
  const node = await markSmelterOnSchematic(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { seenAnimations: string[] }).seenAnimations)).toContain('schematic-built');
  await expect(node).not.toHaveClass(/just-built/);
  await node.getByRole('checkbox').uncheck();
  await node.getByRole('checkbox').check();
  await expect.poll(() => page.evaluate(() => (window as unknown as { seenAnimations: string[] }).seenAnimations.filter(n => n === 'schematic-built').length)).toBe(2);
});

test('reducedMotion: отметка узла на схеме не создаёт анимаций', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await markSmelterOnSchematic(page);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { seenAnimations: string[] }).seenAnimations)).toEqual([]);
});

const schematicOf = (page: Page) => page.getByRole('region', { name: 'Схема строительства', exact: true });
const motionBox = (page: Page) => schematicOf(page).getByRole('checkbox', { name: 'Движение потоков' });
const flowDots = (page: Page) => page.locator('.schematic-edges .flow-dot');
const flowLabels = (page: Page) => page.locator('.schematic-edges g.flow text');
async function openSchematic(page: Page) {
  await solve(page);
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(schematicOf(page).locator('.schematic-edges g.flow').first()).toBeAttached();
}
async function openLargeSchematic(page: Page) {
  test.setTimeout(120000);
  await page.addInitScript(value => localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)), largeOrder(catalog));
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await page.getByRole('region', { name: 'Рабочие планы', exact: true }).getByRole('button', { name: 'Открыть рабочий план' }).first().click({ timeout: 20000 });
  await expect(board(page)).toBeVisible({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(schematicOf(page).locator('.schematic-edges g.flow').first()).toBeAttached();
}

test('схема: на малом плане у точек потока есть анимация, подписи расхода остаются', async ({ page }) => {
  await openSchematic(page);
  await expect(motionBox(page)).toBeChecked();
  expect(await flowDots(page).count()).toBeGreaterThan(0);
  for (const name of await animationNames(page, '.schematic-edges .flow-dot')) expect(name).toBe('flow-run');
  expect(await flowLabels(page).count()).toBeGreaterThan(0);
});

test('схема: снятый флажок убирает точки, остаётся после перезагрузки, подписи на месте', async ({ page }) => {
  await openSchematic(page);
  const labels = await flowLabels(page).count();
  await motionBox(page).uncheck();
  await expect(flowDots(page)).toHaveCount(0);
  expect(await flowLabels(page).count()).toBe(labels);
  await page.reload();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(board(page)).toBeVisible({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(motionBox(page)).not.toBeChecked();
  await expect(flowDots(page)).toHaveCount(0);
  await motionBox(page).check();
  expect(await flowDots(page).count()).toBeGreaterThan(0);
});

test('reducedMotion: на схеме нет точек и анимаций, флажок недоступен с пояснением, подписи видны', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSchematic(page);
  await expect(flowDots(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(motionBox(page)).toBeDisabled();
  await expect(motionBox(page)).toHaveAccessibleDescription('выключено настройкой системы');
  expect(await flowLabels(page).count()).toBeGreaterThan(0);
});

test('большая фабрика: без выбора точек нет, после выбора узла — только на его связях, подписи видны', async ({ page }) => {
  await openLargeSchematic(page);
  const edges = schematicOf(page).locator('.schematic-edges g.flow');
  expect(await edges.count()).toBeGreaterThan(60);
  await expect(flowDots(page)).toHaveCount(0);
  expect(await flowLabels(page).count()).toBeGreaterThan(0);
  await schematicOf(page).locator('.schematic-node button').first().click();
  await expect.poll(() => flowDots(page).count()).toBeGreaterThan(0);
  const owners = await flowDots(page).evaluateAll(list => list.map(dot => dot.closest('g')!.classList.contains('dim')));
  expect(owners.every(dim => !dim)).toBe(true);
  expect(await flowLabels(page).count()).toBeGreaterThan(0);
});
