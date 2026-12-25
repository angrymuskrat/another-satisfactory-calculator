import { describe, expect, it } from 'vitest';
import { findItems, itemRecipes } from '../apps/web/src/itemRecipes';
import type { Catalog, Recipe } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';

const catalog = gameCatalog as Catalog;
const ids = (recipes: Recipe[]) => recipes.map(recipe => recipe.id);
const group = (itemId: string, productId: string | null) => itemRecipes(catalog, itemId).usedIn.find(entry => entry.productId === productId);

describe('рецепты предмета', () => {
  it('основной рецепт раньше альтернативных', () => {
    const produced = ids(itemRecipes(catalog, 'screw').produced);
    expect(produced[0]).toBe('screw');
    expect(produced.indexOf('alt-screw')).toBeGreaterThan(0);
    const coal = itemRecipes(catalog, 'coal').produced;
    expect(coal.map(recipe => recipe.alternate)).toEqual([false, false, true, true]);
  });

  it('рецепт с двумя выходами есть на страницах обоих продуктов', () => {
    for (const itemId of ['aluminum-scrap', 'water']) expect(ids(itemRecipes(catalog, itemId).produced)).toContain('aluminum-scrap');
  });

  it('потребители сгруппированы по продукту, основной раньше альтернативных', () => {
    const ingots = ids(group('iron-ore', 'iron-ingot')!.recipes);
    expect(ingots[0]).toBe('iron-ingot');
    expect(ingots).toContain('alt-pure-iron-ingot');
  });

  it('генерация без продукта — группа null; генерация с отходами — группа отходов', () => {
    expect(ids(group('coal', null)!.recipes)).toEqual(['generate-coal']);
    expect(ids(group('uranium-fuel-rod', 'uranium-waste')!.recipes)).toEqual(['generate-uranium-fuel-rod']);
    expect(group('uranium-fuel-rod', null)).toBeUndefined();
  });

  it('каждый рецепт с предметом на входе встречается в потребителях ровно раз, у каждого продукта одна группа', () => {
    for (const item of catalog.items) {
      const { usedIn } = itemRecipes(catalog, item.id);
      const expected = catalog.recipes.filter(recipe => recipe.inputs.some(input => input.itemId === item.id));
      expect(usedIn.flatMap(entry => ids(entry.recipes)).sort(), item.id).toEqual(ids(expected).sort());
      expect(new Set(usedIn.map(entry => entry.productId)).size, item.id).toBe(usedIn.length);
    }
  });

  it('предмет без рецептов, без потребителей и неизвестный ID дают пустые списки', () => {
    expect(itemRecipes(catalog, 'sam').produced).toEqual([]);
    expect(itemRecipes(catalog, 'portable-miner').usedIn).toEqual([]);
    for (const id of ['nope', 'constructor', '']) expect(itemRecipes(catalog, id)).toEqual({ produced: [], usedIn: [] });
  });
});

describe('предметы по запросу', () => {
  it('находит на обоих языках; пустой запрос не находит ничего', () => {
    expect(findItems(catalog.items, 'винт').map(item => item.id)).toContain('screw');
    expect(findItems(catalog.items, ' screw ').map(item => item.id)).toContain('screw');
    expect(findItems(catalog.items, '  ')).toEqual([]);
  });

  it('предмет, введённый полным названием, стоит среди первых восьми', () => {
    const lost = catalog.items.flatMap(item => [item.name, item.nameEn].filter(name => !findItems(catalog.items, name).slice(0, 8).includes(item)));
    expect(lost).toEqual([]);
  });
});
