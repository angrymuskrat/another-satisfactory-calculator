import { describe, expect, it } from 'vitest';
import { DomainError, msg, type Message } from '../packages/domain/messages';
import type { Messages } from '../apps/web/src/i18n';
import { formatNumber } from '../apps/web/src/i18n/format';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';

const IRON_PLATE = 'iron-plate';

type Entry = string | ((p: Record<string, string | number>) => string);
function pack(core: Record<string, Entry>): Messages {
  return { ...ru, core: { ...ru.core, ...core } } as unknown as Messages;
}
const asMessage = (value: unknown) => value as Message;

describe('renderMessage', () => {
  it('разворачивает ссылку на предмет в название из словаря', () => {
    const t = pack({ 'x.item': (p) => `Предмет: ${p.item}` });
    const m = asMessage({ code: 'x.item', params: { item: { ref: 'item', id: IRON_PLATE } } });
    expect(renderMessage(m, t)).toBe('Предмет: Железная пластина');
  });

  it('ссылка на id вне словаря даёт сам id', () => {
    const t = pack({ 'x.item': (p) => `Предмет: ${p.item}` });
    const m = asMessage({ code: 'x.item', params: { item: { ref: 'item', id: 'no-such-item' } } });
    expect(renderMessage(m, t)).toBe('Предмет: no-such-item');
  });

  it('вложенное сообщение разворачивается рекурсивно', () => {
    const t = pack({
      'x.outer': (p) => `Внешнее [${p.inner}]`,
      'x.inner': (p) => `внутреннее ${p.item}`,
    });
    const m = asMessage({
      code: 'x.outer',
      params: { inner: { code: 'x.inner', params: { item: { ref: 'item', id: IRON_PLATE } } } },
    });
    expect(renderMessage(m, t)).toBe('Внешнее [внутреннее Железная пластина]');
  });

  it('число передаётся записи числом и форматируется по активному языку', () => {
    const t = pack({ 'x.rate': (p) => `${formatNumber(p.rate as number)} в минуту` });
    expect(renderMessage(asMessage({ code: 'x.rate', params: { rate: 7.5 } }), t)).toBe('7,5 в минуту');
  });

  it('запись-строка возвращается как есть', () => {
    const t = pack({ 'x.plain': 'Просто текст' });
    expect(renderMessage(asMessage({ code: 'x.plain' }), t)).toBe('Просто текст');
  });

  it.each(['x.missing', 'constructor', 'toString', '__proto__'])('код без записи «%s» даёт unknown и не бросает', (code) => {
    const t = pack({});
    expect(() => renderMessage(asMessage({ code }), t)).not.toThrow();
    expect(renderMessage(asMessage({ code }), t)).toBe(ru.core.unknown({ code }));
  });

  it('запись не строка и не функция считается отсутствующей', () => {
    const t = pack({ 'x.bad': 5 as unknown as string });
    expect(renderMessage(asMessage({ code: 'x.bad' }), t)).toBe(ru.core.unknown({ code: 'x.bad' }));
  });

  it('настоящий код result.timeout', () => {
    expect(renderMessage(msg('result.timeout'), ru)).toBe('Время расчёта истекло.');
  });
});

describe('DomainError', () => {
  it('message равен коду, параметры сохраняются', () => {
    const params = { n: 3 };
    const error = new DomainError('result.timeout', params);
    expect(error.message).toBe('result.timeout');
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('result.timeout');
    expect(error.params).toEqual(params);
    expect(error.name).toBe('DomainError');
  });

  it('без параметров params не задан', () => {
    expect(new DomainError('result.timeout').params).toBeUndefined();
  });
});
