import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildConstruction } from '../packages/domain/construction';
import { buildingSummary } from '../packages/domain/buildingSummary';
import { markBuilt, type BuiltRanges } from '../packages/domain/constructionProgress';
import { createDefaultPlan } from '../packages/domain/defaults';
import { plainText } from '../packages/domain/messages';
import type { Catalog, Plan, Result, Source } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { BuildingSummary } from '../apps/web/src/BuildingSummary';
import { Construction } from '../apps/web/src/Construction';
import { setActiveLocale } from '../apps/web/src/i18n/active';
import { render } from './renderError';

const catalog = gameCatalog as unknown as Catalog;
afterEach(() => setActiveLocale({ id: 'ru', tag: 'ru-RU' }));

/** Steps are given as [recipe, machines], every machine at full load. */
function factory(steps: [string, number][], sources: Source[], surplus: Result['surplus'] = [], of = catalog) {
  const plan: Plan = createDefaultPlan(of);
  plan.settings.objective = 'power'; plan.settings.selfSupply = 'coal';
  plan.settings.enabledRecipeIds = steps.map(([id]) => id);
  plan.settings.enabledBuildingIds = of.buildings.map(b => b.id);
  plan.sources = sources;
  const result: Result = { status: 'optimal', message: plainText(''), products: [],
    steps: steps.map(([recipeId, machines]) => ({ recipeId, cycles: machines * 60 / of.recipes.find(r => r.id === recipeId)!.seconds, machines, installedMachines: machines, power: 0, powerMax: 0, inputs: [], outputs: [] })),
    resources: sources.map(s => ({ sourceId: s.id, itemId: s.itemId, rate: 60, limit: null, power: 0 })), surplus,
    power: 0, productionPower: 0, extractionPower: 0, sinkPower: 0, installedPower: 0, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  return buildConstruction(of, plan, result);
}
const node = (itemId: string, minerId: string): Source => ({ id: itemId, itemId, kind: 'node', limit: null, count: 5, purity: 1, minerId, clock: 100 });
const wholeFactory = (of = catalog) => factory([['iron-plate', 3], ['iron-ingot', 5], ['screw', 4], ['generate-coal', 2]],
  [node('iron-ore', 'miner-mk1'), node('coal', 'miner-mk1'), node('water', 'water-extractor')], [{ itemId: 'screw', rate: 10 }], of);
const html = (model: ReturnType<typeof factory>, built: BuiltRanges = {}, of = catalog) => renderToStaticMarkup(createElement(BuildingSummary, { catalog: of, model, built, clockLimit: 100 }));
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/[\s ]+/g, ' ');

describe('сводка по типам зданий', () => {
  it('включает производство, генераторы, добычу и утилизацию; сумма строк равна числу машин завода', () => {
    const model = wholeFactory();
    const rows = buildingSummary(model, {});
    expect(rows.map(r => [r.kind, r.buildingId, r.count])).toEqual([
      ['production', 'constructor', 7], ['production', 'smelter', 5], ['production', 'coal-generator', 2],
      ['extraction', 'miner-mk1', 2], ['extraction', 'water-extractor', 1],
      ['sink', 'awesome-sink', 1],
    ]);
    expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe(model.materials.totalMachines);
    for (const row of rows) expect(row.groups.reduce((sum, g) => sum + g.count, 0)).toBe(row.count);
  });

  it('одинаковое число машин упорядочено по идентификатору здания', () => {
    const model = factory([['iron-plate', 2], ['iron-ingot', 2]], []);
    expect(buildingSummary(model, {}).map(r => r.buildingId)).toEqual(['constructor', 'smelter']);
  });

  it('складывает рецепты одного здания в одну строку, крупные группы первыми', () => {
    const [row] = buildingSummary(wholeFactory(), {});
    expect(row.groups.map(g => [render(g.name), g.count, g.clock])).toEqual([['Винты', 4, 100], ['Железная пластина', 3, 100]]);
  });

  it('группы добычи названы по ресурсу, группа утилизатора — по предмету', () => {
    const rows = buildingSummary(wholeFactory(), {});
    const names = (id: string) => rows.find(r => r.buildingId === id)!.groups.map(g => render(g.name));
    expect(names('miner-mk1')).toEqual(['Железная руда', 'Уголь']);
    expect(names('awesome-sink')).toEqual(['Винты']);
  });

  it('считает отмеченные машины строки и группы, в том числе часть группы', () => {
    const model = wholeFactory(), [screw, plate] = buildingSummary(model, {})[0].groups;
    const built = markBuilt(markBuilt({}, [{ id: plate.id, first: 0, count: 2 }], true), [{ id: screw.id, first: 3, count: 1 }], true);
    const rows = buildingSummary(model, built);
    expect(rows[0].groups.map(g => g.built)).toEqual([1, 2]);
    expect(rows.map(r => r.built)).toEqual([3, 0, 0, 0, 0, 0]);
  });

  it('уже стоящая линия входит в число машин, но без отметки не считается построенной', () => {
    const model = factory([['iron-plate', 3]], []);
    const withLine = { ...model, production: model.production.map(g => ({ ...g, existing: 2 })) };
    expect(buildingSummary(withLine, {}).map(r => [r.built, r.count])).toEqual([[0, 3]]);
  });
});

describe('панель «Завод по типам»', () => {
  it('показывает иконки каждого типа здания, включая добытчиков', () => {
    const markup = html(wholeFactory());
    for (const id of ['constructor', 'smelter', 'coal-generator', 'miner-mk1', 'water-extractor', 'awesome-sink']) {
      expect(markup).toContain(`src="/icons/${id}.png"`);
    }
  });

  it('показывает построено / всего и рецепты с частотой на языке интерфейса', () => {
    const model = wholeFactory(), plate = model.production.find(g => g.recipeId === 'iron-plate')!;
    const built = markBuilt({}, [{ id: plate.id, first: 0, count: 2 }], true);
    expect(text(html(model, built))).toContain('Конструктор 2 / 7 Винты × 4 (100%) Железная пластина × 3 (100%)');
    setActiveLocale({ id: 'en', tag: 'en-US' });
    expect(text(html(model, built))).toContain('Constructor 2 / 7 Screws × 4 (100%) Iron Plate × 3 (100%)');
  });

  it('каждый рецепт типа — отдельный пункт списка', () => {
    const type = html(factory([['iron-plate', 3], ['screw', 4]], [])).match(/<details class="board-type">.*?<\/details>/)![0];
    expect([...type.matchAll(/<li>(.*?)<\/li>/g)].map(m => text(m[1]).trim())).toEqual(['Винты × 4 (100%)', 'Железная пластина × 3 (100%)']);
  });

  it('настройки одного рецепта с разным усилением подписаны по-разному', () => {
    const model = factory([['iron-plate', 3]], []), [plain] = model.production;
    const boosted = { ...model, production: [plain, { ...plain, id: 'boost:iron-plate:1', count: 2, somersloops: 1 }] };
    const shown = text(html(boosted));
    expect(shown).toContain('Железная пластина × 3 (100%)');
    expect(shown).toContain('Железная пластина · усилителей на машину 1 × 2 (100%)');
  });

  it('стоимость названа суммой по всем машинам, включая отмеченные и уже стоящие', () => {
    const known = factory([['iron-plate', 3]], []), shown = text(html(known));
    expect(shown).toContain('По всем машинам завода, включая отмеченные и уже стоящие.');
    expect(shown).not.toContain('известна для');
    const partial = { ...known, materials: { ...known.materials, knownMachines: 2 } };
    expect(text(html(partial))).toContain('По всем машинам завода, включая отмеченные и уже стоящие: стоимость известна для 2 из 3.');
  });

  it('без машин панели нет', () => {
    expect(html(factory([], []))).toBe('');
  });

  it('типы сверх показанных названы числом и остаются доступны', () => {
    const shown = text(html(wholeFactory()));
    expect(shown).toContain('Ещё 1 тип');
    expect(shown.indexOf('Ещё 1 тип')).toBeLessThan(shown.indexOf('ЧУДО-утилизатор'));
    expect(text(html(factory([['iron-plate', 1]], [])))).not.toContain('Ещё');
  });

  it('нагнетатель и экстракторы скважины названы, а не показаны идентификатором', () => {
    const well: Source = { id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 3 }] } };
    const model = factory([], [well]);
    const summary = html(model);
    const shown = text(summary);
    expect(shown).toContain('Экстрактор скважины 0 / 3');
    expect(shown).toContain('Нагнетатель давления скважины 0 / 1');
    expect(shown).not.toContain('resource-well');
    expect(summary).toContain('src="/icons/resource-well-pressurizer.png"');
    expect(summary).toContain('src="/icons/resource-well-extractor.png"');
  });

  it('в инструкции для нагнетателя без потоков видна иконка здания', () => {
    const model = factory([], [{ ...node('water', ''), kind: 'well', well: { satellites: [{ purity: 1, count: 1 }] } }]);
    const instruction = renderToStaticMarkup(createElement(Construction, {
      catalog, model, destinations: { products: [] }, progress: null, clockLimit: 100,
      marks: { built: {}, error: '', mark: () => {}, markParts: () => {} }, view: 'instruction', onView: () => {},
    }));
    expect(instruction).toContain('src="/icons/resource-well-pressurizer.png"');
    expect(instruction).toContain('src="/icons/water.png"');
  });

  it('полная стоимость перечисляет материалы без оговорки о неизвестных машинах', () => {
    const shown = text(html(factory([['iron-plate', 3]], [])));
    expect(shown).toContain('Стоимость постройки');
    expect(shown).not.toContain('неизвестн');
    const cost = catalog.buildings.find(b => b.id === 'constructor')!.buildCost!;
    expect(cost.length).toBeGreaterThan(0);
    for (const item of cost) expect(shown).toContain(`${render({ code: 'construction.name', params: { name: { ref: 'item', id: item.itemId } } })} ${item.amount * 3} шт`);
  });

  it('неполная стоимость сразу называет число машин без стоимости', () => {
    const partial = structuredClone(catalog);
    delete partial.buildings.find(b => b.id === 'smelter')!.buildCost;
    const markup = html(wholeFactory(partial), {}, partial);
    const summary = text(markup.match(/<summary[^>]*>(?:(?!<\/summary>).)*Стоимость постройки(?:(?!<\/summary>).)*<\/summary>/)![0]);
    expect(summary).toContain('без 5 машин: их стоимость неизвестна');
    expect(text(markup)).toContain('Стоимость неизвестна: Плавильня × 5.');
  });
});

describe('частота в сводке по типам зданий', () => {
  it('показывается округлённой вверх до трёх знаков, но не выше предела плана', () => {
    const model = factory([['iron-plate', 3]], []), [plain] = model.production;
    const withClock = (clock: number) => ({ ...model, production: [{ ...plain, clock }] });
    expect(text(html(withClock(33.33331)))).toContain('(33,334%)');
    expect(text(html(withClock(99.9996)))).toContain('(100%)');
  });
});
