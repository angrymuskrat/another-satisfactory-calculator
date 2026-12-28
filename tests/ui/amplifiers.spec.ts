import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace } from '../../packages/domain/worlds';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Основная навигация' });
async function openScreen(page: Page, name: string) {
  await nav(page).getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.lazy-screen-loading')).toHaveCount(0);
}
/** One built constructor with a Somersloop: 15 ingots/min give 30 rods/min, the machine draws 16 MW; without it, 15 rods and 4 MW. Import adds 30 MW to both. */
function amplifiedLine(name: string) {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'iron-rod', rate: 1, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'ingot', name: 'Store', itemId: 'iron-ingot', kind: 'flow', limit: 15, count: 1, purity: 1, minerId: '', clock: 100, importPower: 2 }];
  plan.settings.enabledRecipeIds = ['iron-rod'];
  plan.lines = [{ id: 'old', name, recipeId: 'iron-rod', count: 1, clock: 100, duty: 1, somersloops: 1, locked: true }]; plan.expansion = 'keep'; plan.somersloopBudget = 1;
  return plan;
}
const stockField = (page: Page) => page.getByRole('textbox', { name: 'Доступно петлевиков', exact: true });

test('запас петлевиков задаётся на «Технологиях» третьей панелью и переживает перезагрузку', async ({ page }) => {
  await page.goto('/');
  await openScreen(page, 'Технологии');
  const panels = page.locator('.technology-controls > .panel');
  await expect(panels).toHaveCount(3);
  await expect(panels.nth(2).getByRole('heading', { name: 'Усилители', exact: true })).toBeVisible();
  await stockField(page).fill('4');
  await stockField(page).blur();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).somersloopBudget)).toBe(4);
  await page.reload();
  await openScreen(page, 'Технологии');
  await expect(stockField(page)).toHaveValue('4');

  await openScreen(page, 'Цели и ограничения');
  await page.getByText('Расширение фабрики и усилители', { exact: true }).click();
  await expect(page.getByLabel('Способ расширения', { exact: true })).toBeVisible();
  await expect(stockField(page)).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, 'Технологии');
  await expect(stockField(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test('в мире без усилителя производства панели нет, а оставшийся запас можно обнулить', async ({ page }) => {
  const plan = { ...createDefaultPlan(catalog), name: 'Без усилителя' };
  const world = createWorld(catalog, 'Мир', 'world', plan);
  expect(world.unlockedMilestoneIds).not.toContain('p2:production-amplifier');
  const clean = createFactory(plan, 'clean', world);
  const leftover = createFactory({ ...plan, name: 'С остатком', somersloopBudget: 3 }, 'leftover', world);
  await page.addInitScript(w => localStorage.setItem('ficsit-workspace-v1', JSON.stringify(w)), { ...emptyWorkspace(catalog.version), worlds: [world], factories: [clean, leftover] });
  await page.goto('/');
  await openScreen(page, 'Миры и фабрики');
  await page.getByRole('button', { name: 'Открыть Без усилителя', exact: true }).click();
  await openScreen(page, 'Технологии');
  await expect(page.locator('.technology-controls > .panel')).toHaveCount(2);
  await expect(stockField(page)).toHaveCount(0);

  await openScreen(page, 'Миры и фабрики');
  await page.getByRole('button', { name: 'Открыть С остатком', exact: true }).click();
  await openScreen(page, 'Технологии');
  await expect(stockField(page)).toHaveValue('3');
  await expect(page.locator('.technology-controls')).toContainText('В мире усилители производства не открыты');
  await stockField(page).fill('0');
  await expect(stockField(page)).toBeFocused();
  await expect(page.locator('.technology-controls')).toContainText('запас обнулён, панель скроется при уходе с экрана');
  await openScreen(page, 'Цели и ограничения');
  await openScreen(page, 'Технологии');
  await expect(stockField(page)).toHaveCount(0);
});

test('результаты называют, куда поставлены петлевики, и по кнопке сравнивают с планом без них', async ({ page }) => {
  const plan = amplifiedLine('Старый конструктор');
  await page.addInitScript(p => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(p)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  const report = page.getByRole('region', { name: 'Петлевики', exact: true });
  await expect(report).toContainText('1 из 1 занято', { timeout: 30000 });
  await expect(report.getByRole('row', { name: /Старый конструктор/ }).getByRole('cell')).toHaveText(['1', '1', '1']);
  await expect(report).not.toContainText('Осталось');

  const compare = report.getByRole('button', { name: 'Сравнить без петлевиков', exact: true });
  await compare.focus();
  await page.keyboard.press('Enter');
  const output = report.getByRole('row', { name: /^Выпуск: Железный прут/ });
  await expect(output).toContainText('на 15 больше', { timeout: 30000 });
  await expect(report).toContainText('Те же ресурсы и ограничения без петлевиков. Оба плана оптимальны.');
  await expect(report.getByRole('row', { name: /^Машины производства/ }).getByRole('cell')).toHaveText(['1', '1', 'без изменений']);
  await expect(report.getByRole('row', { name: /^Сырьё: Железный слиток/ }).getByRole('cell')).toHaveText(['15', '15', 'без изменений']);
  await expect(report.getByRole('row', { name: /^Средняя мощность, МВт/ })).toContainText('на 12 больше');
  const hide = report.getByRole('button', { name: 'Скрыть сравнение', exact: true });
  await expect(hide).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(output).toHaveCount(0);
  await expect(compare).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await compare.click();
  await expect(output).toBeVisible({ timeout: 30000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.setViewportSize({ width: 1280, height: 800 });

  await openScreen(page, 'Технологии');
  await stockField(page).fill('2');
  await openScreen(page, 'Результаты');
  await expect(page.getByRole('region', { name: 'Петлевики', exact: true })).toContainText('1 из 1 занято');
  await expect(page.getByRole('button', { name: 'Сравнить без петлевиков', exact: true })).toHaveCount(0);
});

test('обязательный минимум выпуска держится только на петлевике: сравнение называет план без них невыполнимым', async ({ page }) => {
  const plan = amplifiedLine('Старый конструктор');
  plan.targets[0].minRate = 20;
  await page.addInitScript(p => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(p)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  const report = page.getByRole('region', { name: 'Петлевики', exact: true });
  await expect(report).toContainText('1 из 1 занято', { timeout: 30000 });
  await report.getByRole('button', { name: 'Сравнить без петлевиков', exact: true }).click();
  await expect(report.getByText('Без петлевиков план невыполним.', { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await expect(report.getByRole('row', { name: /^Машины производства/ })).toHaveCount(0);
  await report.getByRole('button', { name: 'Скрыть сравнение', exact: true }).click();
  await expect(report.getByText('Без петлевиков план невыполним.', { exact: true })).toHaveCount(0);
});

test.describe('английский браузер', () => {
  test.use({ locale: 'en-US' });

  test('панель названа по-английски, раздел и удачное сравнение — без русского текста', async ({ page }) => {
    const plan = amplifiedLine('Old constructor');
    await page.addInitScript(p => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(p)); }, plan);
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Technologies', exact: true }).click();
    await expect(page.locator('.technology-controls > .panel').nth(2).getByRole('heading', { name: 'Amplifiers', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Somersloops available', exact: true })).toHaveValue('1');
    await page.getByRole('button', { name: 'Calculate', exact: true }).click();
    const report = page.getByRole('region', { name: 'Somersloops', exact: true });
    await expect(report).toContainText('1 of 1 in use', { timeout: 30000 });
    await report.getByRole('button', { name: 'Compare without Somersloops', exact: true }).click();
    await expect(report.getByRole('row', { name: /^Output: Iron Rod/ })).toContainText('15 more', { timeout: 30000 });
    await expect(report).toContainText('The same resources and limits without Somersloops. Both plans are optimal.');
    expect(await report.innerText()).not.toMatch(/[\u0400-\u04ff]/);
  });
});

