import { catalog } from './catalog';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';

test('нулевой выпуск пластика объясняется проверенным отводом, а выбранный получатель применяется после просмотра', async ({ page }) => {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'plastic', rate: 20, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 30, count: 1, purity: 1, clock: 100, minerId: '' }];
  plan.settings.enabledRecipeIds = ['plastic'];
  plan.settings.enabledBuildingIds = ['oil-refinery'];
  await page.addInitScript(p => localStorage.setItem('ficsit-plan-v1', JSON.stringify(p)), plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const help = page.getByRole('region', { name: 'Назначение побочных продуктов' });
  await expect(help.getByRole('heading', { name: 'Что мешает выпуску?' })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { location.hash = 'residue-heavy-oil-residue'; });
  await expect(help.getByText('Остаётся без назначения: Мазут 10 м³/мин')).toBeFocused();
  await expect(help.getByRole('combobox', { name: 'Побочный продукт' })).toHaveCount(0);
  await help.getByRole('button', { name: 'Подобрать переработку' }).click();
  await expect(help.getByText(/При отводе 10 м³\/мин.*20 шт\/мин/)).toBeVisible({ timeout: 30_000 });
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!));
  expect((await draft()).exports).toBeUndefined();
  await help.getByLabel('Постоянный получатель').fill('Соседняя фабрика');
  await expect(help.getByText(/При отводе/)).toHaveCount(0);
  await help.getByRole('button', { name: 'Подобрать переработку' }).click();
  const route = help.locator('details.source-card').filter({ has: page.locator('summary', { hasText: 'Отгрузка — Соседняя фабрика' }) });
  await route.getByText('Изменения настроек перед применением').click({ timeout: 30_000 });
  expect((await draft()).exports).toBeUndefined();
  await route.getByRole('button', { name: 'Применить настройки варианта' }).click();
  await expect.poll(async () => (await draft()).exports?.[0]?.name).toBe('Соседняя фабрика');
  expect((await draft()).targets).toEqual(plan.targets);
});

test('два источника канистр суммируются для упаковки и показывают цену экономии относительно кокса', async ({ page }) => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'plastic', rate: 20, weight: 1, scale: 1 }];
  plan.sources = [
    { id: 'oil', itemId: 'crude-oil', limit: 30 }, { id: 'cans-a', itemId: 'empty-canister', limit: 3 }, { id: 'cans-b', itemId: 'empty-canister', limit: 7 },
  ].map(s => ({ ...s, kind: 'flow', count: 1, purity: 1, clock: 100, minerId: '' }));
  plan.settings.enabledBuildingIds = ['oil-refinery', 'packager', 'awesome-sink'];
  plan.settings.enabledRecipeIds = ['plastic', 'petroleum-coke', 'packaged-heavy-oil-residue'];
  await page.addInitScript(p => localStorage.setItem('ficsit-plan-v1', JSON.stringify(p)), plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const help = page.getByRole('region', { name: 'Назначение побочных продуктов' });
  await help.getByRole('button', { name: 'Подобрать переработку' }).click({ timeout: 30_000 });
  await help.getByLabel('С чем сравнить затраты').selectOption('recipe:petroleum-coke:sink', { timeout: 30_000 });
  const packaging = help.locator('details.source-card').filter({ has: page.locator('summary', { hasText: 'Бочка мазута с ЧУДО-утилизатором' }) });
  await expect(packaging).toContainText(/14,7\d МДж/);
  await packaging.getByText('Сырьё, расходники и материалы строительства').click();
  await expect(packaging.getByRole('listitem').filter({ hasText: /Канистр.*10 шт\/мин \(\+10\)/i })).toHaveCount(1);
});

/** Worker answers after the first wait for `answer`: `final` is the real one, `blocked` and `interim` repeat the first with and without its residues. */
async function openHeld(page: Page, plan: Plan, blocked: string) {
  await page.addInitScript(p => localStorage.setItem('ficsit-plan-v1', JSON.stringify(p)), plan);
  await page.route(/solver\.worker/, async route => {
    const response = await route.fetch();
    const hold = `const __post = self.postMessage.bind(self); let __interim, __final;
      self.postMessage = m => { if (m.done) __final = m; else if (!__interim) __post(__interim = m); };
      const __channel = new BroadcastChannel('answers');
      __channel.onmessage = ({ data }) => {
        if (data === 'interim') __post(__interim);
        else if (data === 'blocked') __post({ ...__interim, report: { ...__interim.report, blockedResidues: [{ itemId: '${blocked}', rate: 10 }] } });
        else if (__final) __post(__final); else self.postMessage = __post;
      };\n`;
    await route.fulfill({ response, body: hold + await response.text() });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.locator('#residue-' + blocked)).toBeVisible({ timeout: 30_000 });
}
const answer = (page: Page, kind: 'interim' | 'blocked' | 'final') => page.evaluate(data => new BroadcastChannel('answers').postMessage(data), kind);
function oilPlan(itemId: string, limit: number, recipeIds?: string[]) {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId, rate: 20, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit, count: 1, purity: 1, clock: 100, minerId: '' }];
  plan.settings.allowSink = false;
  if (recipeIds) { plan.settings.enabledRecipeIds = recipeIds; plan.settings.enabledBuildingIds = ['oil-refinery']; }
  return plan;
}
const cases = [
  { name: 'список предметов прежний', blocked: 'heavy-oil-residue', plan: () => oilPlan('plastic', 30, ['plastic']), options: 1 },
  { name: 'список предметов сократился', blocked: 'polymer-resin', plan: () => oilPlan('fuel', 300), options: 2 },
];

for (const { name, blocked, plan, options } of cases) {
  test(`переход к побочному продукту до итогового ответа, ${name}: фокус остаётся на его блоке при замене списка строкой и обратно`, async ({ page }) => {
    await openHeld(page, plan(), blocked);
    const block = page.locator('#residue-' + blocked), line = page.locator('p#residue-' + blocked), select = page.locator('select#residue-' + blocked);
    expect(await select.locator('option').count()).toBeGreaterThanOrEqual(options);
    await page.evaluate(id => { location.hash = 'residue-' + id; }, blocked);
    await expect(select).toBeFocused();
    await answer(page, 'blocked');
    await expect(line).toBeVisible();
    await expect(block).toBeFocused();
    await answer(page, 'interim');
    await expect(select).toBeVisible();
    await expect(block).toBeFocused();
    await answer(page, 'final');
    await expect(line).toBeVisible();
    await expect(block).toBeFocused();
  });

  test(`игрок ушёл из блока побочного продукта до итогового ответа, ${name}: фокус и прокрутка не меняются`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await openHeld(page, plan(), blocked);
    await page.evaluate(id => { location.hash = 'residue-' + id; }, blocked);
    await expect(page.locator('select#residue-' + blocked)).toBeFocused();
    const other = page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Рецепты', exact: true });
    await other.focus();
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    for (const kind of ['blocked', 'interim', 'final'] as const) {
      await answer(page, kind);
      await expect(page.locator(`${kind === 'interim' ? 'select' : 'p'}#residue-${blocked}`)).toBeVisible();
      await expect(other).toBeFocused();
      expect(await page.evaluate(() => scrollY), kind).toBe(0);
    }
  });
}
