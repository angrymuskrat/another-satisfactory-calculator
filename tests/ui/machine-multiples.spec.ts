import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import type { Plan } from '../../packages/domain/types';

const reinforced = catalog.recipes.find(r => r.id === 'reinforced-iron-plate')!.name;
const MARKS = 'satisfactory:construction:v1';

/** Заказ 7,5 усиленной пластины в минуту: два сборщика по 75%. */
async function open(page: Page, change: (plan: Plan) => void = () => {}) {
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets[0].rate = 7.5; change(plan);
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await build(page);
}
async function build(page: Page) {
  const heading = page.getByRole('heading', { name: 'Инструкция для строительства', exact: true });
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(heading).toBeVisible({ timeout: 30000 });
}
const block = (page: Page, name = reinforced) => page.locator('.production-step').filter({ has: page.locator('.step-title strong', { hasText: new RegExp(`^${name}$`) }) });
const copy = (page: Page, suffix: string) => page.getByRole('button', { name: `Скопировать: ${reinforced}: ${suffix}`, exact: true });
async function form(page: Page, name = reinforced) {
  const editor = block(page, name).locator('.machine-multiple');
  if (await editor.getAttribute('open') === null) await editor.locator('> summary').click();
  return editor;
}
const notice = (page: Page) => page.locator('.machine-multiple-notice');

test('правка блока: 4 сборщика на 37,5%, отметка на месте, возврат к расчётным числам', async ({ page }) => {
  await open(page);
  await expect(notice(page)).not.toContainText('вручную');
  const built = page.getByRole('checkbox', { name: `Построено: ${reinforced}`, exact: true });
  await built.check();
  const editor = await form(page);
  await expect(editor).toContainText('2 → 4 машины · 75% → 37,5% · 20,51 → 16,41 МВт');
  await expect(editor).toContainText('Отмечено построенными: 2. Им нужно выставить частоту 37,5%.');
  await editor.getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await expect(copy(page, 'число машин')).toHaveText('4');
  await expect(copy(page, 'частота')).toHaveText('37,5 %');
  await expect(copy(page, 'средняя мощность')).toHaveText('16,408 МВт');
  await expect(block(page)).toContainText('2 из 4');
  await expect(editor.getByRole('textbox', { name: 'Кратно' })).toBeFocused();
  await expect(notice(page)).toContainText('машин 2 → 4');
  await expect(notice(page)).toContainText('не оптимален');
  await expect(notice(page)).toContainText(`${reinforced}: 2 построенных, частота 37,5%`);
  await expect(page.locator('.status-badge.optimal')).toHaveCount(0);

  await page.reload(); await build(page);
  await expect(copy(page, 'число машин')).toHaveText('4');
  await expect(block(page)).toContainText('2 из 4');

  await built.check();
  await expect(notice(page)).toContainText('отметки снимутся у 2 машин');
  await notice(page).getByRole('button', { name: 'Вернуть расчётные числа', exact: true }).click();
  await expect(copy(page, 'число машин')).toHaveText('2');
  await expect(copy(page, 'частота')).toHaveText('75 %');
  await expect(block(page)).toContainText('2 из 2');
  await expect(notice(page)).toBeFocused();
  await expect(notice(page)).toContainText(`${reinforced}: 2 построенных, частота 75%`);
  expect(await page.evaluate(key => localStorage.getItem(key), MARKS)).not.toContain('multiples');
});

test('«Ко всем конструкторам» меняет все блоки конструкторов и не трогает сборщик', async ({ page }) => {
  await open(page);
  const constructors = page.locator('.production-step').filter({ has: page.locator('.step-title small', { hasText: /^Конструктор$/ }) });
  const count = await constructors.count();
  expect(count).toBeGreaterThan(1);
  const name = (await constructors.first().locator('.step-title strong').innerText()).trim();
  const editor = await form(page, name);
  await editor.getByRole('textbox', { name: 'Кратно' }).fill('5');
  await editor.getByRole('button', { name: new RegExp(`^Ко всем конструкторам · ${count} `) }).click();
  for (const text of await constructors.locator('> summary > span:nth-child(2)').allInnerTexts()) expect(Number(text) % 5).toBe(0);
  await expect(copy(page, 'число машин')).toHaveText('2');
});

test('лимит сборщиков не обходится и назван числами', async ({ page }) => {
  await open(page, plan => { plan.settings.buildingLimits = { assembler: 3 }; });
  const editor = await form(page);
  await expect(editor).toContainText('Лимит зданий «Сборщик» — 3, нужно 4.');
  await expect(editor.getByRole('button', { name: 'Только этот блок', exact: true })).toBeDisabled();
  await editor.getByRole('textbox', { name: 'Кратно' }).fill('3');
  await editor.getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await expect(copy(page, 'число машин')).toHaveText('3');
});

test('правка доступна с клавиатуры и помещается на 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const editor = block(page).locator('.machine-multiple');
  await editor.locator('> summary').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(editor.getByRole('textbox', { name: 'Кратно' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(copy(page, 'число машин')).toHaveText('4');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const button of await editor.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(24);
});

test('сохранённая правка, не прошедшая проверку, не ломает результат и убирается', async ({ page }) => {
  await open(page);
  const editor = await form(page);
  await editor.getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await page.evaluate(key => localStorage.setItem(key, localStorage.getItem(key)!.replace('"recipe:reinforced-iron-plate":4', '"recipe:gone":4')), MARKS);
  await page.reload(); await build(page);
  await expect(copy(page, 'число машин')).toHaveText('2');
  await expect(notice(page).getByRole('alert')).toContainText('применить нельзя');
  await notice(page).getByRole('button', { name: 'Убрать правку', exact: true }).click();
  await expect(notice(page).getByRole('alert')).toHaveCount(0);
  await expect(notice(page)).toBeFocused();
  await expect(notice(page).getByRole('status')).toHaveText('Показаны расчётные числа машин.');
});

test('возврат без отметок подтверждён в области, куда переходит фокус', async ({ page }) => {
  await open(page);
  await expect(notice(page)).toHaveText('');
  await (await form(page)).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await notice(page).getByRole('button', { name: 'Вернуть расчётные числа', exact: true }).press('Enter');
  await expect(copy(page, 'число машин')).toHaveText('2');
  await expect(notice(page)).toBeFocused();
  await expect(notice(page).getByRole('status')).toHaveText('Показаны расчётные числа машин.');
});

test('введённое N держится после смены заказа', async ({ page }) => {
  await open(page);
  await (await form(page)).getByRole('textbox', { name: 'Кратно' }).fill('5');
  await page.getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByRole('textbox', { name: 'Количество продукта 1', exact: true }).fill('5');
  await build(page);
  await expect(copy(page, 'число машин')).toHaveText('1');
  await expect((await form(page)).getByRole('textbox', { name: 'Кратно' })).toHaveValue('5');
});

test('добыча и схема: правка в добыче недоступна, схема показывает изменённое число', async ({ page }) => {
  await open(page);
  const extraction = page.locator('.production-panel').filter({ has: page.getByRole('heading', { name: 'Добытчики', exact: true }) }).locator('.machine-multiple').first();
  await extraction.locator('> summary').click();
  await expect(extraction).toContainText('Недоступно для добычи');
  await (await form(page)).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Схема строительства', exact: true })).toContainText(/×\s*4|4 шт|4 маш/);
});

test('две вкладки: вторая правка сверх общего лимита отклонена, первая остаётся', async ({ page, context }) => {
  // Конструкторов 3 + 3 + 2; одна правка до 4 даёт 9, две — 10.
  await open(page, plan => { plan.settings.buildingLimits = { constructor: 9 }; });
  const names = await page.locator('.production-step').filter({ has: page.locator('.step-title small', { hasText: /^Конструктор$/ }) })
    .filter({ has: page.locator('summary > span:nth-child(2)', { hasText: /^3$/ }) }).locator('.step-title strong').allInnerTexts();
  expect(names).toHaveLength(2);
  const other = await context.newPage();
  await other.goto('/'); await build(other);
  await (await form(page, names[0])).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  const second = await form(other, names[1]);
  await second.getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await expect(second).toContainText('Лимит зданий «Конструктор» — 9, нужно 10.');
  await expect(notice(other)).toContainText('1 блок, машин 3 → 4');
  await expect(notice(other).getByRole('alert')).toHaveCount(0);
  await other.reload(); await build(other);
  await expect(notice(other)).toContainText('1 блок, машин 3 → 4');
});

test('напоминание о частоте переживает правку другого блока и перезагрузку', async ({ page }) => {
  await open(page);
  await page.getByRole('checkbox', { name: `Построено: ${reinforced}`, exact: true }).check();
  await (await form(page)).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  const other = (await page.locator('.production-step').filter({ has: page.locator('.step-title small', { hasText: /^Конструктор$/ }) }).first().locator('.step-title strong').innerText()).trim();
  await (await form(page, other)).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await expect(notice(page)).toContainText(`${reinforced}: 2 построенных, частота 37,5%`);
  await page.reload(); await build(page);
  await expect(notice(page)).toContainText(`${reinforced}: 2 построенных, частота 37,5%`);
  await page.getByRole('checkbox', { name: `Построено: ${reinforced}`, exact: true }).check();
  await expect(notice(page)).toContainText(`${reinforced}: 4 построенных, частота 37,5%`);
});

test('блок ушёл из-под фильтра: фокус переходит на фильтр, а не теряется', async ({ page }) => {
  await open(page);
  await page.getByRole('checkbox', { name: `Построено: ${reinforced}`, exact: true }).check();
  await (await form(page)).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  for (const box of await page.locator('.production-step input[type="checkbox"]').all()) if (await box.getAttribute('aria-label') !== `Построено: ${reinforced}`) await box.check();
  await page.getByRole('group', { name: 'Показать' }).getByRole('button', { name: 'Следующие', exact: true }).click();
  await (await form(page)).getByRole('button', { name: 'Вернуть расчётное число: 2', exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');
});

test('отметка на схеме при правке не сбрасывает масштаб, карточку и фокус', async ({ page }) => {
  await open(page);
  await (await form(page)).getByRole('button', { name: 'Только этот блок', exact: true }).click();
  await page.getByRole('tab', { name: 'Схема', exact: true }).click();
  const graph = page.getByRole('region', { name: 'Схема строительства', exact: true }), zoom = graph.getByRole('button', { name: 'Масштаб 100 процентов', exact: true });
  await zoom.click();
  await graph.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await expect(zoom).toHaveText('110%');
  await graph.locator('[data-building-id="assembler"] .schematic-node-button').click();
  const box = graph.locator('.schematic-details').getByRole('checkbox', { name: /^Построено/ });
  await box.check();
  await expect(box).toBeChecked();
  await expect(zoom).toHaveText('110%');
  await expect(box).toBeFocused();
});
