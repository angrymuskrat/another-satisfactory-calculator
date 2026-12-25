import { expect, test, type Page } from '@playwright/test';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Основная навигация' });
async function openScreen(page: Page, name: string) {
  await nav(page).getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.lazy-screen-loading')).toHaveCount(0);
}

test('подвал — отдельный ориентир после main; переключатели и флажки не меньше 24 px; активный пункт без шеврона', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  const footer = page.getByRole('contentinfo');
  await expect(footer).toHaveCount(1);
  expect(await footer.evaluate(node => !!node.closest('main'))).toBe(false);
  const mainBox = (await page.locator('main .page-heading').boundingBox())!;
  const footerBox = (await footer.boundingBox())!;
  expect(Math.abs(footerBox.x - mainBox.x)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('complementary', { name: 'Активные ограничения' }).locator('details')).toHaveAttribute('open', '');

  await expect(nav(page).locator('[aria-current="page"] svg')).toHaveCount(1);
  await openScreen(page, 'Рецепты');
  for (const selector of ['.recipe-card .switch', '.catalog-toolbar .setup-check', 'details.recipe-group > summary']) {
    const box = (await page.locator(selector).first().boundingBox())!;
    expect(box.height, selector).toBeGreaterThanOrEqual(24);
    expect(box.width, selector).toBeGreaterThanOrEqual(24);
  }
});

test('«Технологии»: включённое здание без акцентной заливки, выключенное приглушено, генератор показывает выработку', async ({ page }) => {
  await page.goto('/');
  await openScreen(page, 'Технологии');
  const tile = (name: string) => page.locator('.building-tile').filter({ has: page.getByText(name, { exact: true }) });
  const constructor = tile('Конструктор');
  const accentSoft = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--accent-soft)';
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return value;
  });
  expect(await constructor.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(accentSoft);
  await page.getByRole('checkbox', { name: 'Доступно: Конструктор', exact: true }).uncheck();
  await expect(constructor).toHaveClass(/\boff\b/);

  const generator = tile('Угольный генератор');
  await expect(generator).toContainText('Вырабатывает 75 МВт при 100%');
  await expect(generator).not.toContainText('Мощность зависит от рецепта');

  const pressurizer = tile('Нагнетатель давления скважины');
  await expect(pressurizer).toContainText('150 МВт при 100%');
  await expect(pressurizer.locator('.item-icon img')).toBeVisible();
  await expect(tile('Экстрактор скважины')).toContainText('Своей энергии не потребляет');
  await expect(tile('Экстрактор скважины').locator('.item-icon img')).toBeVisible();
  await pressurizer.getByText('Нагнетатель давления скважины', { exact: true }).click();
  await expect(pressurizer.getByRole('checkbox')).not.toBeChecked();
  await expect(pressurizer).toHaveClass(/\boff\b/);
});

test('«Миры»: без повтора заголовка, одна главная кнопка в секции, поле названия очищается после создания', async ({ page }) => {
  await page.goto('/');
  await openScreen(page, 'Миры и фабрики');
  await expect(page.getByRole('heading', { level: 2, name: 'Миры и фабрики', exact: true })).toHaveCount(0);
  for (const section of await page.locator('.worlds-view fieldset').all()) {
    expect(await section.locator(':scope > .toolbar-actions .primary-button, :scope > div > .primary-button').count()).toBeLessThanOrEqual(1);
  }
  const name = page.getByRole('textbox', { name: 'Название мира', exact: true });
  await name.fill('Северная база');
  await page.getByRole('button', { name: 'Создать пустой мир', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Северная база', exact: true })).toBeVisible();
  await expect(page.getByText(/^Версия 1 · рецептов/)).toBeVisible();
  await expect(name).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Создать пустой мир', exact: true })).toBeDisabled();
});

test('«Профили» у гостя: заголовок «Вход» и переход к мирам из пустой панели', async ({ page }) => {
  await page.goto('/');
  await openScreen(page, 'Профили');
  await expect(page.getByRole('heading', { level: 2, name: 'Вход', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть «Миры и фабрики»', exact: true }).click();
  await expect(nav(page).getByRole('button', { name: 'Миры и фабрики', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('подтверждение сброса — опасная кнопка; «Загрузить заново» — обычная второстепенная', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Сбросить план', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Начать с исходного плана?' }).getByRole('button', { name: 'Сбросить', exact: true });
  await expect(confirm).toHaveClass(/danger-button/);
  await page.keyboard.press('Escape');
  await openScreen(page, 'Миры и фабрики');
  await expect(page.getByRole('button', { name: 'Загрузить рабочее пространство заново', exact: true })).toHaveClass(/secondary-button/);
});

test('«Разделители» 390: неверный ввод отмечен у поля', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openScreen(page, 'Схемы разделителей');
  const schemes = page.getByRole('region', { name: 'Деление на равные потоки' });

  const trial = schemes.getByLabel('Пробный вход, предметов/мин');
  await trial.fill('-5');
  await expect(trial).toHaveAttribute('aria-invalid', 'true');
  await expect(schemes.getByRole('alert')).toHaveClass(/form-error/);
});
