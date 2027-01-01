import { catalog } from './catalog';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace } from '../../packages/domain/worlds';
import { chooseMaximum, variantContainer } from './chooseVariant';
import { openSection } from './sections';
import { REPORT_CACHE_KEY } from '../../apps/web/src/reportCache';

const plan = createDefaultPlan(catalog);
plan.mode = 'target';
plan.targets[0].rate = 10;
const seed = (page: Page, value = plan) => page.addInitScript(value => {
  if (!localStorage.getItem('seeded')) { localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); localStorage.setItem('seeded', '1'); }
}, value);
const twoVariants = createDefaultPlan(catalog);
twoVariants.targets = [{ itemId: 'modular-frame', rate: 1, weight: 1, scale: 1 }];
twoVariants.sources = ['iron-ore', 'copper-ore'].map((itemId, index) => ({ id: itemId, itemId, kind: 'flow', limit: index ? 60 : 120, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }));
twoVariants.settings.enabledRecipeIds = ['iron-ingot', 'copper-ingot', 'iron-plate', 'iron-rod', 'wire', 'screw', 'reinforced-iron-plate', 'modular-frame', 'alt-modular-frame2', 'alt-stitched-iron-plate', 'alt-screw', 'alt-iron-wire', 'alt-bolted-iron-plate'];
twoVariants.settings.beltId = 'belt2';

interface Watch { started: number; live: number; solving: number; overlaps: number; most: number }
/** `live` counts analysis workers, `overlaps` only those started while a solver worker was alive: a solver started over a running evaluation is not counted. */
async function watchWorkers(page: Page) {
  await page.addInitScript(() => {
    const Original = window.Worker;
    const watch = { started: 0, live: 0, solving: 0, overlaps: 0, most: 0 };
    (window as unknown as { workerWatch: Watch }).workerWatch = watch;
    window.Worker = class extends Original {
      kind: 'live' | 'solving' | null;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.kind = String(url).includes('analysis.worker') ? 'live' : String(url).includes('solver.worker') ? 'solving' : null;
        if (!this.kind) return;
        watch[this.kind]++;
        if (this.kind === 'live') watch.started++;
        watch.most = Math.max(watch.most, watch.live);
        if (this.kind === 'live' && watch.solving) watch.overlaps++;
      }
      terminate() {
        if (this.kind) watch[this.kind]--;
        this.kind = null;
        super.terminate();
      }
    };
  });
}
const workers = (page: Page) => page.evaluate(() => (window as unknown as { workerWatch: Watch }).workerWatch);
/** Evaluation workers load only after `open`, so the running state lasts as long as the test needs. */
async function holdEvaluation(page: Page) {
  let open = () => {};
  const gate = new Promise<void>(resolve => { open = resolve; });
  await page.route(/analysis\.worker/, async route => { await gate; await route.continue().catch(() => {}); });
  return () => open();
}
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const calculateButton = (page: Page) => page.getByRole('button', { name: 'Рассчитать', exact: true });
const allowButtons = (page: Page) => page.locator('[data-section="alternates"]').getByRole('button', { name: 'Разрешить в плане', exact: true });

test('веса по редкости карты по умолчанию и переключение наборов', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.locator(':not(.field-help) > summary').filter({ hasText: 'Энергия и ограничения' }).click();
  await page.locator(':not(.field-help) > summary').filter({ hasText: 'Веса первичного сырья' }).click();
  const uranium = page.getByLabel('Вес сырья Уран', { exact: true });
  await expect(uranium).toHaveValue('43.857');
  await expect(page.getByText('запас карты 2 100 шт/мин')).toBeVisible();
  await page.getByRole('button', { name: 'Все равны 1', exact: true }).click();
  await expect(uranium).toHaveValue('1');
  await page.getByRole('button', { name: 'По редкости карты', exact: true }).click();
  await expect(uranium).toHaveValue('43.857');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.resourceWeights.uranium)).toBe(43.857);
});

test('третья карточка и рейтинг альтернатив с разрешением рецепта', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const resources = variantContainer(page, 'Экономия редкого сырья');
  await expect(resources.or(page.getByText('Все режимы дали одинаковый план', { exact: false })).or(page.getByText('«Экономия редкого сырья» совпадает', { exact: false })).first()).toBeVisible({ timeout: 30000 });
  await chooseMaximum(page);
  const ranking = await openSection(page, 'Что дадут альтернативы');
  await expect(ranking.getByRole('button', { name: /Проверить/ })).toHaveCount(0);
  const screw = ranking.getByRole('row').filter({ hasText: 'Альт.: литой винт' });
  await expect(screw).toContainText('Дешевле по порядку целей', { timeout: 60000 });
  await expect(ranking.getByRole('rowgroup').filter({ hasText: 'Альт.: литой винт' }).getByRole('button', { name: 'Винты', exact: true })).toBeVisible();
  await page.screenshot({ path: 'output/playwright/alternates-ranking.png', fullPage: true });
  await screw.getByRole('button', { name: 'Разрешить в плане', exact: true }).click();
  await expect(page.locator('.status-badge').filter({ hasText: 'Требуется пересчёт' })).toBeVisible();
  await expect(page.locator('.stale-notice')).toContainText('Изменено: рецепты (включено 1).');
  await expect(screw).toBeVisible();
  await expect(screw.getByRole('button', { name: 'Разрешён', exact: true })).toBeDisabled();
  for (const allow of await ranking.getByRole('button', { name: 'Разрешить в плане', exact: true }).all()) await expect(allow).toBeDisabled();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.enabledRecipeIds.includes('alt-screw'))).toBe(true);
});

test('правка плана во время оценки: отчёт прежнего плана без разрешений, после пересчёта — новый', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page);
  await watchWorkers(page);
  const release = await holdEvaluation(page);
  await page.goto('/');
  await calculateButton(page).click();
  await chooseMaximum(page);
  await expect.poll(async () => (await workers(page)).live, { timeout: 30000 }).toBe(1);
  await expect(page.getByText('Проверяем альтернативы…').first()).toBeHidden();
  const ranking = await openSection(page, 'Что дадут альтернативы');
  await expect(ranking.getByRole('button', { name: 'Отменить', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Название плана' }).fill('Другой');
  await nav(page, 'Рецепты');
  await page.getByLabel('Поиск рецептов', { exact: true }).fill('стальной прут');
  await page.getByRole('checkbox', { name: 'Включить рецепт Альт.: стальной прут', exact: true }).check({ force: true });
  await nav(page, 'Результаты');
  await expect(page.locator('.stale-notice')).toBeVisible();
  release();
  await expect(ranking.getByRole('table')).toBeVisible({ timeout: 60000 });
  const enabledMeanwhile = ranking.getByRole('rowheader', { name: 'Альт.: стальной прут', exact: true });
  await expect(enabledMeanwhile).toBeVisible();
  expect(await allowButtons(page).count()).toBeGreaterThan(0);
  for (const allow of await allowButtons(page).all()) await expect(allow).toBeDisabled();
  expect((await workers(page)).started).toBe(1);
  await calculateButton(page).click();
  await chooseMaximum(page);
  await expect(allowButtons(page).first()).toBeEnabled({ timeout: 60000 });
  await expect(enabledMeanwhile).toHaveCount(0);
  expect(await workers(page)).toMatchObject({ started: 2, live: 0, overlaps: 0, most: 1 });
});

test('второй вариант оценивается один раз, возврат к первому берёт готовый отчёт', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page, twoVariants);
  await watchWorkers(page);
  await page.goto('/');
  await calculateButton(page).click();
  const shown = page.getByRole('group', { name: 'Показанный вариант', exact: true });
  const variant = (name: string) => shown.getByRole('button', { name, exact: true });
  await expect(variant('Максимальный выпуск')).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  const table = page.locator('[data-section="alternates"] table');
  await openSection(page, 'Что дадут альтернативы');
  await expect(table).toBeVisible({ timeout: 60000 });
  const first = await table.innerText();
  await variant('Экономия энергии').click();
  await expect(table).toHaveCount(0);
  await expect(table).toBeVisible({ timeout: 60000 });
  await variant('Максимальный выпуск').click();
  await expect(table).toHaveText(first, { useInnerText: true });
  await variant('Экономия энергии').click();
  await expect(table).toBeVisible();
  expect(await workers(page)).toMatchObject({ started: 2, live: 0, overlaps: 0, most: 1 });
});

test('«Отменить» держится до следующего расчёта и при смене варианта, «Повторить» запускает оценку', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page, twoVariants);
  await watchWorkers(page);
  await holdEvaluation(page);
  await page.goto('/');
  await calculateButton(page).click();
  const shown = page.getByRole('group', { name: 'Показанный вариант', exact: true });
  await expect(shown).toBeVisible({ timeout: 30000 });
  const ranking = await openSection(page, 'Что дадут альтернативы');
  const cancel = ranking.getByRole('button', { name: 'Отменить', exact: true }), retry = ranking.getByRole('button', { name: 'Повторить', exact: true });
  await cancel.click();
  await expect(ranking.getByRole('alert')).toHaveText('Анализ отменён.');
  expect(await workers(page)).toMatchObject({ started: 1, live: 0 });
  await shown.getByRole('button', { name: 'Экономия энергии', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Экономия энергии', exact: true })).toBeVisible();
  await expect(retry).toBeVisible();
  expect(await workers(page)).toMatchObject({ started: 1, live: 0 });
  await retry.click();
  await expect(cancel).toBeVisible();
  expect(await workers(page)).toMatchObject({ started: 2, live: 1 });
  await cancel.click();
  await expect(retry).toBeVisible();
  await calculateButton(page).click();
  await expect(shown).toBeVisible({ timeout: 30000 });
  await expect(cancel).toBeVisible({ timeout: 30000 });
  expect(await workers(page)).toMatchObject({ started: 3, live: 1, overlaps: 0, most: 1 });
});

test('прерванный повтор оставляет неполный рейтинг; кнопка, исчезнув с полным отчётом, отдаёт фокус заголовку раздела', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page);
  await page.route(/analysis\.worker/, async route => {
    const response = await route.fetch();
    const partial = 'const __post = self.postMessage.bind(self); self.postMessage = data => __post(data.report ? { ...data, report: { ...data.report, complete: false } } : data);\n';
    await route.fulfill({ response, body: partial + await response.text() });
  });
  await page.goto('/');
  await calculateButton(page).click();
  await chooseMaximum(page);
  const ranking = await openSection(page, 'Что дадут альтернативы');
  const cancel = ranking.getByRole('button', { name: 'Отменить', exact: true }), retry = ranking.getByRole('button', { name: 'Повторить', exact: true });
  await expect(retry).toBeVisible({ timeout: 60000 });
  const rows = await ranking.locator('tbody th[scope="row"]').allInnerTexts();
  expect(rows.length).toBeGreaterThan(0);
  await page.unroute(/analysis\.worker/);
  const release = await holdEvaluation(page);
  await retry.click();
  await cancel.click();
  await expect(retry).toBeVisible();
  expect(await ranking.locator('tbody th[scope="row"]').allInnerTexts()).toEqual(rows);
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(cancel).toBeFocused();
  release();
  await expect(ranking.getByRole('table')).toBeVisible({ timeout: 60000 });
  await expect(retry).toHaveCount(0);
  await expect(ranking.locator('> summary')).toBeFocused();
});

test('отмена оценки в одной фабрике не отменяет её в другой; отмены в обеих держатся и при расчёте соседней', async ({ page }) => {
  test.setTimeout(150000);
  const withAlternate = structuredClone(plan);
  withAlternate.settings.enabledRecipeIds.push('alt-screw');
  await seed(page, withAlternate);
  await holdEvaluation(page);
  // Мир открывает альтернативу, а в обеих фабриках она выключена: её и оценивает анализ.
  const world = createWorld(catalog, 'Общий мир', 'shared', withAlternate);
  await page.addInitScript(json => {
    if (localStorage.getItem('ficsit-workspace-v1')) return;
    localStorage.setItem('ficsit-workspace-v1', json);
    localStorage.setItem('planovy-otdel:active-factory:v1', JSON.stringify({ owner: null, factoryId: 'second' }));
  },
    JSON.stringify({ ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(plan, 'first', world), createFactory(plan, 'second', world)] }));
  await page.goto('/');
  const openFactory = async (index: number) => {
    await nav(page, 'Миры и фабрики');
    await expect(page.locator('.factory-row').nth(index)).toBeVisible();
    const open = page.locator('.factory-row').nth(index).getByRole('button', { name: /^Открыть / });
    if (await open.count()) await open.click();
    await expect(page.locator('.factory-row').nth(index).getByRole('button', { name: /^К расчёту/ })).toBeVisible();
    await nav(page, 'Результаты');
  };
  for (const index of [1, 0]) {
    await openFactory(index);
    await calculateButton(page).click();
    await chooseMaximum(page);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{"entries":[]}').entries.filter((entry: { accepted?: unknown }) => entry.accepted).length, REPORT_CACHE_KEY), { timeout: 60000 }).toBe(index ? 1 : 2);
  }
  const ranking = await openSection(page, 'Что дадут альтернативы');
  await ranking.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(ranking.getByRole('alert')).toHaveText('Анализ отменён.');
  await openFactory(1);
  await expect(page.locator('p.hint', { hasText: 'Отчёт восстановлен из браузера' })).toBeVisible();
  const other = await openSection(page, 'Что дадут альтернативы');
  await expect(other.getByRole('button', { name: 'Отменить', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(other.getByRole('alert')).toHaveCount(0);
  await other.getByRole('button', { name: 'Отменить', exact: true }).click();
  await openFactory(0);
  await expect(page.locator('p.hint', { hasText: 'Отчёт восстановлен из браузера' })).toBeVisible();
  await expect((await openSection(page, 'Что дадут альтернативы')).getByRole('alert')).toHaveText('Анализ отменён.');

  await openFactory(1);
  await page.route(/solver\.worker/, async route => { await new Promise(resolve => setTimeout(resolve, 10000)); await route.continue().catch(() => {}); });
  await calculateButton(page).click();
  await expect(calculateButton(page)).toHaveCount(0);
  await openFactory(0);
  await expect(page.locator('p.hint', { hasText: 'Отчёт восстановлен из браузера' })).toBeVisible();
  await expect((await openSection(page, 'Что дадут альтернативы')).getByRole('alert')).toHaveText('Анализ отменён.');
});

test('быстрый заказ сам оценку не запускает, а начатую прерывает на время своего расчёта', async ({ page }) => {
  await seed(page);
  await watchWorkers(page);
  await holdEvaluation(page);
  await page.goto('/');
  const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
  const order = async () => {
    await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
    await expect(quick.getByRole('region', { name: 'Результат заказа' }).getByRole('heading', { name: 'Первый производственный блок' })).toBeVisible({ timeout: 30000 });
  };
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  await order();
  expect((await workers(page)).started).toBe(0);
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  await calculateButton(page).click();
  await chooseMaximum(page);
  await expect.poll(async () => (await workers(page)).live, { timeout: 30000 }).toBe(1);
  await nav(page, 'Цели и ограничения');
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  await quick.getByRole('textbox', { name: 'Выпуск в минуту' }).fill('7');
  await page.route(/solver\.worker/, async route => { await new Promise(resolve => setTimeout(resolve, 1500)); await route.continue(); });
  const ordered = order();
  await expect.poll(() => workers(page)).toMatchObject({ solving: 1, live: 0 });
  await ordered;
  await expect.poll(async () => (await workers(page)).live, { timeout: 30000 }).toBe(1);
  expect(await workers(page)).toMatchObject({ started: 2, solving: 0, overlaps: 0, most: 1 });
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  await calculateButton(page).click();
  await expect.poll(() => workers(page)).toMatchObject({ solving: 1, live: 0 });
});

test('открытая ссылка на заказ прерывает оценку личного плана, возврат её начинает заново; готовый отчёт переживает просмотр ссылки', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page);
  await watchWorkers(page);
  const release = await holdEvaluation(page);
  await page.goto('/');
  await calculateButton(page).click();
  await chooseMaximum(page);
  await expect.poll(async () => (await workers(page)).live, { timeout: 30000 }).toBe(1);
  const visitLink = async () => {
    await page.evaluate(() => { location.hash = '#order=1.gz.bad'; });
    const back = page.getByRole('button', { name: 'Вернуться к своей фабрике', exact: true });
    await expect(back).toBeVisible();
    await expect.poll(async () => (await workers(page)).live).toBe(0);
    await back.click();
    await expect(calculateButton(page)).toBeVisible();
  };
  await visitLink();
  await expect.poll(async () => (await workers(page)).live, { timeout: 30000 }).toBe(1);
  release();
  await expect(page.locator('[data-section="alternates"] table')).toBeAttached({ timeout: 60000 });
  await visitLink();
  await expect(page.locator('[data-section="alternates"] table')).toBeAttached();
  expect(await workers(page)).toMatchObject({ started: 2, live: 0, overlaps: 0, most: 1 });
});

test('точки обзора Парето с одним планом и разными цепочками получают каждая свой отчёт, в том числе при смене точки во время оценки', async ({ page }) => {
  test.setTimeout(150000);
  const pareto = createDefaultPlan(catalog);
  pareto.mode = 'target';
  pareto.settings.pareto = true;
  pareto.targets = [{ itemId: 'wire', rate: 30, weight: 1, scale: 1 }];
  pareto.settings.enabledRecipeIds = ['iron-ingot', 'copper-ingot', 'wire', 'alt-iron-wire'];
  pareto.sources = ['iron-ore', 'copper-ore', 'water'].map(itemId => ({ id: itemId, itemId, kind: 'flow', limit: 100, count: 1, purity: 1, minerId: '', clock: 100 }));
  await seed(page, pareto);
  await watchWorkers(page);
  const release = await holdEvaluation(page);
  await page.goto('/');
  await calculateButton(page).click();
  const points = page.getByRole('button', { name: /^Использовать:/ });
  await expect(points.first()).toBeEnabled({ timeout: 65000 });
  await expect(calculateButton(page)).toBeVisible({ timeout: 65000 });
  expect(await points.count()).toBeGreaterThan(1);
  const section = page.locator('[data-section="alternates"]');
  const back = () => page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click();
  const names = async () => {
    await expect(section.locator('table')).toBeVisible({ timeout: 60000 });
    const rows = await section.locator('tbody th[scope="row"]').allInnerTexts();
    expect(rows.length).toBe(Number(await section.locator('.count-badge').innerText()));
    return rows.sort();
  };
  await points.first().click();
  await openSection(page, 'Что дадут альтернативы');
  await expect.poll(() => workers(page)).toMatchObject({ started: 1, live: 1 });
  await back();
  await points.last().click();
  await expect.poll(() => workers(page)).toMatchObject({ started: 2, live: 1 });
  release();
  const last = await names();
  await back();
  await points.first().click();
  const first = await names();
  expect(first).not.toEqual(last);
  await back();
  await points.last().click();
  expect(await names()).toEqual(last);
  expect(await workers(page)).toMatchObject({ started: 3, live: 0, overlaps: 0, most: 1 });
});

test('сбой оценки не повторяется сам ни при смене варианта, ни после быстрого заказа', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page, twoVariants);
  await watchWorkers(page);
  await page.route(/analysis\.worker/, route => route.abort());
  await page.goto('/');
  await calculateButton(page).click();
  const shown = page.getByRole('group', { name: 'Показанный вариант', exact: true });
  const variant = (name: string) => shown.getByRole('button', { name, exact: true });
  await expect(variant('Максимальный выпуск')).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  const ranking = await openSection(page, 'Что дадут альтернативы');
  const retry = ranking.getByRole('button', { name: 'Повторить', exact: true });
  await expect(ranking.getByRole('alert')).toBeVisible({ timeout: 30000 });
  await variant('Экономия энергии').click();
  await expect.poll(() => workers(page)).toMatchObject({ started: 2, live: 0 });
  await expect(retry).toBeVisible();
  await variant('Максимальный выпуск').click();
  await expect(retry).toBeVisible();
  await nav(page, 'Цели и ограничения');
  await page.getByRole('button', { name: 'Рассчитать по продукту' }).click();
  const quick = page.getByRole('region', { name: 'Рассчитать по продукту' });
  await quick.getByRole('button', { name: 'Рассчитать заказ' }).click();
  await expect(quick.getByRole('region', { name: 'Результат заказа' }).getByRole('heading', { name: 'Первый производственный блок' })).toBeVisible({ timeout: 30000 });
  await nav(page, 'Результаты');
  await expect(retry).toBeVisible();
  expect((await workers(page)).started).toBe(2);
  await retry.click();
  await expect.poll(() => workers(page)).toMatchObject({ started: 3, live: 0 });
  await calculateButton(page).click();
  await expect.poll(async () => (await workers(page)).started, { timeout: 30000 }).toBe(4);
});

const alternatesLink = (scope: Page | Locator) => scope.getByRole('button', { name: /^Альтернативы: Винты · \d+$/ });
const recipeCard = (page: Page, name: string) => page.getByRole('region', { name: 'Рецепт', exact: true }).locator('.recipe-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
async function evaluated(page: Page) {
  await expect(page.locator('[data-section="alternates"] table')).toBeAttached({ timeout: 60000 });
}

test('из узла схемы на страницу винта: вывод и числа те же, что в таблице; включение делает расчёт прежним', async ({ page }) => {
  test.setTimeout(120000);
  await seed(page);
  await page.goto('/');
  await calculateButton(page).click();
  await chooseMaximum(page);
  await evaluated(page);
  const ranking = await openSection(page, 'Что дадут альтернативы');
  const cells = await ranking.getByRole('row').filter({ hasText: 'Альт.: литой винт' }).getByRole('cell').allInnerTexts();
  const [verdict, , machines, power, weighted] = cells;
  const rows = await ranking.locator('tbody').filter({ has: page.getByRole('button', { name: 'Винты', exact: true }) }).locator('th[scope="row"]').count();
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await page.locator('.schematic-node-button').filter({ hasText: 'Винты' }).first().click();
  const link = alternatesLink(page.locator('.schematic-details'));
  await expect(link).toHaveText(`Альтернативы: Винты · ${rows}`);
  await expect(page.locator(':is(label, summary, button) .alternates-link, .schematic-node .alternates-link')).toHaveCount(0);
  await link.click();
  await expect(page).toHaveURL(/item=screw$/);
  const effect = recipeCard(page, 'Альт.: литой винт').locator('.recipe-effect');
  const numbers = `${verdict} · машины ${machines}, мощность ${power} МВт, взвешенное сырьё ${weighted}`;
  await expect(effect).toHaveText(`${numbers} · к повторному решению рассчитанного плана`);
  await expect(recipeCard(page, 'Винты').locator('.recipe-effect')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Включить рецепт Альт.: литой винт', exact: true }).check({ force: true });
  await expect(effect).toHaveText(`${numbers} · по прежнему расчёту`);
  await page.goBack();
  await expect(page.locator('.status-badge').filter({ hasText: 'Требуется пересчёт' })).toBeVisible();
  await expect(link).toBeFocused();
});

test('оценка закончилась на странице предмета: «Назад» возвращает фокус на ссылку шага', async ({ page }) => {
  test.setTimeout(120000);
  await seed(page);
  const release = await holdEvaluation(page);
  await page.goto('/');
  await calculateButton(page).click();
  await chooseMaximum(page);
  const ranking = await openSection(page, 'Что дадут альтернативы');
  await expect(ranking.getByRole('button', { name: 'Отменить', exact: true })).toBeVisible({ timeout: 30000 });
  const link = page.locator('.production-step').getByRole('button', { name: 'Винты', exact: true }).first();
  await link.click();
  const effect = recipeCard(page, 'Альт.: литой винт').locator('.recipe-effect');
  await expect(effect).toHaveText('Оцениваем…');
  release();
  await expect(effect).toContainText('к повторному решению', { timeout: 60000 });
  await page.goBack();
  await expect(ranking.getByRole('button', { name: 'Винты', exact: true })).toBeVisible();
  await expect(link).toBeFocused();
});

test('ссылки инструкции появляются после оценки и не сдвигают шаги; отменённая оценка чисел не показывает', async ({ page }) => {
  test.setTimeout(150000);
  await seed(page);
  const release = await holdEvaluation(page);
  await page.goto('/?screen=recipes&item=screw');
  await expect(page.locator('.recipe-card').first()).toBeVisible();
  await expect(page.locator('.recipe-effect')).toHaveCount(0);
  await nav(page, 'Цели и ограничения');
  await calculateButton(page).click();
  await chooseMaximum(page);
  const ranking = await openSection(page, 'Что дадут альтернативы');
  const effect = recipeCard(page, 'Альт.: литой винт').locator('.recipe-effect');
  const openScrew = () => page.locator('.production-step').getByRole('button', { name: 'Винты', exact: true }).first().click();
  await expect(ranking.getByRole('button', { name: 'Отменить', exact: true })).toBeVisible({ timeout: 30000 });
  await openScrew();
  await expect(effect).toHaveText('Оцениваем…');
  await page.goBack();
  await ranking.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(page.locator('.alternates-link')).toHaveCount(0);
  await openScrew();
  await expect(effect).toHaveText('Оценка не завершена: польза не установлена');
  await page.goBack();
  const steps = page.locator('.production-step');
  const tops = () => steps.evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top - nodes[0].getBoundingClientRect().top)));
  const before = await tops();
  await ranking.getByRole('button', { name: 'Повторить', exact: true }).click();
  release();
  await evaluated(page);
  await expect(alternatesLink(steps.filter({ has: page.locator('summary').filter({ hasText: 'Винты' }) }).first())).toBeVisible();
  expect(await tops()).toEqual(before);
});

test('390 px: таблица по продуктам и страница предмета не шире экрана, группа названа и после прокрутки таблицы', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await page.goto('/');
  await calculateButton(page).click();
  await chooseMaximum(page);
  await evaluated(page);
  const ranking = await openSection(page, 'Что дадут альтернативы');
  const product = ranking.getByRole('button', { name: 'Винты', exact: true });
  await expect(product).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  const table = ranking.locator('.table-scroll');
  expect(await table.evaluate(node => { node.scrollLeft = node.scrollWidth; return node.scrollLeft; })).toBeGreaterThan(0);
  const [frame, name] = [(await table.boundingBox())!, (await product.boundingBox())!];
  expect(name.x).toBeGreaterThanOrEqual(frame.x);
  expect(name.x + name.width).toBeLessThanOrEqual(frame.x + frame.width);
  await product.click();
  await expect(page.locator('.recipe-effect').first()).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});
