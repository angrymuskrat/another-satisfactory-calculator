import { createContext } from 'react';
import type { ConstructionView } from './Construction';

export const SCREENS = ['planner', 'results', 'recipes', 'splitters', 'technologies', 'worlds', 'profiles'] as const;
export type Screen = typeof SCREENS[number];
export type ScreenState = { screen: Screen; view: ConstructionView; item?: string };

const ITEM_SCREEN: Screen = 'recipes';
const SCHEMATIC_PARAM = 'schematic';

export function readScreenUrl(search: string): ScreenState {
  const params = new URLSearchParams(search);
  const screen = SCREENS.find(id => id === params.get('screen')) ?? 'planner';
  const item = screen === ITEM_SCREEN && params.get('item');
  return { screen, view: params.get('view') === SCHEMATIC_PARAM ? 'types' : 'instruction', ...(item && { item }) };
}

// Хеш принадлежит ссылкам заказа и якорям переработки, поэтому экран живёт в query.
export function screenHref(state: ScreenState, location: { pathname: string; search: string; hash: string }): string {
  const params = new URLSearchParams(location.search);
  if (state.screen === 'planner') params.delete('screen'); else params.set('screen', state.screen);
  if (state.view === 'types') params.set('view', SCHEMATIC_PARAM); else params.delete('view');
  if (state.screen === ITEM_SCREEN && state.item) params.set('item', state.item); else params.delete('item');
  const search = params.toString();
  return location.pathname + (search ? '?' + search : '') + location.hash;
}

export const ConstructionViewContext = createContext<{ view: ConstructionView; onView: (view: ConstructionView) => void } | null>(null);
export type OpenItem = (itemId: string, from: HTMLElement) => void;
/** Открывает страницу предмета; `from` — кнопка, на которую «Назад» вернёт фокус. null — страница недоступна, название остаётся текстом. */
export const ItemPageContext = createContext<OpenItem | null>(null);
