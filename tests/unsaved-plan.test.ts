import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import catalogJson from '../packages/game-data/catalog.json';
import { ACTIVE_KEY, expectsFactory, lastOwner, rememberedFactory, rememberFactory } from '../apps/web/src/activeFactory';
import { clearUnsaved, readUnsaved, UNSAVED_KEY, writeUnsaved } from '../apps/web/src/unsavedPlan';

const catalog = catalogJson as Catalog;
const plan = (name: string): Plan => ({ ...createDefaultPlan(catalog), name });
const at = '2026-12-25T10:00:00.000Z';
const entry = (scope: string, name: string) => ({ scope, base: plan('основа'), plan: plan(name), at });

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const memory = () => new MemoryStorage() as unknown as Storage;
const refusing = () => Object.assign(memory(), { setItem: () => { throw new Error('нет места'); }, getItem: () => { throw new Error('закрыто'); } }) as Storage;

describe('копия несохранённого плана', () => {
  it('читается только в своей области, новая запись заменяет прежнюю', () => {
    const storage = memory();
    expect(writeUnsaved(storage, entry('guest:factory:1', 'первая'))).toBe(true);
    writeUnsaved(storage, entry('guest:factory:2', 'чужая'));
    writeUnsaved(storage, entry('guest:factory:1', 'вторая'));
    expect(readUnsaved(storage, 'guest:factory:1', catalog)).toEqual({ base: plan('основа'), plan: plan('вторая'), at });
    expect(readUnsaved(storage, 'guest:factory:2', catalog)?.plan.name).toBe('чужая');
    expect(readUnsaved(storage, 'user:a:factory:1', catalog)).toBeNull();
  });

  it('план, отправленный без подтверждения, переживает перезагрузку вместе с копией', () => {
    const storage = memory();
    writeUnsaved(storage, { ...entry('s', 'правка'), sent: [plan('первый'), plan('второй')] });
    expect(readUnsaved(storage, 's', catalog)?.sent?.map(p => p.name)).toEqual(['первый', 'второй']);
  });

  it('нечитаемый отправленный план не отнимает читаемую правку', () => {
    const storage = memory();
    writeUnsaved(storage, { ...entry('s', 'правка'), sent: [{ ...plan('отклонён'), catalogVersion: 'другая' }, plan('отправлен')] });
    const read = readUnsaved(storage, 's', catalog);
    expect([read?.plan.name, read?.sent?.map(p => p.name)]).toEqual(['правка', ['отправлен']]);
  });

  it('пустое название не теряет правку: берётся имя основы', () => {
    const storage = memory();
    writeUnsaved(storage, entry('s', ''));
    expect(readUnsaved(storage, 's', catalog)?.plan.name).toBe('основа');
  });

  it('мусор и план другой версии каталога не читаются и не удаляются', () => {
    const storage = memory();
    for (const raw of ['', '{', 'null', '[]', '{"entries":null}', '{"entries":[null,5,{"scope":"s"},{"scope":"s","base":null,"plan":null,"at":null}]}']) {
      storage.setItem(UNSAVED_KEY, raw);
      expect(readUnsaved(storage, 's', catalog)).toBeNull();
      expect(storage.getItem(UNSAVED_KEY)).toBe(raw);
    }
    const other = { ...entry('s', 'старая'), plan: { ...plan('старая'), catalogVersion: 'другая' } };
    writeUnsaved(storage, other);
    const raw = storage.getItem(UNSAVED_KEY);
    expect(readUnsaved(storage, 's', catalog)).toBeNull();
    expect(storage.getItem(UNSAVED_KEY)).toBe(raw);
    writeUnsaved(storage, entry('t', 'соседняя'));
    expect(storage.getItem(UNSAVED_KEY)).toContain('старая');
  });

  it('больше двадцати несохранённых фабрик не вытесняют друг друга', () => {
    const storage = memory();
    for (let i = 0; i < 25; i++) writeUnsaved(storage, entry(`s${i}`, `план ${i}`));
    expect(readUnsaved(storage, 's0', catalog)?.plan.name).toBe('план 0');
  });

  it('очистка убирает подтверждённый план, но не более новую правку и не чужую область', () => {
    const storage = memory();
    writeUnsaved(storage, entry('s', 'новая'));
    writeUnsaved(storage, entry('t', 'соседняя'));
    clearUnsaved(storage, 's', plan('прежняя'));
    expect(readUnsaved(storage, 's', catalog)?.plan.name).toBe('новая');
    clearUnsaved(storage, 's', plan('новая'));
    expect(readUnsaved(storage, 's', catalog)).toBeNull();
    expect(readUnsaved(storage, 't', catalog)?.plan.name).toBe('соседняя');
  });

  it('закрытое хранилище: запись сообщает об отказе, чтение и очистка не бросают', () => {
    for (const storage of [null, refusing()]) {
      expect(writeUnsaved(storage, entry('s', 'x'))).toBe(false);
      expect(readUnsaved(storage, 's', catalog)).toBeNull();
      expect(() => clearUnsaved(storage, 's', plan('x'))).not.toThrow();
    }
  });
});

describe('открытая фабрика', () => {
  let session: Storage, local: Storage;
  beforeEach(() => { session = memory(); local = memory(); vi.stubGlobal('window', { sessionStorage: session, localStorage: local }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('вкладка помнит свою фабрику, новая вкладка — последнюю открытую', () => {
    rememberFactory('a', 'первая');
    local.setItem(ACTIVE_KEY, JSON.stringify({ owner: 'a', factoryId: 'вторая' }));
    expect(rememberedFactory('a')).toBe('первая');
    session.removeItem(ACTIVE_KEY);
    expect(rememberedFactory('a')).toBe('вторая');
  });

  it('фабрика другого владельца не возвращается, гость — отдельный владелец', () => {
    rememberFactory('a', 'фабрика');
    expect(rememberedFactory('b')).toBeNull();
    expect(rememberedFactory(null)).toBeNull();
    rememberFactory(null, 'гостевая');
    expect(rememberedFactory(null)).toBe('гостевая');
    expect(rememberedFactory('a')).toBeNull();
  });

  it('план без фабрики в этой вкладке не подменяется фабрикой из другой', () => {
    rememberFactory('a', null);
    local.setItem(ACTIVE_KEY, JSON.stringify({ owner: 'a', factoryId: 'чужая вкладка' }));
    expect(rememberedFactory('a')).toBeNull();
  });

  it('последний владелец: аккаунт известен, пока хоть одно хранилище его помнит', () => {
    expect(lastOwner()).toBeNull();
    rememberFactory('a', null);
    expect(lastOwner()).toBe('a');
    session.removeItem(ACTIVE_KEY);
    expect(lastOwner()).toBe('a');
    rememberFactory(null, null);
    expect(lastOwner()).toBeNull();
  });

  it('до ответа о входе известно только, ждать ли фабрику, — по этой вкладке, затем по браузеру', () => {
    expect(expectsFactory()).toBe(false);
    rememberFactory('a', 'фабрика');
    expect(expectsFactory()).toBe(true);
    session.setItem(ACTIVE_KEY, JSON.stringify({ owner: 'a', factoryId: null }));
    expect(expectsFactory()).toBe(false);
    session.removeItem(ACTIVE_KEY);
    expect(expectsFactory()).toBe(true);
  });

  it('мусор и закрытое хранилище читаются как «ничего не открыто»', () => {
    for (const raw of ['', '{', 'null', '5', '[]', '{"owner":5,"factoryId":"x"}', '{"factoryId":"x"}']) {
      local.setItem(ACTIVE_KEY, raw);
      expect([rememberedFactory(null), lastOwner()]).toEqual([null, null]);
    }
    vi.stubGlobal('window', { get sessionStorage() { throw new Error('закрыто'); }, localStorage: refusing() });
    expect(() => rememberFactory('a', 'x')).not.toThrow();
    expect(rememberedFactory('a')).toBeNull();
  });
});
