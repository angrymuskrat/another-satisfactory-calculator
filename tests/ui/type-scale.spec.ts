import { catalog } from './catalog';
import { chooseMaximum } from './chooseVariant';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';

// 40 — крупное число табло `--board-number`, отдельный токен вне шкалы текста.
const SCALE_AT_14 = [12, 13, 14, 17, 22, 25, 28, 40];
const rootSize = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);

// Холсты схем рисуются в px своей раскладки и в шкалу интерфейса не входят.
const offScale = (page: Page) => page.evaluate(scale => {
  const found = new Set<string>();
  for (const element of document.querySelectorAll<HTMLElement>('main *, nav *, header *')) {
    if (element.closest('.schematic-canvas, svg') || !element.checkVisibility()) continue;
    if (![...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())) continue;
    const size = Math.round(parseFloat(getComputedStyle(element).fontSize) * 10) / 10;
    if (!scale.some(step => Math.abs(step - size) < 0.1)) found.add(`${size}px ${element.tagName.toLowerCase()}.${element.className}`);
  }
  return [...found];
}, SCALE_AT_14);

async function open(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.lazy-screen-loading')).toHaveCount(0);
}

test('корень 14 px до 1600 и 15 px шире', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  expect(await rootSize(page)).toBe('14px');
  await page.setViewportSize({ width: 1920, height: 1080 });
  expect(await rootSize(page)).toBe('15px');
});

test('интерфейс крупнеет вместе со шрифтом браузера', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 20 } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  expect(await rootSize(page)).toBe('17.5px');
});

test('на основных экранах текст только из шкалы', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets[0].rate = 7.5;
  await page.addInitScript(value => { if (!localStorage.getItem('ficsit-plan-v1')) localStorage.setItem('ficsit-plan-v1', JSON.stringify(value)); }, plan);
  await page.goto('/');
  const failures: string[] = [];
  const check = async (screen: string) => failures.push(...(await offScale(page)).map(f => `${screen}: ${f}`));
  await check('Цели');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await chooseMaximum(page);
  await expect(page.getByRole('tablist', { name: 'Вид строительства' })).toBeVisible({ timeout: 60_000 });
  await check('Результаты');
  for (const screen of ['Рецепты', 'Технологии']) { await open(page, screen); await check(screen); }
  expect(failures).toEqual([]);
});
