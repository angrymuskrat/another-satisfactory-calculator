import { describe, expect, it } from 'vitest';
import { changeMultiples, readState, updateState, storageKey } from '../apps/web/src/constructionStore';
import { builtCount, clipBuilt } from '../packages/domain/constructionProgress';
import type { ConstructionModel } from '../packages/domain/construction';

/** Хранилище читает у модели только отпечаток и ID с числом машин блоков. */
const model = (fingerprint = 'plan-a', count = 77) => ({ fingerprint, extraction: [], sinks: [], production: [{ id: 'recipe:plate', count }, { id: 'recipe:rod', count: 5 }] }) as unknown as ConstructionModel;
function storage(initial?: unknown) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(storageKey, JSON.stringify(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); },
    entries: () => JSON.parse(values.get(storageKey) ?? '{"entries":[]}').entries, raw: () => values.get(storageKey) };
}
const plate = (count: number) => [{ id: 'recipe:plate', first: 0, count }];

describe('правка числа машин рядом с отметками постройки', () => {
  it('запись без multiples читается как «правки нет», отметки прежние', () => {
    const store = storage({ entries: [{ fingerprint: 'plan-a', scope: 's', ids: [], ranges: { 'recipe:plate': [[0, 12]] } }] });
    expect(readState(store, model(), 's')).toEqual({ ranges: { 'recipe:plate': [[0, 12]] }, multiples: {} });
  });
  it('правка сохраняет отметки: построено 12 из 80', () => {
    const store = storage({ entries: [{ fingerprint: 'plan-a', scope: 's', ids: [], ranges: { 'recipe:plate': [[0, 12]] } }] });
    updateState(store, model(), 's', state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    const saved = readState(store, model(), 's');
    expect(saved.multiples).toEqual({ 'recipe:plate': 4 });
    expect(builtCount(saved.ranges, plate(80))).toBe(12);
  });
  it('старый список ids означает расчётное число машин, а не изменённое', () => {
    const store = storage({ fingerprint: 'plan-a', ids: ['recipe:plate'] });
    updateState(store, model(), 's', state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    expect(builtCount(readState(store, model(), 's').ranges, plate(80))).toBe(77);
  });
  it('отметка из вкладки с прежней правкой не стирает правку другой вкладки', () => {
    const store = storage();
    updateState(store, model(), 's', state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    updateState(store, model(), 's', state => ({ ...state, ranges: { 'recipe:rod': [[0, 1]] } }));
    expect(readState(store, model(), 's')).toEqual({ ranges: { 'recipe:rod': [[0, 1]] }, multiples: { 'recipe:plate': 4 } });
  });
  it('отметка из вкладки, где машин ещё 80, не оставляет скрытых отметок после возврата к 77', () => {
    const store = storage();
    updateState(store, model(), 's', state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    updateState(store, model(), 's', state => ({ ...state, multiples: {} }));
    updateState(store, model(), 's', state => ({ ...state, ranges: { 'recipe:plate': [[0, 80]] } }));
    expect(readState(store, model(), 's').ranges).toEqual({ 'recipe:plate': [[0, 77]] });
  });
  it('правка, которая вместе с правкой другой вкладки не проходит проверку, не записывается', () => {
    const store = storage();
    updateState(store, model(), 's', changeMultiples(() => ({ 'recipe:plate': 4 }), () => true));
    const accepts = (next: Record<string, number>) => Object.keys(next).length < 2;
    const after = updateState(store, model(), 's', changeMultiples(current => ({ ...current, 'recipe:rod': 4 }), accepts));
    expect(after.multiples).toEqual({ 'recipe:plate': 4 });
    expect(readState(store, model(), 's').multiples).toEqual({ 'recipe:plate': 4 });
  });
  it('правки без отметок не вытесняют отметки другой фабрики, и наоборот', () => {
    const store = storage();
    const mark = (plan: string, scope: string) => updateState(store, model(plan), scope, state => ({ ...state, ranges: { 'recipe:plate': [[0, 77]] } }));
    const edit = (plan: string, scope: string) => updateState(store, model(plan), scope, state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    mark('plan-a', 'a');
    for (let i = 0; i < 25; i++) edit(`plan-b${i}`, 'b');
    expect(readState(store, model('plan-a'), 'a').ranges).toEqual({ 'recipe:plate': [[0, 77]] });
    expect(readState(store, model('plan-b5'), 'b').multiples).toEqual({ 'recipe:plate': 4 });
    expect(readState(store, model('plan-b4'), 'b').multiples).toEqual({});
    for (let i = 0; i < 19; i++) mark(`plan-c${i}`, 'c');
    expect(readState(store, model('plan-a'), 'a').ranges).toEqual({ 'recipe:plate': [[0, 77]] });
    expect(readState(store, model('plan-b5'), 'b').multiples).toEqual({ 'recipe:plate': 4 });
    mark('plan-c19', 'c');
    expect(readState(store, model('plan-a'), 'a').ranges).toEqual({});
  });
  it('правка принадлежит своей фабрике и своему плану', () => {
    const store = storage();
    updateState(store, model(), 's', state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    expect(readState(store, model('plan-b'), 's').multiples).toEqual({});
    expect(readState(store, model(), 'other').multiples).toEqual({});
  });
  it('без правки поле multiples не записывается, снятая правка его убирает', () => {
    const store = storage();
    updateState(store, model(), 's', state => ({ ...state, multiples: { 'recipe:plate': 4 } }));
    expect(store.entries()[0]).toHaveProperty('multiples');
    updateState(store, model(), 's', state => ({ ...state, multiples: {} }));
    expect(store.entries()).toEqual([{ fingerprint: 'plan-a', scope: 's', ids: [], ranges: {} }]);
  });
  it.each([0, 1, 1.5, '4', 101, null])('повреждённое N (%s) — ошибка, хранилище не переписано', value => {
    const store = storage({ entries: [{ fingerprint: 'plan-a', scope: 's', ids: [], ranges: {}, multiples: { 'recipe:plate': value } }] }), before = store.raw();
    expect(() => readState(store, model(), 's')).toThrow();
    expect(() => updateState(store, model(), 's', state => state)).toThrow();
    expect(store.raw()).toBe(before);
  });
  it.each([null, [], 'x'])('повреждённое multiples (%j) — ошибка', value => {
    expect(() => readState(storage({ entries: [{ fingerprint: 'plan-a', ids: [], multiples: value }] }), model(), 's')).toThrow();
  });
});

describe('clipBuilt', () => {
  it('снимает отметки машин сверх нового числа и не трогает остальные', () => {
    const built = { 'recipe:plate': [[0, 10], [76, 80]] as [number, number][], 'recipe:rod': [[0, 5]] as [number, number][] };
    expect(clipBuilt(built, { 'recipe:plate': 77 })).toEqual({ 'recipe:plate': [[0, 10], [76, 77]], 'recipe:rod': [[0, 5]] });
  });
  it('убирает блок, у которого не осталось отметок', () => {
    expect(clipBuilt({ 'recipe:plate': [[77, 80]] }, { 'recipe:plate': 77 })).toEqual({});
  });
});
