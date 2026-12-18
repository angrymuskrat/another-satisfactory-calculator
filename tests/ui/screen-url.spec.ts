import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';

const screen = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const views = (page: Page) => page.getByRole('tablist', { name: 'Вид строительства', exact: true });

async function calculate(page: Page) {
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets[0].rate = 7.5;
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(views(page)).toBeVisible({ timeout: 30_000 });
}

test('экран пишется в адрес и открывается после перезагрузки', async ({ page }) => {
  await page.goto('/');
  await screen(page, 'Рецепты').click();
  await expect(page).toHaveURL(/\?screen=recipes$/);
  await page.reload();
  await expect(screen(page, 'Рецепты')).toHaveAttribute('aria-current', 'page');
});

test('«Назад» возвращает прошлые экраны по порядку', async ({ page }) => {
  await page.goto('/');
  await screen(page, 'Рецепты').click();
  await screen(page, 'Технологии').click();
  await page.goBack();
  await expect(screen(page, 'Рецепты')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(screen(page, 'Цели и ограничения')).toHaveAttribute('aria-current', 'page');
  expect(new URL(page.url()).search).toBe('');
});

test('неизвестный экран открывает «Цели и ограничения» и не переписывает адрес', async ({ page }) => {
  await page.goto('/?screen=nope');
  await expect(screen(page, 'Цели и ограничения')).toHaveAttribute('aria-current', 'page');
  expect(new URL(page.url()).search).toBe('?screen=nope');
});

test('вид «Схема» пишется в адрес, «Назад» возвращает «Инструкцию»', async ({ page }) => {
  await calculate(page);
  await views(page).getByRole('tab', { name: 'Схема', exact: true }).click();
  await expect(page).toHaveURL(/screen=results&view=schematic/);
  await page.goBack();
  await expect(views(page).getByRole('tab', { name: 'Инструкция', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.goForward();
  await expect(views(page).getByRole('tab', { name: 'Схема', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('якорь переработки не сбрасывает экран результатов', async ({ page }) => {
  await calculate(page);
  await page.evaluate(() => { location.hash = 'residue-heavy-oil-residue'; });
  await expect(page).toHaveURL(/\?screen=results#residue-heavy-oil-residue$/);
  await expect(screen(page, 'Результаты')).toHaveAttribute('aria-current', 'page');
});

test('предпросмотр заказа не трогает адрес и историю экранов', async ({ page }) => {
  await page.goto('/');
  await screen(page, 'Рецепты').click();
  const before = await page.evaluate(() => history.length);
  await page.evaluate(() => { location.hash = 'order=1.gz.bad'; });
  await expect(page.getByRole('alert')).toContainText('повреждена');
  expect(new URL(page.url()).search).toBe('?screen=recipes');
  expect(new URL(page.url()).hash).toBe('#order=1.gz.bad');
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
});

for (const [hidden, title] of [['profiles', 'Профили'], ['worlds', 'Миры и фабрики']] as const) {
  test(`«Назад» в заказе по ссылке не открывает «${title}»`, async ({ page, browser, baseURL }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Поделиться заказом' }).click();
    const field = page.getByRole('textbox', { name: 'Ссылка на заказ' });
    await expect(field).toHaveValue(/#order=1\./);
    const link = new URL(await field.inputValue());
    link.search = `?screen=${hidden}`;
    const receiver = await browser.newContext({ baseURL });
    try {
      const other = await receiver.newPage();
      const api: string[] = [];
      other.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url()); });
      await other.goto(link.href);
      await other.getByRole('button', { name: 'Расширенные настройки' }).click();
      await expect(screen(other, 'Цели и ограничения')).toHaveAttribute('aria-current', 'page');
      await other.goBack();
      await expect(other.getByRole('heading', { level: 1 })).not.toHaveText(title);
      await expect(screen(other, 'Цели и ограничения')).toHaveAttribute('aria-current', 'page');
      await expect(other.getByRole('button', { name: 'Вернуться к своей фабрике' })).toBeVisible();
      expect(new URL(other.url()).hash).toBe(link.hash);
      expect(api).toEqual([]);
    } finally {
      await receiver.close();
    }
  });
}
