import { describe, expect, it } from 'vitest';
import { defaultResultView, readResultView, RESULT_VIEW_KEY, writeResultView } from '../apps/web/src/resultView';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  } as Storage;
}
const closed = {
  getItem: () => { throw new DOMException('denied', 'SecurityError'); },
  setItem: () => { throw new DOMException('full', 'QuotaExceededError'); },
  removeItem: () => { throw new DOMException('denied', 'SecurityError'); },
} as unknown as Storage;

describe('вид экрана результатов', () => {
  it('без ключа, с мусором в ключе и при бросающем хранилище выбора нет', () => {
    expect(readResultView(memory(), 'a')).toBeNull();
    expect(readResultView(null, 'a')).toBeNull();
    expect(readResultView(closed, 'a')).toBeNull();
    for (const value of ['', 'build', '{', 'null', '[]', '{"entries":5}', '{"entries":[{"scope":"a","view":"other"}]}', '{"entries":[{"scope":"a"}]}']) {
      expect(readResultView(memory({ [RESULT_VIEW_KEY]: value }), 'a'), value).toBeNull();
    }
  });

  it('запись не бросает ошибку при недоступном хранилище', () => {
    expect(() => writeResultView(null, 'a', 'build')).not.toThrow();
    expect(() => writeResultView(closed, 'a', 'build')).not.toThrow();
  });

  it('выбор одной области не меняет другую, повторная запись заменяет прежнюю', () => {
    const storage = memory();
    writeResultView(storage, 'a', 'build');
    writeResultView(storage, 'b', 'review');
    expect(readResultView(storage, 'a')).toBe('build');
    expect(readResultView(storage, 'b')).toBe('review');
    expect(readResultView(storage, 'c')).toBeNull();
    writeResultView(storage, 'a', 'review');
    expect(readResultView(storage, 'a')).toBe('review');
    expect(JSON.parse(storage.getItem(RESULT_VIEW_KEY)!).entries).toHaveLength(2);
  });

  it('21-я область вытесняет самую старую', () => {
    const storage = memory();
    for (let i = 0; i < 21; i++) writeResultView(storage, `scope-${i}`, 'build');
    expect(readResultView(storage, 'scope-0')).toBeNull();
    expect(readResultView(storage, 'scope-1')).toBe('build');
    expect(readResultView(storage, 'scope-20')).toBe('build');
    expect(JSON.parse(storage.getItem(RESULT_VIEW_KEY)!).entries).toHaveLength(20);
  });

  it('запись поверх мусора начинает список заново', () => {
    const storage = memory({ [RESULT_VIEW_KEY]: '{' });
    writeResultView(storage, 'a', 'build');
    expect(readResultView(storage, 'a')).toBe('build');
  });

  it('по умолчанию «Проверка», пока нет отметок, и «Стройка», когда они есть', () => {
    expect(defaultResultView(false)).toBe('review');
    expect(defaultResultView(true)).toBe('build');
  });
});
