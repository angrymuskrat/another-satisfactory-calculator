import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../apps/api/app';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace, mergeWorkspace, parseWorkspace } from '../packages/domain/worlds';
import { parseCatalogPlan } from '../apps/web/src/planStorage';
import { accountLocale } from '../apps/web/src/i18n/locales';
import { lazyText, LocalizedError } from '../apps/web/src/i18n/localized';
import { errorText } from '../apps/web/src/i18n/errorText';
import { en } from '../apps/web/src/i18n/en';
import { ru } from '../apps/web/src/i18n/ru';

const catalog = catalogJson as Catalog;
const plan = createDefaultPlan(catalog);
const base = () => {
  const world = createWorld(catalog, 'Мир', 'world-1', plan);
  return { ...emptyWorkspace(catalog.version), worlds: [world], factories: [createFactory(plan, 'factory-1', world)] };
};
const parse = (value: unknown) => parseWorkspace(value, v => parseCatalogPlan(v, catalog));

describe('язык интерфейса в workspace', () => {
  it('workspace без locale читается как прежде и не получает поле', () => {
    const parsed = parse(JSON.parse(JSON.stringify(base())));
    expect(parsed).not.toHaveProperty('locale');
    expect(JSON.stringify(parsed)).not.toContain('locale');
    expect(emptyWorkspace('v')).not.toHaveProperty('locale');
  });
  it('сохраняет locale при разборе и сериализации, в том числе неизвестный язык', () => {
    for (const locale of ['en', 'de', 'zh-Hant-TW']) {
      const parsed = parse(JSON.parse(JSON.stringify({ ...base(), locale })));
      expect(parsed.locale).toBe(locale);
      expect(JSON.parse(JSON.stringify(parsed)).locale).toBe(locale);
    }
  });
  it('отклоняет пустой, нечисловой, null и слишком длинный locale', () => {
    for (const locale of ['', 5, null, 'x'.repeat(36)]) expect(() => parse({ ...base(), locale })).toThrow();
  });
  it('импорт не переносит locale из файла и сохраняет язык принимающего workspace', () => {
    let id = 0;
    const newId = () => `import-${++id}`;
    const imported = parse({ ...base(), locale: 'de' });
    expect(mergeWorkspace(base(), imported, newId)).not.toHaveProperty('locale');
    expect(mergeWorkspace({ ...base(), locale: 'en' }, parse(base()), newId).locale).toBe('en');
    expect(mergeWorkspace({ ...base(), locale: 'en' }, imported, newId).locale).toBe('en');
  });
});

describe('API: locale в workspace', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map(a => a.close())); });
  async function session() {
    const instance = createApp({ databasePath: ':memory:', secureCookies: false });
    apps.push(instance);
    const response = await instance.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'alice', password: 'correct-horse-battery' } });
    return { instance, cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; '), userId: response.json().user.id as string };
  }
  it('PUT сохраняет locale, GET возвращает его', async () => {
    const { instance, cookie, userId } = await session();
    const put = await instance.inject({ method: 'PUT', url: '/api/workspace', headers: { cookie }, payload: { expectedOwnerId: userId, revision: 0, workspace: { ...base(), locale: 'en' } } });
    expect(put.statusCode).toBe(200);
    expect((await instance.inject({ url: '/api/workspace', headers: { cookie } })).json().workspace.locale).toBe('en');
  });
  it('PUT без locale не добавляет ключ в ответ GET', async () => {
    const { instance, cookie, userId } = await session();
    await instance.inject({ method: 'PUT', url: '/api/workspace', headers: { cookie }, payload: { expectedOwnerId: userId, revision: 0, workspace: base() } });
    expect((await instance.inject({ url: '/api/workspace', headers: { cookie } })).json().workspace).not.toHaveProperty('locale');
  });
});

describe('язык при загрузке workspace аккаунта', () => {
  const available = ['ru', 'en'];
  it('без выбора в браузере берёт известный язык workspace', () => {
    expect(accountLocale(null, 'en', available)).toBe('en');
    expect(accountLocale(null, 'ru', available)).toBe('ru');
  });
  it('выбор в браузере главнее workspace', () => {
    expect(accountLocale('ru', 'en', available)).toBeNull();
    expect(accountLocale('en', 'ru', available)).toBeNull();
  });
  it('неизвестное значение в браузере не считается выбором', () => {
    expect(accountLocale('de', 'en', available)).toBe('en');
    expect(accountLocale('', 'en', available)).toBe('en');
  });
  it('неизвестный или отсутствующий язык workspace ничего не меняет', () => {
    expect(accountLocale(null, 'de', available)).toBeNull();
    expect(accountLocale(null, undefined, available)).toBeNull();
    expect(accountLocale(null, '', available)).toBeNull();
  });
});

describe('текст ошибки собирается на языке показа', () => {
  it('LocalizedError: message на языке броска, errorText — на переданном языке', () => {
    const error = new LocalizedError(m => m.app.importTooLarge, ru);
    expect(error.message).toBe(ru.app.importTooLarge);
    expect(errorText(error, en, 'fallback')).toBe(en.app.importTooLarge);
    expect(errorText(error, ru, 'fallback')).toBe(ru.app.importTooLarge);
  });
  it('lazyText отдаёт текст того пакета, с которым его показывают', () => {
    const text = lazyText(m => m.worlds.factoryOpened('Factory A'));
    expect(text.render(en)).toBe(en.worlds.factoryOpened('Factory A'));
    expect(text.render(ru)).toBe(ru.worlds.factoryOpened('Factory A'));
    expect(text.render(en)).not.toBe(text.render(ru));
  });
});
