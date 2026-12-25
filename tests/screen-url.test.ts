import { describe, expect, it } from 'vitest';
import { readScreenUrl, screenHref, SCREENS, type ScreenState } from '../apps/web/src/screenUrl';

const at = (search = '', hash = '') => ({ pathname: '/', search, hash });

describe('экран и вид в адресе', () => {
  it('пустой адрес — «Планирование» и «Инструкция»', () => {
    expect(readScreenUrl('')).toEqual({ screen: 'planner', view: 'instruction' });
  });

  it('известный экран читается, неизвестный и пустой — «Планирование»', () => {
    expect(readScreenUrl('?screen=recipes').screen).toBe('recipes');
    for (const search of ['?screen=nope', '?screen=', '?screen=RECIPES']) expect(readScreenUrl(search).screen).toBe('planner');
  });

  it('вид «Схема» пишется как schematic, остальное — «Инструкция»', () => {
    expect(readScreenUrl('?screen=results&view=schematic').view).toBe('types');
    expect(readScreenUrl('?screen=results&view=types').view).toBe('instruction');
    expect(readScreenUrl('?screen=results&view=').view).toBe('instruction');
  });

  it('«Планирование» с «Инструкцией» — адрес без параметров экрана', () => {
    expect(screenHref({ screen: 'planner', view: 'instruction' }, at('?screen=recipes'))).toBe('/');
  });

  it('чужие параметры и хеш заказа сохраняются', () => {
    expect(screenHref({ screen: 'results', view: 'types' }, at('?x=1', '#order=abc'))).toBe('/?x=1&screen=results&view=schematic#order=abc');
  });

  it('адрес читается в то же состояние для каждого экрана и вида', () => {
    for (const screen of SCREENS) for (const view of ['instruction', 'types'] as const) {
      const state: ScreenState = { screen, view };
      expect(readScreenUrl(new URL(screenHref(state, at()), 'http://h').search)).toEqual(state);
    }
  });

  it('страница предмета читается из адреса и пишется обратно', () => {
    const state: ScreenState = { screen: 'recipes', view: 'instruction', item: 'screw' };
    expect(readScreenUrl('?screen=recipes&item=screw')).toEqual(state);
    expect(screenHref(state, at('?x=1', '#order=abc'))).toBe('/?x=1&screen=recipes&item=screw#order=abc');
  });

  it('предмет при другом экране отбрасывается при чтении и записи', () => {
    for (const search of ['?item=screw', '?screen=results&item=screw', '?screen=nope&item=screw']) expect(readScreenUrl(search)).not.toHaveProperty('item');
    expect(screenHref({ screen: 'technologies', view: 'instruction', item: 'screw' }, at('?screen=recipes&item=screw'))).toBe('/?screen=technologies');
  });

  it('пустой предмет читается как отсутствие, список рецептов убирает его из адреса', () => {
    expect(readScreenUrl('?screen=recipes&item=')).toEqual({ screen: 'recipes', view: 'instruction' });
    expect(screenHref({ screen: 'recipes', view: 'instruction' }, at('?screen=recipes&item=screw'))).toBe('/?screen=recipes');
  });
});
