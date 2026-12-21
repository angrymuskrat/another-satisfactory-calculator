import { describe, expect, it } from 'vitest';
import { flowDots, flowSpeed, readMotion, SCHEMATIC_MOTION_KEY, writeMotion } from '../apps/web/src/schematicMotion';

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

describe('скорость точек на связи', () => {
  it('растёт линейно от 24 до 96 px/с по доле наибольшего расхода среды', () => {
    expect(flowSpeed(0, 100)).toBe(24);
    expect(flowSpeed(100, 100)).toBe(96);
    expect(flowSpeed(50, 100)).toBe(60);
  });

  it('при нулевом наибольшем расходе — медленная скорость, а не NaN', () => {
    expect(flowSpeed(50, 0)).toBe(24);
    expect(flowSpeed(0, 0)).toBe(24);
  });

  it('расход выше наибольшего не ускоряет сверх 96', () => {
    expect(flowSpeed(300, 100)).toBe(96);
  });
});

describe('точки по отрезкам ломаной', () => {
  it('одна точка на отрезок, время пути — длина делённая на скорость', () => {
    expect(flowDots([{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 60 }], 60)).toEqual([
      { x: 0, y: 0, dx: 120, dy: 0, seconds: 2 },
      { x: 120, y: 0, dx: 0, dy: 60, seconds: 1 },
    ]);
  });

  it('отрезок нулевой длины пропускается', () => {
    expect(flowDots([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 60, y: 0 }], 60)).toEqual([{ x: 0, y: 0, dx: 60, dy: 0, seconds: 1 }]);
  });

  it('одна точка или пустая ломаная не дают точек', () => {
    expect(flowDots([{ x: 5, y: 5 }], 60)).toEqual([]);
    expect(flowDots([], 60)).toEqual([]);
  });
});

describe('выбор «Движение потоков»', () => {
  it('без ключа и с мусором движение включено', () => {
    expect(readMotion(memory())).toBe(true);
    for (const value of ['', 'yes', 'OFF', 'null', '0']) expect(readMotion(memory({ [SCHEMATIC_MOTION_KEY]: value })), value).toBe(true);
  });

  it('недоступное хранилище читается как «включено», запись не бросает ошибку', () => {
    expect(readMotion(null)).toBe(true);
    expect(readMotion(closed)).toBe(true);
    expect(() => writeMotion(null, false)).not.toThrow();
    expect(() => writeMotion(closed, false)).not.toThrow();
  });

  it('возвращает записанный выбор', () => {
    const storage = memory();
    writeMotion(storage, false);
    expect(readMotion(storage)).toBe(false);
    writeMotion(storage, true);
    expect(readMotion(storage)).toBe(true);
  });
});
