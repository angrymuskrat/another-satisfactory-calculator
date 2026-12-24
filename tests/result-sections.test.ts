import { describe, expect, it } from 'vitest';
import { DEFAULT_OPEN, readOpenSections, RESULT_SECTIONS_KEY, writeOpenSections } from '../apps/web/src/resultSections';

const memory = (initial?: string): Storage => {
  const data = new Map<string, string>(initial === undefined ? [] : [[RESULT_SECTIONS_KEY, initial]]);
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: key => { data.delete(key); } } as Storage;
};
const throwing = { getItem: () => { throw new Error('closed'); }, setItem: () => { throw new Error('closed'); }, removeItem: () => { throw new Error('closed'); } } as unknown as Storage;

describe('открытые разделы результата', () => {
  it('без сохранённого значения открыт только «Построить»', () => {
    expect(readOpenSections(memory(), 'a')).toEqual(['build']);
    expect(readOpenSections(null, 'a')).toEqual(['build']);
    expect(DEFAULT_OPEN).toEqual(['build']);
  });

  it('мусор и бросающее хранилище читаются как значение по умолчанию', () => {
    for (const raw of ['{', 'null', '[]', '{"entries":5}', '{"entries":[{"scope":"a"}]}', '{"entries":[{"scope":"a","open":"build"}]}']) expect(readOpenSections(memory(raw), 'a'), raw).toEqual(['build']);
    expect(readOpenSections(throwing, 'a')).toEqual(['build']);
  });

  it('неизвестные идентификаторы и повторы отбрасываются', () => {
    const storage = memory(JSON.stringify({ entries: [{ scope: 'a', open: ['energy', 'nope', 7, 'energy', 'alternates'] }] }));
    expect(readOpenSections(storage, 'a')).toEqual(['energy', 'alternates']);
  });

  it('пустой сохранённый список остаётся пустым: игрок свернул всё', () => {
    const storage = memory();
    writeOpenSections(storage, 'a', []);
    expect(readOpenSections(storage, 'a')).toEqual([]);
  });

  it('области не смешиваются, запись заменяет прежнюю запись области', () => {
    const storage = memory();
    writeOpenSections(storage, 'a', ['energy']);
    writeOpenSections(storage, 'b', ['sources', 'diagnostics']);
    writeOpenSections(storage, 'a', ['products']);
    expect(readOpenSections(storage, 'a')).toEqual(['products']);
    expect(readOpenSections(storage, 'b')).toEqual(['sources', 'diagnostics']);
    expect(readOpenSections(storage, 'c')).toEqual(['build']);
  });

  it('хранит не больше 20 областей, старые вытесняются', () => {
    const storage = memory();
    for (let i = 0; i < 25; i++) writeOpenSections(storage, `s${i}`, ['energy']);
    expect(JSON.parse(storage.getItem(RESULT_SECTIONS_KEY)!).entries).toHaveLength(20);
    expect(readOpenSections(storage, 's0')).toEqual(['build']);
    expect(readOpenSections(storage, 's24')).toEqual(['energy']);
  });

  it('запись в закрытое хранилище не бросает', () => {
    expect(() => writeOpenSections(throwing, 'a', ['energy'])).not.toThrow();
    expect(() => writeOpenSections(null, 'a', ['energy'])).not.toThrow();
  });
});
