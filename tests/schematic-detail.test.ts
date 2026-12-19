import { describe, expect, it } from 'vitest';
import { readDetail, SCHEMATIC_DETAIL_KEY, writeDetail, type SchematicDetail } from '../apps/web/src/schematicDetail';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  } as Storage;
}
const closed = {
  getItem: () => { throw new DOMException('denied', 'SecurityError'); },
  setItem: () => { throw new DOMException('full', 'QuotaExceededError'); },
} as unknown as Storage;

describe('уровень карточек схемы', () => {
  it('без сохранённого выбора и с неизвестным значением — «Кратко»', () => {
    expect(readDetail(memory())).toBe('brief');
    for (const value of ['', 'icons', 'null', '"full"', 'FULL']) expect(readDetail(memory({ [SCHEMATIC_DETAIL_KEY]: value })), value).toBe('brief');
  });

  it('недоступное хранилище читается как «Кратко», а запись в него не бросает ошибку', () => {
    expect(readDetail(null)).toBe('brief');
    expect(readDetail(closed)).toBe('brief');
    expect(() => writeDetail(null, 'full')).not.toThrow();
    expect(() => writeDetail(closed, 'full')).not.toThrow();
  });

  it('возвращает записанный выбор', () => {
    const storage = memory();
    for (const detail of ['full', 'brief', 'full'] satisfies SchematicDetail[]) {
      writeDetail(storage, detail);
      expect(readDetail(storage)).toBe(detail);
    }
    expect(storage.getItem('satisfactory:schematic-detail:v1')).toBe('full');
  });
});
