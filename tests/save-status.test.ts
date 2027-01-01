import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { DomainError } from '../packages/domain/messages';
import { ApiError } from '../apps/web/src/workspaceSave';
import type { SaveState } from '../apps/web/src/factoryAutosave';
import { SaveProblem, SaveStatus } from '../apps/web/src/SaveStatus';

const at = new Date(2026, 11, 25, 14, 32).toISOString(), earlier = new Date(2026, 11, 25, 14, 28).toISOString();
const nothing = () => {}, retried = () => Promise.resolve();
const text = (html: string) => html.replace(/<[^>]+>/g, '');
const line = (state: SaveState, props: Partial<Parameters<typeof SaveStatus>[0]> = {}) =>
  renderToStaticMarkup(createElement(SaveStatus, { open: { name: 'Сталь', world: 'Основной мир' }, state, account: true, loading: false, ...props }));
const problem = (state: SaveState, props: Partial<Parameters<typeof SaveProblem>[0]> = {}) =>
  renderToStaticMarkup(createElement(SaveProblem, { state, account: true, copyKept: true, busy: false, onRetry: retried, onCopy: nothing, onFresh: nothing, ...props }));
const offline = (lastSavedAt: string | null): SaveState => ({ kind: 'failed', error: new TypeError('Failed to fetch'), lastSavedAt });

describe('строка сохранения', () => {
  it('аккаунт и гость: сохраняется и сохранено, со временем и без него', () => {
    expect(text(line({ kind: 'saving' }))).toBe('Основной мир / СтальСохраняется в аккаунте');
    expect(text(line({ kind: 'saved', at }))).toBe('Основной мир / СтальСохранено в аккаунте, 14:32');
    expect(text(line({ kind: 'saved', at: null }))).toBe('Основной мир / СтальСохранено в аккаунте');
    expect(text(line({ kind: 'saving' }, { account: false }))).toContain('Сохраняется в этом браузере');
    expect(text(line({ kind: 'saved', at }, { account: false }))).toContain('Сохранено в этом браузере, 14:32');
  });

  it('сбой, отказ проверки и конфликт не называются сохранением', () => {
    expect(text(line(offline(at)))).toContain('Не сохранено в аккаунте');
    expect(text(line({ kind: 'invalid', error: null, lastSavedAt: at }, { account: false }))).toContain('Не сохранено в этом браузере');
    expect(text(line({ kind: 'conflict', remote: null }))).toContain('Автосохранение остановлено');
  });

  it('обычную смену состояния объявляет status, о сбое говорит только alert полосы', () => {
    for (const state of [{ kind: 'saving' }, { kind: 'saved', at }] as SaveState[]) {
      expect(line(state)).toContain('role="status"');
      expect(problem(state)).toBe('');
    }
    for (const state of [offline(at), { kind: 'invalid', error: null, lastSavedAt: null }, { kind: 'conflict', remote: null }] as SaveState[]) {
      expect(line(state)).not.toContain('role=');
      expect(problem(state)).toContain('role="alert"');
    }
  });

  it('длинное имя остаётся целиком', () => {
    const name = 'Очень длинное название фабрики '.repeat(3).trim();
    expect(text(line({ kind: 'saving' }, { open: { name, world: null } }))).toContain(`Без мира / ${name}`);
  });

  it('план без фабрики и загрузка фабрики', () => {
    expect(text(line({ kind: 'saved', at }, { open: null }))).toBe('План не сохранён в аккаунте');
    expect(text(line({ kind: 'saved', at }, { open: null, account: false }))).toBe('План без фабрики');
    expect(text(line({ kind: 'saved', at }, { open: null, loading: true }))).toBe('Загружается фабрика');
  });
});

describe('полоса сбоя и конфликта', () => {
  it('сервер не ответил: время прошлой записи, судьба правок и повтор', () => {
    expect(text(problem(offline(earlier)))).toBe('Сервер не ответил. Последнее сохранение было в 14:28. Более новые правки хранятся в этом браузере и не пропадут, если закрыть вкладку.Повторить');
    expect(text(problem(offline(null)))).toBe('Сервер не ответил. Правки хранятся в этом браузере и не пропадут, если закрыть вкладку.Повторить');
    expect(text(problem({ kind: 'failed', error: new ApiError(500, undefined, () => 'внутренняя'), lastSavedAt: null }))).toContain('Сервер не ответил.');
  });

  it('копии в браузере нет: не обещает её, а просит не закрывать страницу', () => {
    expect(text(problem(offline(earlier), { account: false, copyKept: false }))).toBe('Браузер не записал изменения. Последнее сохранение было в 14:28. Более новые правки есть только на этой странице: не закрывайте её.Повторить');
  });

  it('понятный отказ сервера называется своими словами', () => {
    expect(text(problem({ kind: 'failed', error: new ApiError(401, 'api.worldsLoginRequired', t => t.core['api.worldsLoginRequired'] as string), lastSavedAt: null }))).toContain('Войдите, чтобы сохранить или загрузить миры.');
  });

  it('план не прошёл проверку: причина названа, повтор без правки не предлагается', () => {
    const quotas = text(problem({ kind: 'invalid', error: new DomainError('sharedResources.quotasExceedLimit', { node: 'Железо у водопада' }), lastSavedAt: null }));
    expect(quotas).toContain('Железо у водопада');
    expect(quotas).not.toContain('Повторить');
    // Копия такого плана записывается, но после обновления страницы не читается.
    expect(quotas).toContain('Правки есть только на этой странице: не закрывайте её.');
    expect(text(problem({ kind: 'invalid', error: new ZodError([]), lastSavedAt: null }))).not.toContain('[');
  });

  it('конфликт: две кнопки; удалённую фабрику свежей версией не называет', () => {
    const remote = { id: 'f', name: 'Сталь', worldId: null, plan: {} } as never;
    expect(text(problem({ kind: 'conflict', remote }))).toBe('Фабрику изменили в другой вкладке или на другом устройстве. Ваши правки остались на этой странице и ничего не перезаписали. Выберите, что оставить.Сохранить мои правки копиейЗагрузить свежую без моих правок');
    expect(text(problem({ kind: 'conflict', remote, at }))).toContain('Фабрику изменили в другой вкладке или на другом устройстве в 14:32. Ваши правки остались');
    expect(text(problem({ kind: 'conflict', remote: null, at }))).not.toContain('14:32');
    expect(text(problem({ kind: 'conflict', remote: null }))).toBe('Фабрику удалили в другой вкладке или на другом устройстве. Ваши правки остались на этой странице. Выберите, что с ними сделать.Сохранить мои правки копиейЗакрыть без моих правок');
  });
});
