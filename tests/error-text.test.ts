import { describe, expect, it } from 'vitest';
import { DomainError } from '../packages/domain/messages';
import { apiErrorText, errorText } from '../apps/web/src/i18n/errorText';
import { ru } from '../apps/web/src/i18n/ru';

describe('apiErrorText', () => {
  it('известный код ядра или API показывает текст пакета, а не error', () => {
    expect(apiErrorText({ code: 'worlds.duplicateIds', error: 'Некорректное рабочее пространство.' }, ru, 'запас')).toBe('Повторяющиеся миры или фабрики.');
    expect(apiErrorText({ code: 'validation.invalidPlan', params: { path: 'settings.clock', detail: 'Too small: expected number to be >=1' }, error: 'Некорректные данные плана.' }, ru, 'запас'))
      .toBe('Некорректный план: settings.clock. Too small: expected number to be >=1');
    expect(apiErrorText({ code: 'api.notFound', error: 'Запись не найдена.' }, ru, 'запас')).toBe('Запись не найдена.');
  });

  it.each([
    ['неизвестный код', { code: 'api.fromNewerServer', error: 'Текст сервера.' }],
    ['код unknown', { code: 'unknown', error: 'Текст сервера.' }],
    ['код из прототипа', { code: 'constructor', error: 'Текст сервера.' }],
    ['код не строка', { code: 42, error: 'Текст сервера.' }],
    ['params не объект', { code: 'worlds.duplicateIds', params: 'x', error: 'Текст сервера.' }],
    ['без кода', { error: 'Текст сервера.' }],
  ])('%s — показывает error', (_, body) => {
    expect(apiErrorText(body, ru, 'запас')).toBe('Текст сервера.');
  });

  it.each([null, undefined, 'строка', {}, { error: '' }, { error: '   ' }, { error: 5 }])('без пригодного error — запасной текст: %j', body => {
    expect(apiErrorText(body, ru, 'запас')).toBe('запас');
  });
});

describe('apiErrorText: повреждённые params известного кода', () => {
  it.each([
    ['значение null', { code: 'worlds.unknownUnlock', params: { id: null }, error: 'Текст сервера.' }],
    ['значение boolean', { code: 'sharedResources.nodeMissing', params: { id: true }, error: 'Текст сервера.' }],
    ['ссылка без вида', { code: 'sharedResources.nodeMissing', params: { id: { ref: 5 } }, error: 'Текст сервера.' }],
  ])('%s — показывает error и не бросает', (_, body) => {
    expect(apiErrorText(body, ru, 'запас')).toBe('Текст сервера.');
  });
});

describe('apiErrorText: у известного кода нет параметра, нужного шаблону', () => {
  it.each([
    ['пустые params', { code: 'sharedResources.nodeMissing', params: {}, error: 'Не удалось найти узел.' }],
    ['params отсутствуют', { code: 'sharedResources.nodeMissing', error: 'Не удалось найти узел.' }],
    ['нет параметра во вложенном сообщении', { code: 'schematic.beltCheckFailed', params: { reason: { code: 'sharedResources.nodeMissing' } }, error: 'Не удалось найти узел.' }],
  ])('%s — показывает error', (_, body) => {
    expect(apiErrorText(body, ru, 'запас')).toBe('Не удалось найти узел.');
  });

  it('необязательный параметр может отсутствовать', () => {
    expect(apiErrorText({ code: 'validation.invalidPlan', params: { detail: 'Нет поля.' }, error: 'Текст сервера.' }, ru, 'запас'))
      .toBe('Некорректный план: структура файла. Нет поля.');
  });
});

describe('errorText', () => {
  it('DomainError показывает текст по коду и параметрам, а не код', () => {
    const error = new DomainError('sharedResources.nodeMissing', { id: 'north' });
    expect(error.message).toBe('sharedResources.nodeMissing');
    expect(errorText(error, ru, 'запас')).toBe('Общий узел north отсутствует в мире.');
  });

  it('обычный Error показывает своё сообщение, включая пустое', () => {
    expect(errorText(new Error('Готовая фраза.'), ru, 'запас')).toBe('Готовая фраза.');
    expect(errorText(new SyntaxError('Unexpected token'), ru, 'запас')).toBe('Unexpected token');
    expect(errorText(new Error(''), ru, 'запас')).toBe('');
  });

  it('объект с известным кодом, потерявший класс при передаче, показывается по коду', () => {
    expect(errorText({ code: 'worlds.previewStale' }, ru, 'запас')).toBe('Просмотр изменений устарел. Повторите просмотр изменений.');
  });

  it('объект с известным кодом без нужного параметра — запасной текст', () => {
    expect(errorText({ code: 'sharedResources.nodeMissing', params: {} }, ru, 'запас')).toBe('запас');
  });

  it.each([null, undefined, 'строка', 42, { code: 'no.such' }])('не Error — запасной текст: %j', value => {
    expect(errorText(value, ru, 'запас')).toBe('запас');
  });
});
