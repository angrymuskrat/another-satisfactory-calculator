import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { matchesBuildFilter } from '../packages/domain/buildFilter';
import { BuildFilterEmpty } from '../apps/web/src/BuildFilter';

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

describe('пустой список под фильтром', () => {
  const shown = (props: { filter: 'built' | 'next'; allBuilt: boolean; unavailable?: boolean }) =>
    renderToStaticMarkup(createElement(BuildFilterEmpty, { ...props, onFilter: () => {} })).replace(/<[^>]+>/g, '');

  it('«Построенные» без отметок говорят, что построенного нет', () => {
    expect(shown({ filter: 'built', allBuilt: false })).toContain('Построенных зданий пока нет');
  });

  it('«Следующие»: ждём поставок, только пока что-то не построено и порядок известен', () => {
    expect(shown({ filter: 'next', allBuilt: false })).toContain('Сейчас нечего строить: ждём поставок');
    expect(shown({ filter: 'next', allBuilt: true })).toContain('Все здания отмечены построенными');
    expect(shown({ filter: 'next', allBuilt: false, unavailable: true })).toContain('Порядок постройки недоступен');
    expect(shown({ filter: 'next', allBuilt: false, unavailable: true })).not.toContain('ждём поставок');
  });
});
