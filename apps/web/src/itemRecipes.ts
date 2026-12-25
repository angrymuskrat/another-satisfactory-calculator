import type { Catalog, Item, Recipe } from '../../../packages/domain/types';
import { matchesItem, normalize } from './controls';
import { gameName } from './i18n/gameNames';

export interface ItemRecipes { produced: Recipe[]; usedIn: { productId: string | null; recipes: Recipe[] }[] }

const alternatesLast = (recipes: Recipe[]) => [...recipes].sort((a, b) => Number(a.alternate) - Number(b.alternate));

export function itemRecipes(catalog: Catalog, itemId: string): ItemRecipes {
  const consumers = new Map<string | null, Recipe[]>();
  for (const recipe of catalog.recipes) {
    if (!recipe.inputs.some(input => input.itemId === itemId)) continue;
    const productId = recipe.outputs[0]?.itemId ?? null;
    consumers.set(productId, [...consumers.get(productId) ?? [], recipe]);
  }
  return {
    produced: alternatesLast(catalog.recipes.filter(recipe => recipe.outputs.some(output => output.itemId === itemId))),
    usedIn: [...consumers].map(([productId, recipes]) => ({ productId, recipes: alternatesLast(recipes) })),
  };
}

/** Предметы, название которых начинается с запроса, стоят раньше: список на экране обрезан. */
export function findItems(items: Item[], query: string): Item[] {
  const text = query.trim();
  if (!text) return [];
  const startsWithQuery = (item: Item) => [item.name, item.nameEn, gameName('item', item.id, item.name)].some(name => normalize(name).startsWith(normalize(text)));
  const matches = items.filter(item => matchesItem(item, text));
  return [...matches.filter(startsWithQuery), ...matches.filter(item => !startsWithQuery(item))];
}
