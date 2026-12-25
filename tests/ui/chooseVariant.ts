import { expect, type Locator, type Page } from '@playwright/test';

/** Accepts the maximum/compact proposal; it may be solved after the other cards.
 * A lone solved variant is shown on its own once the search ends, so its card can vanish before the click. */
export async function chooseMaximum(page: Page) {
  const title = page.getByRole('heading', { name: /^(Уточнение · )?(Максимальный выпуск|Компактный план)( · приближённо)?$/ });
  const choice = page.getByRole('columnheader').or(page.getByRole('article')).filter({ has: title }).getByRole('button', { name: 'Использовать вариант', exact: true });
  const accept = page.getByRole('button', { name: 'Принять вариант', exact: true });
  await expect(choice.or(accept).or(page.locator('.result-board')).or(page.locator('.result-problem')).or(page.locator('.results-column .alert.error')).first()).toBeVisible({ timeout: 30000 });
  if (await accept.isVisible()) await accept.click();
  else if (await choice.isVisible()) await choice.click({ timeout: 5000 }).catch(async () => { if (await accept.isVisible()) await accept.click(); });
}

/** Once the search ends the first solved variant is shown by itself; tests of the cards return to them. */
export async function showVariantCards(page: Page, timeout = 30000) {
  await expect(page.getByRole('button', { name: 'Рассчитать', exact: true })).toBeVisible({ timeout });
  await page.getByRole('button', { name: 'Вернуться к вариантам', exact: true }).click({ timeout: 3000 }).catch(() => {});
}

/** Контейнер варианта на текущей ширине: шапка столбца таблицы от 851 px, карточка до 850 px. */
export function variantContainer(page: Page, title: string) {
  const wide = (page.viewportSize()?.width ?? 1280) > 850;
  return wide
    ? page.getByRole('columnheader').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    : page.getByRole('article', { name: title, exact: true });
}

export async function variantCell(page: Page, title: string, row: Locator) {
  const headers = page.getByRole('columnheader');
  const names = await headers.evaluateAll((nodes, wanted) => nodes.map(node => !!node.querySelector('h3') && [...node.querySelectorAll('h3')].some(h => h.textContent === wanted)), title);
  const index = names.indexOf(true);
  expect(index, `в шапке таблицы нет варианта «${title}»`).toBeGreaterThan(0);
  return row.getByRole('cell').nth(index - 1);
}
