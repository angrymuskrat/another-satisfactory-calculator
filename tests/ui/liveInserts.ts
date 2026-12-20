import type { Page } from '@playwright/test';

/** Область role=status, созданная или получившая роль уже с текстом, многие экранные дикторы не объявляют. */
export async function watchLiveInserts(page: Page) {
  await page.addInitScript(() => {
    const inserts: string[] = [];
    (window as unknown as { liveInserts: string[] }).liveInserts = inserts;
    const watched = /Решаем|Подбираем|Считаем заказ|Варианты появляются|Выберите вариант|Подбор завершён|Отчёт восстановлен из браузера|Отчёт слишком большой|Браузер не сохранил отчёт|Сохранённый отчёт повреждён|Число скопировано|Требуется пересчёт/;
    const check = (region: Element) => {
      const copy = region.cloneNode(true) as Element;
      copy.querySelectorAll('[aria-hidden="true"]').forEach(hidden => hidden.remove());
      const text = copy.textContent ?? '';
      if (watched.test(text)) inserts.push(text);
    };
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') {
          if (record.target instanceof Element && record.target.getAttribute('role') === 'status') check(record.target);
          continue;
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches('[role="status"]')) check(node);
          node.querySelectorAll('[role="status"]').forEach(check);
        }
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['role'] });
  });
}

export const liveInserts = (page: Page) => page.evaluate(() => (window as unknown as { liveInserts: string[] }).liveInserts);
