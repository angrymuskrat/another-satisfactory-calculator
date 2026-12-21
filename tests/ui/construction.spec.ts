import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';

const reinforced = catalog.recipes.find(r => r.id === 'reinforced-iron-plate')!.name;
const copy = (page: Page, suffix: string) => page.getByRole('button', { name: `Скопировать: ${reinforced}: ${suffix}`, exact: true });
async function seed(page: Page) {
  const plan = createDefaultPlan(catalog); plan.settings.objective = 'smooth-power'; plan.mode = 'target'; plan.targets[0].rate = 7.5;
  plan.settings.peakPowerLimit = 100; plan.settings.powerReserve = 5;
  await page.addInitScript(value => {
    if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value));
  }, plan);
  await page.goto('/');
}
async function build(page: Page) {
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.locator('.status-badge.approximate').first()).toHaveText('Допустимое приближение', { timeout: 30000 });
  await expect(page.getByRole('heading', { name: 'Инструкция для строительства', exact: true })).toBeVisible();
}

test('7,5 пластин: две машины на 75%, работа 100%, независимые потоки, MW и материалы', async ({ page }) => {
  await seed(page); await build(page);
  await expect(copy(page, 'число машин')).toHaveText('2');
  await expect(copy(page, 'частота')).toHaveText('75 %');
  await expect(copy(page, 'активная доля времени')).toHaveText('100 %');
  // Два сборщика по 15 МВт на 75%: 30 × 0.75^log2(2.5).
  for (const label of ['средняя мощность', 'пиковая мощность']) {
    const power = Number((await copy(page, label).innerText()).replace(' МВт', '').replace(',', '.'));
    expect(power).toBeCloseTo(30 * .75 ** Math.log2(2.5), 2);
  }
  const product = catalog.items.find(i => i.id === 'reinforced-iron-plate')!.name;
  await expect(copy(page, `Выход, ${product}, одна активная машина`)).toHaveText('3,75 шт/мин');
  await expect(copy(page, `Выход, ${product}, группа в среднем`)).toHaveText('7,5 шт/мин');
  await expect(page.locator('.board-energy')).toContainText('65,64');
  await expect(page.locator('.energy-panel')).toContainText('100 − 5 − 69,39 = 25,61 МВт');
  const bill = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Материалы зданий', exact: true }) });
  await expect(bill).toContainText('Известна стоимость 14 из 14 физических машин');
  await expect(bill).toContainText('Все показанные здания учтены');
  // Eight constructors cost 16 plates; two assemblers cost another 16.
  await expect(bill.getByRole('button', { name: 'Скопировать: Материалы: ' + catalog.items.find(i => i.id === 'reinforced-iron-plate')!.name, exact: true })).toHaveText('32 шт');
});

test('ровная нагрузка сохраняется, подбирает частоту и устраняет простои без изменения заказа', async ({ page }) => {
  await seed(page);
  await page.getByText('Энергия и ограничения', { exact: true }).click();
  await expect(page.locator('.objective-description')).toContainText('Подбор частот для непрерывной работы');
  await expect(page.getByRole('combobox', { name: 'Порядок целей после выпуска', exact: true })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Активные ограничения' })).toContainText('здания → энергия с подбором частот');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).settings.objective)).toBe('smooth-power');
  await page.reload();
  await page.getByText('Энергия и ограничения', { exact: true }).click();
  await expect(page.locator('.objective-description')).toContainText('Подбор частот для непрерывной работы');
  await build(page);
  await expect(copy(page, 'частота')).toHaveText('75 %');
  await expect(copy(page, 'активная доля времени')).toHaveText('100 %');
  await expect(page.locator('.energy-panel')).toContainText('Незагруженная мощность производств');
  await expect(page.getByLabel('Количество продукта 1', { exact: true })).toHaveValue('7.5');
});

test('отметки переживают перезагрузку и другую конфигурацию, не переходя на изменённый выпуск', async ({ page }) => {
  await seed(page); await build(page);
  const built = page.getByRole('checkbox', { name: `Построено: ${reinforced}`, exact: true });
  await built.check();
  await page.reload(); await build(page); await expect(built).toBeChecked();
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByLabel('Количество продукта 1', { exact: true }).fill('5');
  await expect(page.getByRole('heading', { name: 'Инструкция для строительства', exact: true })).toHaveCount(0);
  await build(page); await expect(built).not.toBeChecked();
  await built.check();
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Цели и ограничения', exact: true }).click();
  await page.getByLabel('Количество продукта 1', { exact: true }).fill('7,5');
  await build(page); await expect(built).toBeChecked();
  await page.reload(); await build(page); await expect(built).toBeChecked();
});

test('отказ буфера обмена даёт ошибку и точное число для ручного копирования', async ({ page }) => {
  await seed(page); await build(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } } }));
  await copy(page, 'частота').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось скопировать' })).toBeVisible();
  const manual = page.getByLabel(`Число для ручного копирования: ${reinforced}: частота`, { exact: true });
  await expect(manual).toHaveValue('75');
});

test('переключатель вида содержит ровно «Инструкция» и «Схема»', async ({ page }) => {
  await seed(page); await build(page);
  const views = page.getByRole('tablist', { name: 'Вид строительства', exact: true });
  await expect(views.getByRole('tab')).toHaveText(['Инструкция', 'Схема']);
  await expect(views.getByRole('tab', { name: 'Инструкция', exact: true })).toHaveAttribute('aria-selected', 'true');
  await views.getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Схема строительства', exact: true })).toBeVisible();
  await expect(views.getByRole('tab', { name: 'Схема', exact: true })).toHaveAttribute('aria-selected', 'true');
  await views.getByRole('tab', { name: 'Инструкция', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Инструкция для строительства', exact: true })).toBeVisible();
});

test('вкладки вида переключаются стрелками, Home и End, панель подписана активной вкладкой', async ({ page }) => {
  await seed(page); await build(page);
  const views = page.getByRole('tablist', { name: 'Вид строительства', exact: true });
  const instruction = views.getByRole('tab', { name: 'Инструкция', exact: true }), schematic = views.getByRole('tab', { name: 'Схема', exact: true });
  await expect(schematic).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('tabpanel', { name: 'Инструкция', exact: true })).toBeVisible();
  await instruction.focus();
  await page.keyboard.press('ArrowRight');
  await expect(schematic).toHaveAttribute('aria-selected', 'true');
  await expect(schematic).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'Схема', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(instruction).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(schematic).toBeFocused();
  await page.keyboard.press('Home');
  await expect(instruction).toHaveAttribute('aria-selected', 'true');
  await expect(instruction).toBeFocused();
});

test('группы блока по ленте: строка у конструкторов раскрывается клавишей Enter, на 390 px нет горизонтальной прокрутки', async ({ page }) => {
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets[0].itemId = 'iron-plate'; plan.targets[0].rate = 1540;
  plan.settings.objective = 'smooth-power'; plan.settings.peakPowerLimit = 1000000; plan.settings.powerReserve = 0; plan.settings.beltId = 'belt5'; plan.settings.resourcePolicy = 'unlimited-unlisted';
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.getByRole('heading', { name: 'Инструкция для строительства', exact: true })).toBeVisible({ timeout: 30000 });
  const summary = page.locator('.belt-groups > summary').filter({ hasText: /^Разделить на \d+ групп/ }).first();
  await expect(summary).toBeVisible();
  const group = summary.locator('..');
  await expect(group).not.toHaveAttribute('open', '');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(group).toHaveAttribute('open', '');
  await expect(group).toContainText('Теснее всего');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('фильтр инструкции: группа, ушедшая из списка после отметки, отдаёт фокус соседней, пустой список — переключателю, «Показать все» — кнопке «Все»', async ({ page }) => {
  await seed(page); await build(page);
  const filter = page.getByRole('group', { name: 'Показать', exact: true });
  const focused = page.locator(':focus');
  const builtBox = /^Построено: /;
  await filter.getByRole('button', { name: 'Следующие', exact: true }).click();
  const first = page.locator('.production-step .step-details input[type="checkbox"]').first();
  const firstName = (await first.getAttribute('aria-label'))!;
  await first.focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: firstName, exact: true })).toHaveCount(0);
  await expect(focused).toHaveAttribute('aria-label', builtBox);
  const secondName = (await focused.getAttribute('aria-label'))!;
  expect(secondName).not.toBe(firstName);
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: secondName, exact: true })).toHaveCount(0);

  await filter.getByRole('button', { name: 'Построенные', exact: true }).click();
  await expect(page.locator('.production-step')).toHaveCount(2);
  await page.getByRole('checkbox', { name: firstName, exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: firstName, exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: secondName, exact: true })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('.production-step')).toHaveCount(0);
  await expect(filter.getByRole('button', { name: 'Построенные', exact: true })).toBeFocused();

  await page.getByRole('button', { name: 'Показать все', exact: true }).click();
  await expect(filter.getByRole('button', { name: 'Все', exact: true })).toBeFocused();
  await expect(filter.getByRole('button', { name: 'Все', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
