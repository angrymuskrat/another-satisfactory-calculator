import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page) => {
  await page.getByRole('button', { name: 'Схемы разделителей', exact: true }).click({ timeout: 5000 });
  return page.getByRole('region', { name: 'Деление на равные потоки' });
};

test('равные потоки: схема, выходы, перегрузка ленты; план не меняется, worker не запускается', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ficsit-plan-v1'))).not.toBeNull();
  const original = await page.evaluate(() => localStorage.getItem('ficsit-plan-v1'));
  const schemes = await open(page);
  const count = schemes.getByLabel('Число равных потоков');
  await expect(count).toHaveValue('2');
  await expect(count.locator('option')).toHaveText(['2', '3', '4', '6', '8', '9', '12', '16', '18', '24', '27', '36', '54', '81']);
  await expect(schemes).toContainText('нужна возвратная лента');
  const table = schemes.getByRole('region', { name: 'Конечные выходы', exact: true }).getByRole('table');
  await expect(schemes.getByRole('table', { name: 'Конечные выходы' })).toHaveCount(0);
  await expect(table.locator('th[scope="col"]')).toHaveText(['Выход', 'Доля входа', '%']);
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table).toContainText('50');
  await expect(schemes.getByRole('img', { name: 'Граф распределения' })).toBeVisible();
  await schemes.getByText('Все соединения', { exact: true }).click();
  const connections = schemes.getByRole('list', { name: 'Соединения распределения' }).getByRole('listitem');
  await expect(connections).toHaveCount(3);
  await schemes.getByLabel('Пробный вход, предметов/мин').fill('120');
  await schemes.getByLabel('Пропускная способность ленты, предметов/мин').fill('60');
  await expect(schemes.getByRole('alert')).toContainText('Превышена пропускная способность');
  await schemes.getByLabel('Пропускная способность ленты, предметов/мин').fill('120');
  await expect(schemes.getByText('Все участки укладываются в пропускную способность.')).toBeVisible();

  await count.selectOption('6');
  await expect(schemes.getByText('Разделителей: 3.', { exact: false })).toBeVisible();
  await expect(schemes.locator('.splitter-node.split')).toHaveCount(3);
  await expect(table.getByRole('row')).toHaveCount(7);
  await expect(table.getByRole('row').nth(1)).toContainText('1/6');
  await expect(table.getByRole('row').nth(1)).toContainText('20');
  await expect(connections).toHaveCount(9);
  expect(await page.evaluate(() => localStorage.getItem('ficsit-plan-v1'))).toBe(original);
  expect(workers).toEqual([]);
  await page.screenshot({ path: 'output/playwright/splitter-schemes-6.png', fullPage: true });
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`${viewport.width}: крупная схема прокручивается внутри панели с клавиатуры, вход виден`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const navigation = page.getByRole('button', { name: 'Схемы разделителей', exact: true });
    await navigation.focus();
    await page.keyboard.press('Enter');
    const schemes = page.getByRole('region', { name: 'Деление на равные потоки' });
    const count = schemes.getByLabel('Число равных потоков');
    await expect(count).toBeVisible();
    await page.screenshot({ path: `output/playwright/splitter-schemes-2-${viewport.width}.png`, fullPage: true });
    await count.focus();
    await page.keyboard.press('End');
    await expect(count).toHaveValue('81');
    await expect(schemes.getByRole('region', { name: 'Конечные выходы', exact: true }).getByRole('row')).toHaveCount(82);
    for (const name of ['Конечные выходы', 'Прокручиваемая схема']) {
      const area = schemes.getByRole('region', { name, exact: true });
      await area.focus();
      await expect(area).toBeFocused();
      const before = await area.evaluate(element => element.scrollTop);
      await page.keyboard.press('PageDown');
      await expect.poll(() => area.evaluate(element => element.scrollTop)).toBeGreaterThan(before);
      expect(await area.evaluate(element => element.clientHeight)).toBeLessThanOrEqual(520);
    }
    await count.selectOption('54');
    const graph = schemes.getByRole('region', { name: 'Прокручиваемая схема', exact: true });
    await expect(graph.locator('.splitter-node.input')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await count.selectOption('81');
    await graph.scrollIntoViewIfNeeded();
    await expect(graph.locator('.splitter-node.input')).toBeInViewport();
    await page.screenshot({ path: `output/playwright/splitter-schemes-81-${viewport.width}.png` });
  });
}
