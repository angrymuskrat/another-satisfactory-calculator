import { readFileSync } from 'node:fs';
import { catalog } from './catalog';
import { expect, test, type Page } from '@playwright/test';
import { createDefaultPlan } from '../../packages/domain/defaults';
import { emptyWorkspace } from '../../packages/domain/worlds';
import { en } from '../../apps/web/src/i18n/en';
import { ru } from '../../apps/web/src/i18n/ru';
import { LOCALE_KEY } from '../../apps/web/src/i18n/locales';
import { parseCatalogPlan } from '../../apps/web/src/planStorage';

type Pack = typeof en;
const FACTORY = 'Тестовая фабрика';

/** The plan of `construction.spec.ts`: 7.5 reinforced plates per minute with smooth power. */
function storedPlan() {
  const plan = createDefaultPlan(catalog); plan.settings.objective = 'smooth-power'; plan.mode = 'target'; plan.targets[0].rate = 7.5;
  plan.settings.peakPowerLimit = 100; plan.settings.powerReserve = 5;
  return plan;
}

async function seedPlan(page: Page, raw: string) {
  await page.addInitScript(value => {
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('ficsit-plan-v1', value); }
  }, raw);
}

/** Counts solver workers the page starts; the product code is not touched. */
async function countSolverWorkers(page: Page) {
  await page.addInitScript(() => {
    const Original = window.Worker;
    const counted = window as unknown as { solverWorkers: number };
    counted.solverWorkers = 0;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (String(url).includes('solver.worker')) counted.solverWorkers++;
      }
    };
  });
}
const solverWorkers = (page: Page) => page.evaluate(() => (window as unknown as { solverWorkers: number }).solverWorkers);

async function calculate(page: Page, t: Pack) {
  await page.getByRole('button', { name: t.app.calculate, exact: true }).click();
  const choice = page.getByRole('button', { name: t.productionVariants.useVariant, exact: true }).first();
  const accept = page.getByRole('button', { name: t.productionVariants.acceptVariant, exact: true });
  await expect(choice.or(accept).or(page.locator('.result-board')).first()).toBeVisible({ timeout: 30000 });
  if (await accept.isVisible()) await accept.click();
  else if (await choice.isVisible()) await choice.click({ timeout: 5000 }).catch(async () => { if (await accept.isVisible()) await accept.click(); });
  await expect(page.locator('.result-board')).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('button', { name: t.app.calculate, exact: true })).toBeVisible({ timeout: 30000 });
}

/** Visible Cyrillic outside `lang="ru"` elements, in text and in title/aria-label/placeholder/alt. */
async function cyrillic(page: Page, allowed: string[] = [FACTORY]) {
  return page.evaluate(allowed => {
    const found: string[] = [];
    const clean = (text: string) => allowed.reduce((rest, value) => rest.split(value).join(''), text);
    const check = (text: string | null, where: string) => {
      if (text && /[Ѐ-ӿ]/.test(clean(text))) found.push(`${where}: ${text.trim().slice(0, 160)}`);
    };
    const exempt = (element: Element) => !!element.closest('[lang="ru"]');
    const visible = (element: Element) => element.checkVisibility({ visibilityProperty: true });
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || exempt(parent) || parent.closest('script, style')) continue;
      const host = parent.closest('option') ? parent.closest('select')! : parent;
      if (visible(host)) check(node.textContent, '<' + parent.tagName.toLowerCase() + '>');
    }
    for (const element of document.body.querySelectorAll('[title], [aria-label], [placeholder], [alt], input[value]')) {
      if (exempt(element) || !visible(element)) continue;
      for (const name of ['title', 'aria-label', 'placeholder', 'alt']) check(element.getAttribute(name), `${element.tagName.toLowerCase()}[${name}]`);
      if (element instanceof HTMLInputElement && element.type !== 'text') check(element.value, 'input value');
    }
    check(document.title, 'title');
    check(document.querySelector('meta[name="description"]')?.getAttribute('content') ?? null, 'meta description');
    return found;
  }, allowed);
}

async function openEveryDetails(page: Page) {
  await page.evaluate(() => { for (const details of document.querySelectorAll('main details')) (details as HTMLDetailsElement).open = true; });
}

async function expectEnglish(page: Page, screen: string) {
  await openEveryDetails(page);
  expect(await cyrillic(page), screen).toEqual([]);
}

const nav = (page: Page, t: Pack, id: keyof Pack['app']['nav']) =>
  page.getByRole('navigation', { name: t.app.navLabel }).getByRole('button', { name: t.app.nav[id].name, exact: true }).click();

const triggerName = (t: Pack) => t.app.languageButton(t === ru ? 'RU' : 'EN', t.locale.name);

async function chooseLanguage(page: Page, current: Pack, label: string) {
  await page.getByRole('button', { name: triggerName(current), exact: true }).click();
  await page.getByRole('button', { name: label, exact: true }).click();
}

test.describe('английский браузер', () => {
  test.use({ locale: 'en-US' });

  test('интерфейс английский; title, description и lang — на языке интерфейса', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText(en.app.nav.planner.name);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(en.app.documentTitle);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', en.app.documentDescription);
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBeNull();
  });

  test('обход экранов: видимого русского текста нет, кроме имени фабрики и заметок с lang="ru"', async ({ page }) => {
    test.setTimeout(180_000);
    const plan = storedPlan(); plan.name = FACTORY;
    await seedPlan(page, JSON.stringify(plan));
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText(en.app.nav.planner.name);
    await expectEnglish(page, 'goals');
    // The detector itself finds Russian once the interface is Russian.
    await chooseLanguage(page, en, 'Русский');
    expect((await cyrillic(page)).length).toBeGreaterThan(0);
    await chooseLanguage(page, ru, 'English');
    await page.evaluate(key => localStorage.removeItem(key), LOCALE_KEY);

    await page.getByRole('button', { name: triggerName(en), exact: true }).click();
    await expect(page.getByRole('button', { name: 'Русский', exact: true })).toBeVisible();
    expect(await cyrillic(page), 'language menu').toEqual([]);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: en.app.resetPlan, exact: true }).click();
    await expect(page.getByRole('dialog', { name: en.app.resetTitle })).toBeVisible();
    expect(await cyrillic(page), 'reset dialog').toEqual([]);
    await page.getByRole('button', { name: en.app.cancel, exact: true }).click();

    await page.getByRole('button', { name: en.quickOrder.title, exact: true }).click();
    const quick = page.getByRole('region', { name: en.quickOrder.title });
    await quick.getByRole('button', { name: en.quickOrder.calculateOrder, exact: true }).click();
    await expect(quick.getByRole('region', { name: en.quickOrder.resultLabel })).toBeVisible({ timeout: 30000 });
    await expectEnglish(page, 'quick order');
    await page.getByRole('button', { name: en.quickOrder.title, exact: true }).click();

    for (const id of ['recipes', 'technologies', 'splitters', 'worlds', 'profiles'] as const) {
      await nav(page, en, id);
      await expect(page.locator('h1')).toHaveText(en.app.nav[id].name);
      await page.waitForLoadState('networkidle');
      await expectEnglish(page, id);
    }

    await nav(page, en, 'worlds');
    await page.getByRole('button', { name: en.worlds.createWorld, exact: true }).click();
    await page.getByRole('button', { name: en.worlds.editProgress(en.worlds.newWorldName), exact: true }).click();
    await expectEnglish(page, 'world editor');
    await page.getByRole('button', { name: en.worlds.cancelDraft, exact: true }).click();

    await nav(page, en, 'planner');
    await calculate(page, en);
    await expectEnglish(page, 'result and instructions');
    await page.getByRole('tablist', { name: en.construction.viewLabel }).getByRole('tab', { name: en.construction.viewSchematic, exact: true }).click();
    await expect(page.getByRole('heading', { name: en.schematic.title, exact: true }).first()).toBeVisible();
    await expectEnglish(page, 'schematic');
  });

  test('быстрый заказ в расширенных настройках называется по-английски', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: en.quickOrder.title, exact: true }).click();
    await page.getByRole('region', { name: en.quickOrder.title }).getByRole('button', { name: en.quickOrder.advanced, exact: true }).click();
    await expect(page.getByRole('textbox', { name: en.app.planNameLabel, exact: true })).toHaveValue('Iron Plate');
    await chooseLanguage(page, en, 'Русский');
    await expect(page.getByRole('textbox', { name: ru.app.planNameLabel, exact: true })).toHaveValue('Iron Plate');
  });

  test('месторасположение de-DE тоже даёт английский', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale: 'de-DE', baseURL });
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('h1')).toHaveText(en.app.nav.planner.name);
    await context.close();
  });

  test('неизвестный сохранённый язык: язык браузера, ключ не меняется', async ({ page }) => {
    await page.addInitScript(key => localStorage.setItem(key, 'de'), LOCALE_KEY);
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText(en.app.nav.planner.name);
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('de');
  });

  test('поиск «железная пластина» на английском находит предмет', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: en.planner.product(1), exact: true }).click();
    await page.getByRole('textbox', { name: en.controls.searchLabel(en.planner.product(1)) }).fill('железная пластина');
    await expect(page.getByRole('dialog').getByRole('button', { name: /^Iron Plate/ })).toBeVisible();
  });
});

test.describe('переключатель', () => {
  test('клавиатура: Tab, Enter, Escape с возвратом фокуса, aria-current; выбор сохраняется после перезагрузки', async ({ page }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: triggerName(ru), exact: true });
    await trigger.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    const current = page.getByRole('button', { name: 'Русский', exact: true });
    await expect(current).toHaveAttribute('aria-current', 'true');
    await expect(current).toBeFocused();
    await expect(page.getByRole('button', { name: 'English', exact: true })).not.toHaveAttribute('aria-current');
    await page.keyboard.press('Escape');
    await expect(current).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'English', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('h1')).toHaveText(en.app.nav.planner.name);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(en.app.documentTitle);
    await expect(page.getByRole('button', { name: triggerName(en), exact: true })).toBeFocused();
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('en');

    await chooseLanguage(page, en, 'Русский');
    await page.reload();
    await expect(page.locator('h1')).toHaveText(ru.app.nav.planner.name);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page).toHaveTitle(ru.app.documentTitle);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', ru.app.documentDescription);
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('ru');
  });

  test('видимый код языка входит в имя кнопки', async ({ page }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: triggerName(ru), exact: true });
    await expect(trigger).toContainText('RU');
    expect(triggerName(ru)).toMatch(/^RU\b/);
    expect(triggerName(en)).toMatch(/^EN\b/);
  });

  test('при закрытом меню стрелки не перехватываются, а Escape всплывает дальше', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
      const seen: { key: string; prevented: boolean }[] = [];
      (window as unknown as { seenKeys: typeof seen }).seenKeys = seen;
      document.addEventListener('keydown', e => seen.push({ key: e.key, prevented: e.defaultPrevented }));
    });
    await page.getByRole('button', { name: triggerName(ru), exact: true }).focus();
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape']) await page.keyboard.press(key);
    const seen = await page.evaluate(() => (window as unknown as { seenKeys: { key: string; prevented: boolean }[] }).seenKeys);
    expect(seen).toEqual(['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].map(key => ({ key, prevented: false })));
  });

  test('уже показанные уведомления и редактор партии перерисовываются на новом языке', async ({ page }) => {
    await seedPlan(page, JSON.stringify(storedPlan()));
    await page.goto('/');
    const field = page.getByRole('textbox', { name: ru.planner.quantityOf(1), exact: true });
    await field.fill('abc');
    await field.blur();
    const notice = page.locator('.number-notice').filter({ hasText: /\S/ }).first();
    await expect(notice).toBeVisible();
    const russian = await notice.innerText();
    expect(russian).toMatch(/[Ѐ-ӿ]/);
    await expect(page.getByRole('heading', { name: ru.batch.title, exact: true })).toBeVisible();
    await chooseLanguage(page, ru, 'English');
    await expect(notice).not.toHaveText(russian);
    expect(await notice.innerText()).not.toMatch(/[Ѐ-ӿ]/);
    await expect(page.getByRole('heading', { name: en.batch.title, exact: true })).toBeVisible();
  });

  test('на 390 px переключатель виден и не создаёт горизонтальной прокрутки', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const trigger = page.getByRole('button', { name: triggerName(ru), exact: true });
    await expect(trigger).toBeVisible();
    const box = (await trigger.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await trigger.click();
    const menu = page.getByRole('list', { name: ru.app.languageMenu });
    const menuBox = (await menu.boundingBox())!;
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.getByRole('button', { name: en.app.nav.planner.name, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('смена языка после расчёта меняет табло без нового запроса к решателю', async ({ page }) => {
    await countSolverWorkers(page);
    await seedPlan(page, JSON.stringify(storedPlan()));
    await page.goto('/');
    await calculate(page, ru);
    const board = page.locator('.result-board');
    const status = page.locator('.status-badge.approximate').first();
    await expect(status).toHaveText(ru.status.approximate.title);
    await expect(board).toContainText(ru.resultBoard.built);
    const started = await solverWorkers(page);
    expect(started).toBeGreaterThan(0);
    await chooseLanguage(page, ru, 'English');
    await expect(status).toHaveText(en.status.approximate.title);
    await expect(board).toHaveAttribute('aria-label', en.resultBoard.label);
    await expect(board).toContainText(en.resultBoard.built);
    await expect(board).toContainText('Reinforced Iron Plate');
    await expect(page.getByRole('heading', { name: en.construction.instructionTitle, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: en.app.cancelCalculation })).toHaveCount(0);
    await chooseLanguage(page, en, 'Русский');
    await expect(status).toHaveText(ru.status.approximate.title);
    await expect(board).toContainText(ru.resultBoard.built);
    expect(await solverWorkers(page)).toBe(started);
  });
});

test.describe('сохранённый план и числа', () => {
  for (const locale of ['ru-RU', 'en-US'] as const) {
    test(`план из ficsit-plan-v1 открывается на ${locale} без изменения ключа`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ locale, baseURL });
      const page = await context.newPage();
      // The draft as the app itself writes it: key order follows the plan parser.
      const raw = JSON.stringify(parseCatalogPlan(storedPlan(), catalog));
      await seedPlan(page, raw);
      await page.goto('/');
      const [t, other, otherLabel] = locale === 'ru-RU' ? [ru, en, 'English'] as const : [en, ru, 'Русский'] as const;
      await expect(page.locator('h1')).toHaveText(t.app.nav.planner.name);
      await expect(page.getByRole('textbox', { name: t.planner.quantityOf(1), exact: true })).toHaveValue('7.5');
      expect(await page.evaluate(() => localStorage.getItem('ficsit-plan-v1'))).toBe(raw);
      await chooseLanguage(page, t, otherLabel);
      await page.reload();
      await expect(page.getByRole('textbox', { name: other.planner.quantityOf(1), exact: true })).toHaveValue('7.5');
      expect(await page.evaluate(() => localStorage.getItem('ficsit-plan-v1'))).toBe(raw);
      await context.close();
    });
  }

  for (const [locale, t, shown] of [['ru-RU', ru, '7,5'], ['en-US', en, '7.5']] as const) {
    test(`поле выпуска принимает 7.5 и 7,5; табло на ${locale} показывает ${shown}`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ locale, baseURL });
      const page = await context.newPage();
      const plan = createDefaultPlan(catalog); plan.mode = 'target';
      await seedPlan(page, JSON.stringify(plan));
      await page.goto('/');
      const field = page.getByRole('textbox', { name: t.planner.quantityOf(1), exact: true });
      for (const typed of ['7.5', '7,5']) {
        await field.fill('1');
        await field.fill(typed);
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ficsit-plan-v1')!).targets[0].rate)).toBe(7.5);
      }
      await calculate(page, t);
      await expect(page.locator('.result-board')).toContainText(shown);
      await context.close();
    });
  }

  for (const [locale, t, text] of [
    ['ru-RU', ru, 'Некорректный план: targets. Продукт указан дважды'],
    ['en-US', en, 'Invalid plan: targets. A product is listed twice'],
  ] as const) {
    test(`импорт плана с повторяющейся целью на ${locale} объясняет причину на языке интерфейса`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ locale, baseURL });
      const page = await context.newPage();
      const plan = createDefaultPlan(catalog);
      plan.targets = [plan.targets[0]!, { ...plan.targets[0]! }];
      await page.goto('/');
      await page.getByLabel(t.app.planFileLabel).setInputFiles({ name: 'twice.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)) });
      await expect(page.getByText(text, { exact: true })).toBeVisible();
      await context.close();
    });
  }

  test('поиск iron plate на русском находит предмет', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: ru.planner.product(1), exact: true }).click();
    await page.getByRole('textbox', { name: ru.controls.searchLabel(ru.planner.product(1)) }).fill('iron plate');
    const name = catalog.items.find(i => i.id === 'iron-plate')!.name;
    await expect(page.getByRole('dialog').getByRole('button', { name: new RegExp('^' + name) })).toBeVisible();
  });
});

test.describe('язык аккаунта', () => {
  const password = 'correct-horse-battery';
  async function accountWithLocale(page: Page, locale: string) {
    const username = 'lang' + Math.random().toString(36).slice(2, 10);
    const registered = await page.request.post('/api/auth/register', { data: { username, password } });
    expect(registered.ok()).toBe(true);
    const userId = (await registered.json()).user.id as string;
    const saved = await page.request.post('/api/workspace/changes', { data: { expectedOwnerId: userId, changes: { worlds: [], factories: [], removedWorlds: [], removedFactories: [], locale } } });
    expect(saved.ok()).toBe(true);
    await page.request.post('/api/auth/logout');
    return username;
  }
  async function signIn(page: Page, t: Pack, username: string) {
    await nav(page, t, 'profiles');
    await page.getByRole('textbox', { name: t.profiles.login, exact: true }).fill(username);
    await page.getByLabel(t.profiles.password, { exact: true }).fill(password);
    await page.getByRole('button', { name: t.profiles.signIn, exact: true }).click();
  }

  test('workspace с locale en при невыбранном языке включает английский и не пишет ключ браузера', async ({ page }) => {
    const username = await accountWithLocale(page, 'en');
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText(ru.app.nav.planner.name);
    await signIn(page, ru, username);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('h1')).toHaveText(en.app.nav.profiles.name);
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBeNull();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('выбранный в браузере русский главнее locale en из workspace', async ({ page }) => {
    const username = await accountWithLocale(page, 'en');
    await page.addInitScript(key => localStorage.setItem(key, 'ru'), LOCALE_KEY);
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('h1')).toHaveText(ru.app.nav.profiles.name);
  });

  test('неизвестный locale в workspace игнорируется и не затирается', async ({ page }) => {
    const username = await accountWithLocale(page, 'de');
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    expect((await (await page.request.get('/api/workspace')).json()).workspace.locale).toBe('de');
  });

  test('явный выбор уже показанного языка запоминается и главнее locale из workspace', async ({ page }) => {
    const username = await accountWithLocale(page, 'en');
    await page.goto('/');
    await chooseLanguage(page, ru, 'Русский');
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('ru');
    await signIn(page, ru, username);
    await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  });

  test('повторный выбор языка, уже записанного в workspace, не делает лишней записи', async ({ page }) => {
    const username = await accountWithLocale(page, 'en');
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.waitForLoadState('networkidle');
    let writes = 0;
    await page.route('**/api/workspace/changes', route => { writes++; return route.continue(); });
    await chooseLanguage(page, en, 'English');
    await page.waitForLoadState('networkidle');
    expect(writes).toBe(0);
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('en');
  });

  test('после выхода язык из workspace не остаётся: возвращается язык браузера', async ({ page }) => {
    const username = await accountWithLocale(page, 'en');
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('button', { name: en.profiles.logout, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBeNull();
  });

  test('экспорт workspace в файл не содержит locale', async ({ page }) => {
    const username = await accountWithLocale(page, 'en');
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.waitForLoadState('networkidle');
    expect((await (await page.request.get('/api/workspace')).json()).workspace.locale).toBe('en');
    await nav(page, en, 'worlds');
    await page.getByRole('button', { name: en.worlds.createWorld, exact: true }).click();
    const button = page.getByRole('button', { name: en.worlds.exportWorkspace, exact: true });
    await expect(button).toBeEnabled();
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    const exported = JSON.parse(readFileSync((await download.path())!, 'utf8'));
    expect(exported).not.toHaveProperty('locale');
    expect(exported.schemaVersion).toBe(1);
  });

  test('быстрая смена языка туда и обратно: аккаунт запоминает последний выбор', async ({ page }) => {
    const username = await accountWithLocale(page, 'ru');
    await page.addInitScript(key => { if (!localStorage.getItem(key)) localStorage.setItem(key, 'ru'); }, LOCALE_KEY);
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const sent: string[] = [];
    await page.route('**/api/workspace/changes', async route => {
      sent.push(route.request().postDataJSON().changes.locale);
      if (sent.length === 1) await held;
      await route.continue();
    });
    await chooseLanguage(page, ru, 'English');
    await expect.poll(() => sent).toEqual(['en']);
    await chooseLanguage(page, en, 'Русский');
    release();
    await expect.poll(() => sent).toEqual(['en', 'ru']);
    await expect.poll(async () => (await (await page.request.get('/api/workspace')).json()).workspace.locale).toBe('ru');
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('ru');
  });

  test('явный выбор вошедшего пользователя записывается в workspace', async ({ page }) => {
    const username = await accountWithLocale(page, 'de');
    await page.goto('/');
    await signIn(page, ru, username);
    await expect(page.getByRole('heading', { name: username, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await chooseLanguage(page, ru, 'English');
    await expect.poll(async () => (await (await page.request.get('/api/workspace')).json()).workspace.locale).toBe('en');
    expect(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY)).toBe('en');
  });
});
