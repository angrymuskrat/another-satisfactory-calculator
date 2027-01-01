import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace, type Workspace } from '../../packages/domain/worlds';

const WORKSPACE = 'ficsit-workspace-v1', ACTIVE = 'planovy-otdel:active-factory:v1';
const alternate = catalog.recipes.find(r => r.id === 'alt-screw')!;
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name, exact: true }).click();
const stored = (page: Page): Promise<Workspace> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), WORKSPACE);

/** Мир открыл альтернативный рецепт уже после создания обеих фабрик: их снимки остались прежними. */
async function seedBehind(page: Page) {
  const plan = { ...createDefaultPlan(catalog), mode: 'target' as const };
  plan.targets[0]!.rate = 7.5;
  const world = createWorld(catalog, 'Основной мир', 'main', plan);
  const workspace: Workspace = { ...emptyWorkspace(catalog.version),
    worlds: [{ ...world, revision: 2, unlockedRecipeIds: [...world.unlockedRecipeIds, alternate.id] }],
    factories: [createFactory({ ...plan, name: 'Сталь' }, 'steel', world), createFactory({ ...plan, name: 'Моторы' }, 'motors', world)] };
  await page.addInitScript(({ values }) => {
    if (localStorage.getItem('test-seeded')) return;
    localStorage.setItem('test-seeded', '1');
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, { values: { [WORKSPACE]: JSON.stringify(workspace), [ACTIVE]: JSON.stringify({ owner: null, factoryId: 'steel' }) } });
  return workspace;
}

test('отставшая фабрика: быстрая настройка просит обновить по миру, список изменений показан до применения', async ({ page }) => {
  const before = await seedBehind(page);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Сталь');
  await nav(page, 'Рецепты');
  const notice = page.locator('.recipe-setup-behind');
  await expect(notice).toContainText('В мире «Основной мир» есть изменения, которых нет в этом плане.');
  await page.getByText('Быстрая настройка по прогрессу', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Добавить к текущему', exact: true })).toBeDisabled();
  await page.getByText('Быстрая настройка по прогрессу', { exact: true }).click();
  await notice.getByRole('button', { name: 'Посмотреть и обновить', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Обновление по миру', exact: true });
  await expect(preview).toBeFocused();
  await expect(preview).toContainText(`Новое в мире — рецепты: ${alternate.name}.`);
  expect(await stored(page)).toEqual(before);
  await preview.getByRole('button', { name: 'Не обновлять', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(notice.getByRole('button', { name: 'Посмотреть и обновить', exact: true })).toBeFocused();
  expect(await stored(page)).toEqual(before);

  await notice.getByRole('button', { name: 'Посмотреть и обновить', exact: true }).click();
  await expect(preview).toBeVisible();
  await page.getByRole('textbox', { name: 'Название плана', exact: true }).fill('Сталь у реки');
  await expect(preview).toHaveCount(0);
  await expect(page.locator('.save-status')).toContainText('Сохранено');
  await notice.getByRole('button', { name: 'Посмотреть и обновить', exact: true }).click();
  await preview.getByRole('button', { name: 'Обновить по миру', exact: true }).click();
  await expect(notice.getByRole('button')).toHaveCount(0);
  await expect(notice.getByRole('status')).toHaveText('Обновлено по миру. Набор рецептов, зданий или транспорта изменился: нужен пересчёт.');
  await expect(notice.getByRole('status')).toBeFocused();
  await page.getByText('Быстрая настройка по прогрессу', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Добавить к текущему', exact: true })).toBeEnabled();
  await expect.poll(async () => (await stored(page)).factories[0]!.plan.world?.revision).toBe(2);
  const after = await stored(page);
  expect(after.factories[0]!.plan.settings.enabledRecipeIds).toContain(alternate.id);
  expect(after.factories[0]!.recalculate).toBe(true);
  expect(after.factories[1]).toEqual(before.factories[1]);
  expect(after.worlds).toEqual(before.worlds);

  await nav(page, 'Миры и фабрики');
  await expect(page.locator('.factory-row').filter({ hasText: 'Сталь у реки' })).toContainText('Нужен пересчёт');
  await expect(page.locator('.factory-row').filter({ hasText: 'Сталь у реки' })).not.toContainText('Отстала от мира');
  await expect(page.locator('.factory-row').filter({ hasText: 'Моторы' })).toContainText('Отстала от мира: новое 1');
});

test('метка «нужен пересчёт» снимается после удавшегося расчёта и переживает перезагрузку до него', async ({ page }) => {
  await seedBehind(page);
  await page.goto('/');
  await nav(page, 'Рецепты');
  await page.locator('.recipe-setup-behind').getByRole('button', { name: 'Посмотреть и обновить', exact: true }).click();
  await page.getByRole('region', { name: 'Обновление по миру', exact: true }).getByRole('button', { name: 'Обновить по миру', exact: true }).click();
  await expect.poll(async () => (await stored(page)).factories[0]!.recalculate).toBe(true);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Название плана', exact: true })).toHaveValue('Сталь');
  expect((await stored(page)).factories[0]!.recalculate).toBe(true);
  await nav(page, 'Цели и ограничения');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.getByRole('region', { name: 'Табло результата', exact: true })).toBeVisible({ timeout: 60000 });
  await expect.poll(async () => (await stored(page)).factories[0]!.recalculate, { timeout: 40000 }).toBeUndefined();
  expect((await stored(page)).factories[0]!.plan.world?.revision).toBe(2);
});

test('390 px: полоса отставания и список изменений не шире экрана', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await seedBehind(page);
  await page.goto('/');
  await nav(page, 'Рецепты');
  await page.locator('.recipe-setup-behind').getByRole('button', { name: 'Посмотреть и обновить', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Обновление по миру', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
