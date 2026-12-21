import { describe, expect, it } from 'vitest';
import { matchesBuildFilter } from '../packages/domain/buildFilter';

describe('фильтр построенного', () => {
  const none = { built: 0, ready: 0 }, onlyBuilt = { built: 3, ready: 0 }, onlyReady = { built: 0, ready: 2 }, both = { built: 2, ready: 1 };

  it('«все» пропускает любое состояние', () => {
    for (const state of [none, onlyBuilt, onlyReady, both]) expect(matchesBuildFilter('all', state)).toBe(true);
  });

  it('«построенные» пропускают только узлы с хотя бы одной построенной машиной', () => {
    expect([none, onlyBuilt, onlyReady, both].map(s => matchesBuildFilter('built', s))).toEqual([false, true, false, true]);
  });

  it('«следующие» пропускают только узлы, которые можно строить сейчас', () => {
    expect([none, onlyBuilt, onlyReady, both].map(s => matchesBuildFilter('next', s))).toEqual([false, false, true, true]);
  });
});
