import { catalog } from './catalog';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createFactory, createWorld, emptyWorkspace, type Workspace, type World } from '../../packages/domain/worlds';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';

const WORKSPACE = 'ficsit-workspace-v1', ACTIVE = 'planovy-otdel:active-factory:v1';
const workspace = (page: Page): Promise<Workspace> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), WORKSPACE);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, name: string) => page.locator('.factory-row').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) });
const card = (page: Page, name: string) => page.locator('.world-card').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) });
const named = (name: string, patch: Partial<Plan> = {}): Plan => ({ ...createDefaultPlan(catalog), mode: 'target', name, ...patch });
async function openWorlds(page: Page) {
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Миры и фабрики', exact: true }).click();
  await expect(page.locator('.worlds-view')).toBeVisible();
}
/** Начальные данные кладутся один раз: перезагрузка и вторая вкладка видят то, что записало приложение. */
async function seed(page: Page, data: Workspace, open: string | null = null) {
  await page.addInitScript(({ values }) => {
    if (localStorage.getItem('test-seeded')) return;
    localStorage.setItem('test-seeded', '1');
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, { values: { [WORKSPACE]: JSON.stringify(data), [ACTIVE]: JSON.stringify({ owner: null, factoryId: open }) } });
}
const main = createWorld(catalog, 'Основной мир', 'main', named('Основа'));
const narrow: World = { ...createWorld(catalog, 'Кооператив', 'coop'), unlockedRecipeIds: main.unlockedRecipeIds.slice(0, 5), unlockedBuildingIds: ['constructor', 'miner-mk2'] };
const twoWorlds = (): Workspace => ({ ...emptyWorkspace(catalog.version), worlds: [main, narrow],
  factories: [createFactory(named('Сталь'), 'steel', main), createFactory(named('Моторы'), 'motors', main)] });
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

test('реальные HUB/MAM, дочерние схемы и частично выбранный уровень попадают только в черновик', async ({ page }) => {
  await page.goto('/'); await openWorlds(page);
  await page.getByRole('textbox', { name: 'Название мира', exact: true }).fill('Прогресс');
  await button(page, 'Создать мир').click();
  await button(page, 'Изменить прогресс Прогресс').click();
  await page.getByText('HUB / MAM / другие схемы', { exact: true }).click();
  await page.getByText('Подготовить прогресс HUB по уровню', { exact: true }).click();
  await page.getByLabel('Уровень HUB', { exact: true }).selectOption('1');
  await button(page, 'Подготовить список до уровня 1').click();
  const omitted = catalog.unlocks!.find(u => u.id === 'Schematic_1-1_C')!;
  await page.getByRole('checkbox', { name: `${omitted.name} · уровень 1`, exact: true }).uncheck();
  await button(page, 'Добавить выбранные этапы в черновик').click();
  await page.getByText('HUB: отдельные этапы', { exact: true }).click();
  const oil = catalog.unlocks!.find(u => u.id === 'Schematic_5-1_C')!;
  await page.locator('article').filter({ has: page.getByRole('heading', { name: oil.name, exact: true }) }).getByRole('button', { name: 'Добавить открытия', exact: true }).click();
  await page.getByText('MAM: отдельные исследования', { exact: true }).click();
  const overclock = catalog.unlocks!.find(u => u.id === 'Research_PowerSlugs_2_C')!;
  await page.locator('article').filter({ has: page.getByRole('heading', { name: overclock.name, exact: true }) }).getByRole('button', { name: 'Добавить открытия', exact: true }).click();
  expect((await workspace(page)).worlds[0].unlockedMilestoneIds).toEqual([]);
  await button(page, 'Просмотреть изменения мира').click();
  await expect(page.getByRole('region', { name: 'Просмотр изменений мира' })).toContainText('В мире нет фабрик.');
  await button(page, 'Сохранить прогресс мира').click();
  await expect.poll(async () => (await workspace(page)).worlds[0].revision).toBe(2);
  await expect(page.getByRole('heading', { level: 2, name: 'Прогресс', exact: true })).toBeFocused();
  const saved = (await workspace(page)).worlds[0];
  expect(saved.unlockedMilestoneIds).not.toContain(omitted.id);
  expect(saved.unlockedMilestoneIds).toEqual(expect.arrayContaining([oil.id, 'Schematic_5-1-1_C', overclock.id]));
  expect(saved.unlockedBuildingIds).toContain('oil-pump');
  expect(saved.overclockUnlocked).toBe(true);
  const child = catalog.unlocks!.find(u => u.id === 'Schematic_5-1-1_C')!;
  expect(saved.unlockedRecipeIds).toEqual(expect.arrayContaining(child.recipeIds));
});

test('создать мир и фабрику, обновить её по миру с просмотром, экспорт и импорт', async ({ page }) => {
  await page.goto('/'); await openWorlds(page);
  await expect(page.locator('.world-empty')).toContainText('Миров пока нет');
  await page.getByRole('textbox', { name: 'Название мира', exact: true }).fill('Общий мир');
  await button(page, 'Создать мир').click();
  await expect(card(page, 'Общий мир')).toContainText('Фабрик нет');
  await expect(card(page, 'Общий мир')).toContainText('Этот мир ждёт первую фабрику.');

  await button(page, 'Новая фабрика в мире Общий мир').click();
  const name = page.getByRole('textbox', { name: 'Название', exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Новая фабрика');
  await name.fill('Сталь');
  await button(page, 'Создать и открыть').click();
  await expect(page.locator('.save-status')).toContainText('Общий мир / Сталь');
  await expect(page.getByRole('status').filter({ hasText: 'Фабрика «Сталь» создана и открыта.' })).toBeVisible();
  await expect(row(page, 'Сталь')).toContainText('Открыта');
  await expect(row(page, 'Сталь').getByRole('heading')).toBeFocused();
  const created = (await workspace(page)).factories[0];
  expect(created.plan.settings.enabledRecipeIds).toEqual([]);
  expect(created.plan.world).toMatchObject({ id: created.worldId, revision: 1 });

  await button(page, 'Изменить прогресс Общий мир').click();
  await page.getByLabel('Максимальная лента мира', { exact: true }).selectOption('belt3');
  await page.getByLabel('Разгон открыт в мире', { exact: true }).check();
  await button(page, 'Просмотреть изменения мира').click();
  await expect(page.getByRole('region', { name: 'Просмотр изменений мира' })).toContainText('Фабрики мира не изменятся. После сохранения отстанут от мира: 1 из 1.');
  const before = await workspace(page);
  await button(page, 'Сохранить прогресс мира').click();
  await expect.poll(async () => (await workspace(page)).worlds[0].revision).toBe(2);
  expect((await workspace(page)).factories).toEqual(before.factories);
  await expect(row(page, 'Сталь')).toContainText('Отстала от мира');
  await expect(card(page, 'Общий мир')).toContainText('1 фабрика, отстали от мира: 1');

  const update = button(page, 'Обновить по миру: Сталь');
  await update.click();
  const ask = page.getByRole('region', { name: 'Обновление по миру', exact: true });
  await expect(ask).toContainText('Обновить «Сталь» по миру?');
  await expect(ask).toContainText('Лента: Конвейерная лента ур. 1 → Конвейерная лента ур. 3.');
  await expect(ask).toContainText('В мире открыт разгон.');
  expect((await workspace(page)).factories).toEqual(before.factories);
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(update).toBeFocused();
  await update.click();
  await ask.getByRole('button', { name: 'Обновить фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).factories[0].plan.world?.revision).toBe(2);
  const updated = (await workspace(page)).factories[0];
  expect(updated.plan.settings.beltId).toBe('belt3');
  expect(updated.recalculate).toBe(true);
  await expect(row(page, 'Сталь')).toContainText('Нужен пересчёт');
  await expect(row(page, 'Сталь')).not.toContainText('Отстала от мира');
  await expect(row(page, 'Сталь').getByRole('heading')).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Сталь');
  await expect(page.locator('.save-status')).toContainText('Сохранено');
  expect((await workspace(page)).factories[0]).toEqual(updated);

  const exportEvent = page.waitForEvent('download');
  await button(page, 'Экспорт рабочего пространства в JSON').click();
  const raw = await readFile((await (await exportEvent).path())!, 'utf8');
  expect(JSON.parse(raw)).toEqual(await workspace(page));
  expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['catalogVersion', 'factories', 'schemaVersion', 'worlds']);
  await page.getByLabel('Файл рабочего пространства JSON', { exact: true }).setInputFiles({ name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(raw) });
  await expect.poll(async () => (await workspace(page)).factories.length).toBe(2);
  const merged = await workspace(page);
  expect(merged.worlds).toHaveLength(2);
  expect(merged.factories[0]).toEqual(updated);
  expect(merged.factories[1]).toMatchObject({ worldId: merged.worlds[1].id, recalculate: true });
  expect(merged.factories[1].plan.world?.id).toBe(merged.worlds[1].id);
});

test('перенос с перечнем выключаемого, удаление фабрики и мира', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/'); await openWorlds(page);
  await expect(button(page, 'Новая фабрика в мире Основной мир')).toHaveClass(/primary-button/);
  await expect(page.locator('.worlds-view .primary-button')).toHaveCount(1);

  const move = button(page, 'Перенести в мир: Моторы');
  await move.click();
  const ask = page.getByRole('region', { name: 'Перенос фабрики', exact: true });
  await expect(ask.getByLabel('В какой мир')).toHaveValue('coop');
  await expect(ask.getByLabel('В какой мир')).toBeFocused();
  await expect(ask).toContainText('Закрыто в мире, а план этим пользуется — рецепты:');
  await expect(page.locator('.worlds-view .primary-button')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(move).toBeFocused();
  expect(await workspace(page)).toEqual(twoWorlds());
  await move.click();
  await ask.getByRole('button', { name: 'Перенести фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).factories[1].worldId).toBe('coop');
  const moved = (await workspace(page)).factories[1];
  expect(moved.plan.settings.enabledRecipeIds).toEqual(narrow.unlockedRecipeIds);
  expect(moved.plan.world).toMatchObject({ id: 'coop' });
  expect(moved.recalculate).toBe(true);
  await expect(card(page, 'Кооператив').locator('.factory-row')).toContainText('Моторы');
  await expect(row(page, 'Моторы').getByRole('heading')).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: '«Моторы» перенесена в мир «Кооператив». План нужно пересчитать.' })).toBeVisible();

  const removeWorld = button(page, 'Удалить мир Основной мир');
  await removeWorld.click();
  const blocked = page.getByRole('region', { name: 'Удаление мира', exact: true });
  await expect(blocked).toContainText('Мир «Основной мир» пока нельзя удалить');
  await expect(blocked).toContainText('В нём 1 фабрика: «Сталь».');
  await blocked.getByRole('button', { name: 'Понятно', exact: true }).click();
  await expect(removeWorld).toBeFocused();

  await button(page, 'Удалить: Сталь').click();
  const removal = page.getByRole('region', { name: 'Удаление фабрики', exact: true });
  await expect(removal).toContainText('Удалить фабрику «Сталь»?');
  await expect(removal).toContainText('Фабрика сейчас открыта, после удаления откроется черновик из этого браузера.');
  await removal.getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).factories.map(f => f.id)).toEqual(['motors']);
  await expect(page.locator('.save-status')).toContainText('План без фабрики');
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).not.toHaveValue('Сталь');
  await expect(page.getByRole('heading', { level: 2, name: 'Основной мир', exact: true })).toBeFocused();
  await page.reload(); await openWorlds(page);
  expect((await workspace(page)).factories.map(f => f.id)).toEqual(['motors']);

  await removeWorld.click();
  await expect(blocked).toContainText('Удалить мир «Основной мир»?');
  await blocked.getByRole('button', { name: 'Удалить мир', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).worlds.map(w => w.id)).toEqual(['coop']);
  await expect(page.getByRole('status').filter({ hasText: 'Мир «Основной мир» удалён.' })).toBeVisible();
});

test('фабрики без мира: «Перенести все в мир» создаёт один мир и не меняет планы; старый файл попадает в ту же группу', async ({ page }) => {
  const loose = [createFactory(named('Моя фабрика'), 'l1'), createFactory(named('Топливо', { settings: { ...named('x').settings, beltId: 'belt5', clock: 150 } }), 'l2')];
  await seed(page, { ...emptyWorkspace(catalog.version), worlds: [], factories: loose }, 'l1');
  await page.goto('/'); await openWorlds(page);
  const group = card(page, 'Без мира');
  await expect(group).toContainText('2 фабрики');
  await expect(group.locator('.factory-row')).toHaveCount(2);
  await button(page, 'Перенести все в мир').click();
  const ask = page.getByRole('region', { name: 'Новый мир для 2 фабрик', exact: true });
  await expect(ask.getByLabel('Название мира')).toHaveValue('Мир по умолчанию');
  await expect(ask).toContainText('Ни один план не изменится.');
  await expect(ask).toContainText('Конвейерная лента ур. 5');
  await ask.getByLabel('Название мира').fill('Старые заводы');
  await ask.getByRole('button', { name: 'Создать мир и перенести', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).worlds.length).toBe(1);
  const after = await workspace(page);
  expect(after.worlds[0]).toMatchObject({ name: 'Старые заводы', beltId: 'belt5', overclockUnlocked: true });
  for (const [index, factory] of after.factories.entries()) {
    expect(factory.worldId).toBe(after.worlds[0].id);
    expect({ ...factory.plan, world: undefined }).toEqual({ ...loose[index].plan, world: undefined });
    expect(factory).not.toHaveProperty('recalculate');
  }
  await expect(group).toHaveCount(0);
  await expect(card(page, 'Старые заводы').locator('.factory-row')).toHaveCount(2);
  await expect(page.getByRole('heading', { level: 2, name: 'Старые заводы', exact: true })).toBeFocused();
  await expect(page.locator('.save-status')).toContainText('Старые заводы / Моя фабрика');
  await expect(page.locator('.save-status')).toContainText('Сохранено');
  expect(await workspace(page)).toEqual(after);

  const old = { ...emptyWorkspace(catalog.version), worlds: [], factories: [createFactory(named('Из старого файла'), 'old')] };
  await page.getByLabel('Файл рабочего пространства JSON', { exact: true }).setInputFiles({ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
  await expect(group).toContainText('1 фабрика');
  await expect(group).toContainText('Из старого файла');
  expect((await workspace(page)).factories[2].worldId).toBeNull();
});

test('мир изменили в другой вкладке во время правки прогресса: черновик остаётся, применить можно только после нового просмотра', async ({ page }) => {
  await seed(page, twoWorlds());
  await page.goto('/'); await openWorlds(page);
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);

  await button(page, 'Изменить прогресс Основной мир').click();
  await page.getByLabel('Разгон открыт в мире', { exact: true }).check();
  await button(page, 'Просмотреть изменения мира').click();

  await button(other, 'Изменить прогресс Основной мир').click();
  await other.getByLabel('Максимальная лента мира', { exact: true }).selectOption('belt1');
  await button(other, 'Просмотреть изменения мира').click();
  await button(other, 'Сохранить прогресс мира').click();
  await expect.poll(async () => (await workspace(other)).worlds[0].beltId).toBe('belt1');

  await button(page, 'Сохранить прогресс мира').click();
  const editor = page.getByRole('region', { name: 'Черновик прогресса мира' });
  await expect(editor.getByRole('alert')).toHaveText(/Мир изменили в другой вкладке или на другом устройстве\. Его новое состояние — в карточке выше/);
  await expect(page.getByRole('region', { name: 'Просмотр изменений мира' })).toHaveCount(0);
  await expect(page.getByLabel('Разгон открыт в мире', { exact: true })).toBeChecked();
  expect((await workspace(page)).worlds[0]).toMatchObject({ beltId: 'belt1', overclockUnlocked: false, revision: 2 });
  await expect(card(page, 'Основной мир')).toContainText('Конвейерная лента ур. 1');

  await button(page, 'Просмотреть изменения мира').click();
  await expect(page.getByRole('region', { name: 'Просмотр изменений мира' })).toContainText('Лента: Конвейерная лента ур. 1 → Конвейерная лента ур. 3.');
  await page.getByLabel('Максимальная лента мира', { exact: true }).selectOption('belt1');
  await button(page, 'Просмотреть изменения мира').click();
  await button(page, 'Сохранить прогресс мира').click();
  await expect.poll(async () => (await workspace(page)).worlds[0].revision).toBe(3);
  expect((await workspace(page)).worlds[0]).toMatchObject({ beltId: 'belt1', overclockUnlocked: true });
});

test('название новой фабрики переживает завершившееся автосохранение открытой', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Сталь у реки');
  await openWorlds(page);
  await button(page, 'Новая фабрика в мире Кооператив').click();
  const name = page.getByRole('textbox', { name: 'Название', exact: true });
  await name.fill('Провод для соседей');
  await expect(page.locator('.save-status')).toContainText(/Сохранено в этом браузере, \d\d:\d\d/);
  await expect(row(page, 'Сталь у реки')).toContainText(/Сохранено сегодня, \d\d:\d\d/);
  await expect(name).toHaveValue('Провод для соседей');
  await expect(name).toBeFocused();
});

for (const width of [390, 1200, 1440]) {
  test(`миры на ширине ${width}: без горизонтального переполнения, длинные имена целиком`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const long = 'Тяжёлые модульные каркасы на северном плато у водопада, вторая очередь';
    const data = twoWorlds();
    data.factories[1] = createFactory(named(long), 'motors', main);
    data.factories.push(createFactory(named('Без мира'), 'loose'));
    await seed(page, data, 'steel');
    await page.goto('/'); await openWorlds(page);
    const view = page.locator('.worlds-view');
    await expect(view).not.toContainText(/workspace|preview|prerequisites/i);
    await expect(row(page, 'Тяжёлые').getByRole('heading')).toHaveText(long);
    expect(await row(page, 'Тяжёлые').getByRole('heading').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await noOverflow(page);
    await button(page, `Перенести в мир: ${long}`).click();
    await expect(page.getByRole('region', { name: 'Перенос фабрики', exact: true })).toBeVisible();
    await noOverflow(page);
    await page.keyboard.press('Escape');
    await button(page, 'Новый мир').click();
    await noOverflow(page);
    await page.keyboard.press('Escape');
    await button(page, 'Изменить прогресс Основной мир').click();
    await page.getByText('HUB / MAM / другие схемы', { exact: true }).click();
    await page.getByText('MAM: отдельные исследования', { exact: true }).click();
    await noOverflow(page);
    await expect(page.locator('.research-guide > summary')).toHaveText('Граф исследований MAM и фазы HUB');
    await button(page, 'Просмотреть изменения мира').click();
    await noOverflow(page);
    await page.screenshot({ path: `output/playwright/worlds-${width}.png`, fullPage: true });
  });
}

test('английский интерфейс страницы миров', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('planovy-otdel:locale:v1', 'en'));
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Worlds and factories', exact: true }).click();
  const view = page.locator('.worlds-view');
  await expect(view).toContainText('2 factories');
  await expect(view).toContainText('No factories');
  await expect(view).toContainText('This world is waiting for its first factory.');
  await expect(page.getByRole('button', { name: 'New factory in world Основной мир', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Move to a world: Моторы', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Moving the factory', exact: true })).toContainText('Locked in the world while the plan uses it — recipes:');
});

test('выключенный добытчик сохраняется вместе с фабрикой без отдельной кнопки', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Технологии', exact: true }).click();
  await page.getByRole('checkbox', { name: /Буровая установка ур\. 2/ }).uncheck();
  await expect(page.locator('.save-status')).toContainText('Сохраняется');
  await expect(page.locator('.save-status')).toContainText('Сохранено');
  expect((await workspace(page)).factories[0].plan.settings.disabledExtractorIds).toEqual(['miner-mk2']);
});

test('мир удалили в другой вкладке при открытом редакторе: редактор закрывается с объяснением, страница не заблокирована', async ({ page }) => {
  await seed(page, twoWorlds());
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Изменить прогресс Кооператив').click();
  await page.getByLabel('Разгон открыт в мире', { exact: true }).check();
  await button(page, 'Просмотреть изменения мира').click();
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);
  await button(other, 'Удалить мир Кооператив').click();
  await other.getByRole('region', { name: 'Удаление мира', exact: true }).getByRole('button', { name: 'Удалить мир', exact: true }).click();
  await expect.poll(async () => (await workspace(other)).worlds.length).toBe(1);

  await button(page, 'Сохранить прогресс мира').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Этого мира больше нет' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Черновик прогресса мира' })).toHaveCount(0);
  await expect(card(page, 'Кооператив')).toHaveCount(0);
  await expect(button(page, 'Новый мир')).toBeEnabled();
  await expect(button(page, 'Новая фабрика в мире Основной мир')).toBeEnabled();
  expect((await workspace(page)).worlds.map(w => w.name)).toEqual(['Основной мир']);
});

test('удаление открытой фабрики открывает черновик браузера и не меняет его', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.addInitScript(({ draft }) => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', draft); }, { draft: JSON.stringify(named('Старый черновик')) });
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Удалить: Сталь').click();
  await page.getByRole('region', { name: 'Удаление фабрики', exact: true }).getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).factories.map(f => f.id)).toEqual(['motors']);
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Старый черновик');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!))).toEqual(named('Старый черновик'));
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).factoryId, ACTIVE)).toBeNull();
});

test('«Перенести все в мир»: состав фабрик без мира изменили в другой вкладке — перенос отменён целиком', async ({ page }) => {
  const loose = [createFactory(named('Первая'), 'l1'), createFactory(named('Вторая', { settings: { ...named('x').settings, beltId: 'belt5' } }), 'l2')];
  await seed(page, { ...emptyWorkspace(catalog.version), worlds: [], factories: loose });
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Перенести все в мир').click();
  const ask = page.getByRole('region', { name: 'Новый мир для 2 фабрик', exact: true });
  await expect(ask).toContainText('Конвейерная лента ур. 5');
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);
  await button(other, 'Удалить: Вторая').click();
  await other.getByRole('region', { name: 'Удаление фабрики', exact: true }).getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(other)).factories.length).toBe(1);

  await page.getByRole('button', { name: 'Создать мир и перенести', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'изменил' })).toBeVisible();
  const after = await workspace(page);
  expect(after.worlds).toEqual([]);
  expect(after.factories.map(f => [f.id, f.worldId])).toEqual([['l1', null]]);
});

test('сбой записи мира показан в редакторе, черновик и просмотр остаются', async ({ page }) => {
  await seed(page, twoWorlds());
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Изменить прогресс Основной мир').click();
  await page.getByLabel('Разгон открыт в мире', { exact: true }).check();
  await button(page, 'Просмотреть изменения мира').click();
  await page.evaluate(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) { if (name === key) throw new DOMException('full', 'QuotaExceededError'); write.call(this, name, value); };
  }, WORKSPACE);
  await button(page, 'Сохранить прогресс мира').click();
  const editor = page.getByRole('region', { name: 'Черновик прогресса мира' });
  await expect(editor.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Разгон открыт в мире', { exact: true })).toBeChecked();
  await expect(page.getByRole('region', { name: 'Просмотр изменений мира' })).toBeVisible();
  expect((await workspace(page)).worlds[0]).toMatchObject({ overclockUnlocked: false, revision: 1 });
});

test('гость: предупреждение ведёт ко входу; фабрики без мира можно выгрузить файлом без новых полей', async ({ page }) => {
  await seed(page, { ...emptyWorkspace(catalog.version), worlds: [], factories: [createFactory(named('Одна'), 'l1')] });
  await page.goto('/'); await openWorlds(page);
  await expect(page.locator('.world-info')).toContainText('Вы работаете без аккаунта');
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Экспорт рабочего пространства в JSON').click()]);
  const file = JSON.parse(await readFile((await download.path())!, 'utf8')) as Workspace;
  expect(Object.keys(file.factories[0]).filter(key => !['id', 'name', 'plan', 'worldId'].includes(key))).toEqual([]);
  expect(file.factories[0]).not.toHaveProperty('recalculate');
  await page.getByRole('button', { name: 'Перенести в мир: Одна', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Перенос фабрики', exact: true })).toContainText('Миров пока нет.');
  await page.keyboard.press('Escape');
  await button(page, 'Войти или создать аккаунт').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Вход', exact: true })).toBeVisible();
});

test('вопрос потерял предмет: фабрику уже обновили в другой вкладке — вопрос закрыт, фокус на странице, главная кнопка на месте', async ({ page }) => {
  const behind = { ...twoWorlds(), worlds: [{ ...main, revision: 2, beltId: 'belt1' }, narrow] };
  await seed(page, behind);
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Обновить по миру: Моторы').click();
  await expect(page.getByRole('region', { name: 'Обновление по миру', exact: true })).toBeVisible();
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);
  await button(other, 'Обновить по миру: Моторы').click();
  await other.getByRole('region', { name: 'Обновление по миру', exact: true }).getByRole('button', { name: 'Обновить фабрику', exact: true }).click();
  await expect(row(other, 'Моторы')).not.toContainText('Отстала от мира');

  await page.getByRole('region', { name: 'Обновление по миру', exact: true }).getByRole('button', { name: 'Обновить фабрику', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Данные изменились, пока вопрос был открыт.' })).toBeVisible();
  await expect(page.locator('.row-ask')).toHaveCount(0);
  await expect(page.locator('#worlds-top')).toBeFocused();
  await expect(page.locator('.worlds-view .primary-button')).toHaveCount(1);
});

test('Escape на другом экране и в диалоге сброса не закрывает вопрос страницы миров', async ({ page }) => {
  await seed(page, twoWorlds());
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Новая фабрика в мире Кооператив').click();
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.keyboard.press('Escape');
  await openWorlds(page);
  await expect(page.locator('.row-ask')).toHaveCount(1);
  await button(page, 'Сбросить план').click();
  await expect(page.getByRole('dialog', { name: 'Начать с исходного плана?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.row-ask')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.row-ask')).toHaveCount(0);
});

test('открытую фабрику изменили в другой вкладке: удаление видит конфликт её сохранения и отказывает', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/');
  const other = await page.context().newPage();
  await other.goto('/');
  await other.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Сталь Б');
  await expect.poll(async () => (await workspace(other)).factories[0].name).toBe('Сталь Б');

  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Сталь А');
  await openWorlds(page);
  await button(page, 'Удалить: Сталь').click();
  await page.getByRole('region', { name: 'Удаление фабрики', exact: true }).getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Эту фабрику изменили в другом месте' })).toBeVisible();
  expect((await workspace(page)).factories.map(f => f.name)).toEqual(['Сталь Б', 'Моторы']);
  await expect(page.getByRole('region', { name: 'Удаление фабрики', exact: true })).toBeVisible();
});

test('фабрику изменили в другой вкладке, пока открыт вопрос об удалении: удаление отменено', async ({ page }) => {
  await seed(page, twoWorlds());
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Удалить: Моторы').click();
  const removal = page.getByRole('region', { name: 'Удаление фабрики', exact: true });
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);
  await button(other, 'Перенести в мир: Моторы').click();
  await other.getByRole('region', { name: 'Перенос фабрики', exact: true }).getByRole('button', { name: 'Перенести фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(other)).factories[1].worldId).toBe('coop');

  await removal.getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'изменил' })).toBeVisible();
  expect((await workspace(page)).factories.map(f => [f.id, f.worldId])).toEqual([['steel', 'main'], ['motors', 'coop']]);
});

test('«Перенести все в мир»: фабрику без мира удалили в другой вкладке, выведенный мир прежний — перенос всё равно отменён', async ({ page }) => {
  const loose = [createFactory(named('Первая'), 'l1'), createFactory(named('Вторая'), 'l2')];
  await seed(page, { ...emptyWorkspace(catalog.version), worlds: [], factories: loose });
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Перенести все в мир').click();
  await expect(page.getByRole('region', { name: 'Новый мир для 2 фабрик', exact: true })).toBeVisible();
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);
  await button(other, 'Удалить: Вторая').click();
  await other.getByRole('region', { name: 'Удаление фабрики', exact: true }).getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(other)).factories.length).toBe(1);

  await page.getByRole('button', { name: 'Создать мир и перенести', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'изменил' })).toBeVisible();
  const after = await workspace(page);
  expect(after.worlds).toEqual([]);
  expect(after.factories.map(f => [f.id, f.worldId])).toEqual([['l1', null]]);
});

test('копия открытой фабрики с меткой пересчёта тоже ждёт пересчёта', async ({ page }) => {
  const data = twoWorlds();
  await seed(page, { ...data, factories: [{ ...data.factories[0], recalculate: true }, data.factories[1]] }, 'steel');
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Сохранить копию: Сталь').click();
  await expect.poll(async () => (await workspace(page)).factories.length).toBe(3);
  const copy = (await workspace(page)).factories[2];
  expect([copy.name, copy.recalculate]).toEqual(['Сталь (копия)', true]);
  await expect(page.locator('.factory-row').filter({ hasText: 'Сталь (копия)' })).toContainText('Нужен пересчёт');
});

test('метку пересчёта сняли после открытия фабрики: её копия метку не получает', async ({ page }) => {
  const data = twoWorlds();
  await seed(page, { ...data, factories: [{ ...data.factories[0], recalculate: true }, data.factories[1]] }, 'steel');
  await page.goto('/'); await openWorlds(page);
  await expect(row(page, 'Сталь')).toContainText('Нужен пересчёт');
  await page.evaluate(({ key, json }) => localStorage.setItem(key, json), { key: WORKSPACE, json: JSON.stringify(data) });
  await button(page, 'Сохранить копию: Сталь').click();
  await expect.poll(async () => (await workspace(page)).factories.length).toBe(3);
  expect((await workspace(page)).factories[2]).not.toHaveProperty('recalculate');
});

test('открытую фабрику без своих правок изменили в другой вкладке: удаление отменено', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Удалить: Сталь').click();
  const removal = page.getByRole('region', { name: 'Удаление фабрики', exact: true });
  const other = await page.context().newPage();
  await other.goto('/'); await openWorlds(other);
  await button(other, 'Перенести в мир: Сталь').click();
  await other.getByRole('region', { name: 'Перенос фабрики', exact: true }).getByRole('button', { name: 'Перенести фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(other)).factories[0].worldId).toBe('coop');

  await removal.getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'изменил' })).toBeVisible();
  expect((await workspace(page)).factories.map(f => [f.id, f.worldId])).toEqual([['steel', 'coop'], ['motors', 'main']]);
});

test('открытая фабрика с несохранённой правкой имени удаляется без отказа', async ({ page }) => {
  await seed(page, twoWorlds(), 'steel');
  await page.goto('/'); await openWorlds(page);
  await button(page, 'Удалить: Сталь').click();
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Сталь у реки ');
  await page.getByRole('region', { name: 'Удаление фабрики', exact: true }).getByRole('button', { name: 'Удалить фабрику', exact: true }).click();
  await expect.poll(async () => (await workspace(page)).factories.map(f => f.id)).toEqual(['motors']);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
