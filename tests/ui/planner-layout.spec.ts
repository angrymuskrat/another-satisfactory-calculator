import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace } from '../../packages/domain/worlds';

test('отдельные экраны сохраняют результат и состояние широкой схемы', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(nav.getByRole('button', { name: 'Цели и ограничения', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Заданный выпуск Выполнить производственный заказ' }).click();
  await page.getByRole('checkbox', { name: 'Подобрать компромиссы для заданного выпуска' }).uncheck();
  await page.getByRole('textbox', { name: 'Количество продукта 1', exact: true }).fill('7.5');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(nav.getByRole('button', { name: 'Результаты', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: 'Количество продукта 1', exact: true })).not.toBeVisible();
  await expect(page.locator('.results-heading')).toContainText('Допустимое приближение', { timeout: 30000 });
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true });
  await graph.locator('.schematic-node-button').first().click();
  const selected = await graph.locator('.schematic-node.selected').getAttribute('data-node-id');
  const width = (await graph.boundingBox())!.width;
  expect(width).toBeGreaterThan(1500);
  const viewport = graph.locator('.schematic-viewport');
  await viewport.hover(); await page.mouse.wheel(0, -100);
  await expect(graph.locator('.schematic-canvas')).not.toHaveAttribute('style', 'transform: scale(0.75);');
  await graph.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await graph.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await viewport.evaluate(el => el.scrollTo(150, 120));
  const pan = await viewport.evaluate(el => ({ x: el.scrollLeft, y: el.scrollTop }));
  expect(pan.x).toBeGreaterThan(0);
  const transform = await graph.locator('.schematic-canvas').getAttribute('style');
  await nav.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await expect(graph).not.toBeVisible();
  // Дождаться ResizeObserver скрытого полотна.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await nav.getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(graph).toBeVisible();
  expect(await graph.locator('.schematic-canvas').getAttribute('style')).toBe(transform);
  expect(await graph.locator('.schematic-node.selected').getAttribute('data-node-id')).toBe(selected);
  await expect.poll(() => viewport.evaluate(el => ({ x: el.scrollLeft, y: el.scrollTop }))).toEqual(pan);
  await page.screenshot({ path: 'output/playwright/planner-wide-1920.png', fullPage: true });
  await nav.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('textbox', { name: 'Количество продукта 1', exact: true }).fill('8');
  await nav.getByRole('button', { name: 'Результаты', exact: true }).click();
  await expect(page.locator('.results-heading')).toContainText('Требуется пересчёт');
  await expect(graph).toBeVisible();
  expect(await graph.locator('.schematic-canvas').getAttribute('style')).toBe(transform);
  expect(await graph.locator('.schematic-node.selected').getAttribute('data-node-id')).toBe(selected);
  await expect.poll(() => viewport.evaluate(el => ({ x: el.scrollLeft, y: el.scrollTop }))).toEqual(pan);
});

test('старый гостевой план удаляется один раз, мир и новые фабрики остаются', async ({ page }) => {
  const current = createDefaultPlan(catalog), old = structuredClone(current); old.settings.objective = 'power';
  const world = createWorld(catalog, 'Мир остаётся', 'world', current);
  const workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(old, 'old', world), createFactory(current, 'new', world)] };
  await page.addInitScript(({ old, workspace }) => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', 'yes');
    localStorage.setItem('ficsit-plan-v1', JSON.stringify(old));
    localStorage.setItem('ficsit-workspace-v1', JSON.stringify(workspace));
  }, { old, workspace });
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Старые планы' }).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.objective)).toBe('smooth-power');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-workspace-v1')!));
  expect(saved.worlds).toHaveLength(1); expect(saved.factories.map((f: { id: string }) => f.id)).toEqual(['new']);
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Новый заказ');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Новый заказ');
  await page.getByLabel('Файл плана JSON').setInputFiles({ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
  await expect(page.getByRole('status').filter({ hasText: 'прежнюю цель' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Новый заказ');
});

test('предпросмотр использует частоту технологий, проверки доступны в настройках', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Проверки расширения и перестройки', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Сравнить цели оптимизации', exact: true })).toHaveCount(0);
  await expect(page.getByText(/Проверить полезное расширение/)).toBeVisible();
  await page.getByRole('button', { name: 'Технологии', exact: true }).click();
  await page.getByRole('textbox', { name: 'Частота производства', exact: true }).fill('50');
  await page.getByRole('button', { name: 'Рецепты', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Частота предпросмотра рецептов' })).toHaveCount(0);
  await expect(page.getByText('Справочные показатели одной машины при 50%', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Сравнить выбранные рецепты/ })).toBeVisible();
});

test('расчёт можно отменить после смены экрана, тайм-аут и поздний worker не скрываются', async ({ page }) => {
  await page.goto('/');
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/solver\.worker.*\.js/, async route => { await pending; await route.continue().catch(() => {}); });
  try {
    await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
    await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
    await expect(page.locator('.solve-progress')).toHaveCount(1);
    await page.getByRole('button', { name: 'Отменить расчёт', exact: true }).click();
    await expect(page.locator('.solve-progress')).toHaveCount(0);
    await page.getByRole('button', { name: 'Результаты', exact: true }).click();
    await expect(page.getByText('Расчёт отменён. План не изменён.', { exact: true })).toBeVisible();
    release();
    await expect(page.locator('.result-board')).toHaveCount(0);
    await page.unroute(/\/solver\.worker.*\.js/);
    await page.clock.install();
    const timed = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/solver\.worker.*\.js/, async route => { await timed; await route.continue().catch(() => {}); });
    await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Отменить расчёт', exact: true })).toBeVisible();
    await page.clock.fastForward(30_001);
    await expect(page.getByText(/Расчёт остановлен по времени/)).toBeVisible();
    await expect(page.locator('.solve-progress')).toHaveCount(0);
    await expect(page.locator('.result-board')).toHaveCount(0);
  } finally { release(); await page.unroute(/\/solver\.worker.*\.js/); }
});

for (const width of [390, 1440]) test(`рамки полей прилегают к контуру, ширина ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Заданный выпуск Выполнить производственный заказ' }).click();
  const number = page.getByRole('textbox', { name: 'Количество продукта 1', exact: true });
  await number.focus();
  expect(await number.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none');
  expect(await number.locator('..').evaluate(el => getComputedStyle(el).boxShadow)).not.toBe('none');
  await page.screenshot({ path: `output/playwright/planner-focus-${width}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await number.fill('-2');
  await expect(number).toHaveAttribute('aria-invalid', 'true');
  await number.press('Tab');
  await expect(number).not.toHaveAttribute('aria-invalid', 'true');
});

test('«Рецепты» 1440×900: иконки ниже экрана не запрашиваются до прокрутки', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const requested = new Set<string>();
  page.on('request', request => { const { pathname } = new URL(request.url()); if (pathname.startsWith('/icons/')) requested.add(pathname); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Рецепты', exact: true }).click();
  await page.getByLabel('Сортировка рецептов', { exact: true }).selectOption('name');
  const cards = page.locator('.recipe-card');
  await expect(cards.first()).toBeVisible();
  await expect.poll(() => cards.first().locator('img').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

  const dom = await page.evaluate(() => {
    const icons = [...document.querySelectorAll<HTMLImageElement>('.recipe-card img')].map(img => ({ src: new URL(img.src).pathname, top: img.getBoundingClientRect().top + scrollY }));
    const near = new Set(icons.filter(icon => icon.top < innerHeight + 3000).map(icon => icon.src));
    const last = [...document.querySelectorAll('.recipe-card')].at(-1)!;
    const far = [...last.querySelectorAll('img')].map(img => new URL(img.src).pathname).filter(src => !near.has(src));
    return { all: new Set(icons.map(icon => icon.src)).size, far };
  });
  expect(dom.far.length, 'у последней карточки есть иконка, которой нет выше').toBeGreaterThan(0);
  expect(requested.size, 'запрошена только часть иконок каталога').toBeLessThan(dom.all);
  for (const src of dom.far) expect(requested.has(src), `${src} запрошена до прокрутки`).toBe(false);

  await cards.last().scrollIntoViewIfNeeded();
  const image = cards.last().locator(`img[src="${dom.far[0]}"]`).first();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(requested.has(dom.far[0])).toBe(true);
});

test('без crypto.randomUUID (http не на localhost) расчёт и новый источник работают', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(Crypto.prototype, 'randomUUID', { value: undefined, configurable: true }); });
  await page.goto('/');
  expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe('undefined');
  const sources = page.locator('.source-list > .source-card');
  const before = await sources.count();
  await page.getByRole('button', { name: 'Добавить источник', exact: true }).click();
  await expect(sources).toHaveCount(before + 1);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30000 });
});

test('«Цели» 1920: секции идут одной колонкой в порядке задача, партия, ресурсы; справка раскрывается по запросу', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  const sections = page.locator('.planner-settings > .planner-inputs > *');
  await expect(sections.first()).toBeVisible();
  const boxes = await sections.evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return { className: node.className, x: box.x, y: box.y, width: box.width };
  }));
  expect(boxes.slice(0, 3).map(box => box.className)).toEqual([
    expect.stringContaining('mode-panel'),
    expect.stringContaining('batch-panel'),
    expect.stringContaining('planner-resources'),
  ]);
  for (const [index, box] of boxes.entries()) {
    expect(box.x).toBeCloseTo(boxes[0]!.x, 0);
    if (index > 0) expect(box.y).toBeGreaterThan(boxes[index - 1]!.y);
    expect(box.width).toBeLessThanOrEqual(960);
  }

  const batch = page.locator('.batch-panel');
  const hint = batch.getByText('Задайте количество, запас и срок', { exact: false });
  await expect(hint).toBeHidden();
  await batch.getByText('Как это работает', { exact: true }).click();
  await expect(hint).toBeVisible();
});

test('предупреждения о введённых данных видны без раскрытия справки', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить продукт', exact: true }).click();
  await page.getByLabel('Минимум продукта 2', { exact: true }).fill('5');
  await page.getByLabel('Без максимума продукта 2', { exact: true }).uncheck();
  await page.getByLabel('Максимум продукта 2', { exact: true }).fill('2');
  await expect(page.getByRole('alert').filter({ hasText: 'Минимум превышает максимум' })).toBeVisible();

  await page.getByLabel('Тип источника 1', { exact: true }).selectOption('flow');
  await page.getByLabel('Лимит ресурса 1', { exact: true }).fill('0');
  await expect(page.getByText('Ресурс запрещён этим источником.', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Заданный выпуск Выполнить производственный заказ' }).click();
  await page.getByRole('textbox', { name: 'Количество продукта 2', exact: true }).fill('1');
  await expect(page.getByText('Заказ вне границ продукта', { exact: false })).toBeVisible();
  await expect(page.locator('details.field-help[open]')).toHaveCount(0);
});

test('«Цели» 390: одна колонка без горизонтальной прокрутки', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.planner-settings .mode-panel')).toBeVisible();
  for (const help of await page.locator('details.field-help > summary:visible').all()) await help.click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
