import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beltGroups } from '../packages/domain/beltGroups';
import { buildConstruction, type ConstructionGroup, type ConstructionModel } from '../packages/domain/construction';
import { BeltGroups } from '../apps/web/src/BeltGroups';
import { createDefaultPlan } from '../packages/domain/defaults';
import { plainText } from '../packages/domain/messages';
import type { Catalog, Plan, Result } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { Construction } from '../apps/web/src/Construction';
import type { ConstructionMarks } from '../apps/web/src/useConstructionMarks';
import { setActiveLocale } from '../apps/web/src/i18n/active';
import { en } from '../apps/web/src/i18n/en';

const catalog = gameCatalog as unknown as Catalog;
afterEach(() => setActiveLocale({ id: 'ru', tag: 'ru-RU' }));

const transport = { belt: { id: 'belt5', name: 'Конвейерная лента ур. 5', rate: 780 }, pipe: { id: 'pipe2', name: 'Трубопровод ур. 2', rate: 600 } };
const plates = { count: 77, activeInputs: [{ itemId: 'iron-ingot', rate: 30 }], activeOutputs: [{ itemId: 'iron-plate', rate: 20 }] };
const solid = () => false;

describe('группы блока по ленте', () => {
  it('делит 77 машин на три почти равные группы по входу в 30/мин', () => {
    expect(beltGroups(plates, solid, transport)).toEqual({ sizes: [{ machines: 26, groups: 2 }, { machines: 25, groups: 1 }],
      limiting: { itemId: 'iron-ingot', direction: 'input', carrier: 'belt', perMachine: 30, capacity: 780 } });
  });

  it('не делит блок, который входит в одну ленту, и делит с первой лишней машины', () => {
    expect(beltGroups({ ...plates, count: 26 }, solid, transport)).toBeNull();
    expect(beltGroups({ ...plates, count: 27 }, solid, transport)?.sizes).toEqual([{ machines: 14, groups: 1 }, { machines: 13, groups: 1 }]);
  });

  it('жидкость считает по трубе, самый тесный предмет называет в limiting', () => {
    const refinery = { count: 12, activeInputs: [{ itemId: 'water', rate: 180 }, { itemId: 'bauxite', rate: 120 }], activeOutputs: [] };
    const result = beltGroups(refinery, id => id === 'water', transport);
    expect(result?.sizes).toEqual([{ machines: 3, groups: 4 }]);
    expect(result?.limiting.itemId).toBe('water');
    expect(result?.limiting.capacity).toBe(600);
    expect(result?.limiting.carrier).toBe('pipe');
  });

  it('выход тоже ограничивает группу', () => {
    const result = beltGroups({ count: 10, activeInputs: [{ itemId: 'a', rate: 10 }], activeOutputs: [{ itemId: 'b', rate: 200 }] }, solid, transport);
    expect(result?.sizes).toEqual([{ machines: 3, groups: 2 }, { machines: 2, groups: 2 }]);
    expect(result?.limiting).toEqual({ itemId: 'b', direction: 'output', carrier: 'belt', perMachine: 200, capacity: 780 });
  });

  it('миллион машин даёт не больше двух размеров групп', () => {
    const result = beltGroups({ ...plates, count: 1_000_001 }, solid, transport);
    expect(result?.sizes).toEqual([{ machines: 26, groups: 38451 }, { machines: 25, groups: 11 }]);
  });

  it('одна машина с потоком больше ленты, пустая группа и нулевой расход не дают разбиения', () => {
    expect(beltGroups({ count: 5, activeInputs: [], activeOutputs: [{ itemId: 'x', rate: 1200 }] }, solid, transport)).toBeNull();
    expect(beltGroups({ ...plates, count: 0 }, solid, transport)).toBeNull();
    expect(beltGroups({ count: 100, activeInputs: [{ itemId: 'x', rate: 0 }], activeOutputs: [] }, solid, transport)).toBeNull();
  });
});

function factory(machines: number, beltRouting: boolean): ConstructionModel {
  const plan: Plan = createDefaultPlan(catalog);
  plan.settings.objective = 'power'; plan.settings.beltId = 'belt5';
  plan.settings.enabledRecipeIds = ['iron-plate'];
  plan.settings.enabledBuildingIds = catalog.buildings.map(b => b.id);
  const seconds = catalog.recipes.find(r => r.id === 'iron-plate')!.seconds;
  const result: Result = { status: 'optimal', message: plainText(''), products: [],
    steps: [{ recipeId: 'iron-plate', cycles: machines * 60 / seconds, machines, installedMachines: machines, power: 0, powerMax: 0, inputs: [], outputs: [] }],
    resources: [], surplus: [], power: 0, productionPower: 0, extractionPower: 0, sinkPower: 0, installedPower: 0, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  return beltRouting ? { ...model, beltRouting: {} as NonNullable<ConstructionModel['beltRouting']> } : model;
}
const marks = { built: {}, ranges: {}, error: null, mark: () => {} } as unknown as ConstructionMarks;
const html = (model: ConstructionModel) => renderToStaticMarkup(createElement(Construction, { catalog, model, destinations: { products: [] }, marks, progress: null, view: 'instruction', onView: () => {}, clockLimit: 100 }));
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/[\s ]+/g, ' ');

describe('группы блока в инструкции', () => {
  it('77 конструкторов получают сворачиваемую строку «Разделить на 3 группы» с размерами групп', () => {
    const markup = html(factory(77, false));
    expect(markup).toContain('class="belt-groups"');
    expect(text(markup)).toContain('Разделить на 3 группы');
    const shown = text(markup);
    expect(shown).toMatch(/2 группы по 26 машин Вход: Железный слиток 780 /);
    expect(shown).toMatch(/1 группа по 25 машин Вход: Железный слиток 750 /);
    expect(shown).toContain('Теснее всего: Железный слиток, 30 на машину при 780 (Конвейерная лента ур. 5)');
  });

  it('блок из миллиона машин выводит строку на размер группы, а не на группу', () => {
    const block = { ...plates, count: 1_000_001 } as unknown as ConstructionGroup;
    const markup = renderToStaticMarkup(createElement(BeltGroups, { catalog, group: block, transport }));
    expect(markup.match(/<li/g)).toHaveLength(2);
    expect(text(markup)).toContain('Разделить на 38462 группы');
    expect(text(markup)).toContain('38451 группа по 26 машин');
  });

  it('по-английски лента названа по-английски', () => {
    setActiveLocale({ id: 'en', tag: 'en-US' });
    const shown = text(html(factory(77, false)));
    expect(shown).toContain('(Conveyor Belt Mk.5)');
    expect(shown).not.toContain('Конвейерная');
  });

  it('английская строка размера группы склоняет оба числа', () => {
    expect(en.beltGroups.groupsOf(2, 26)).toBe('2 groups of 26 machines');
    expect(en.beltGroups.groupsOf(1, 1)).toBe('1 group of 1 machine');
  });

  it('теснее всего по жидкости — называется труба', () => {
    const refinery = { count: 12, activeInputs: [{ itemId: 'water', rate: 180 }], activeOutputs: [] } as unknown as ConstructionGroup;
    const shown = text(renderToStaticMarkup(createElement(BeltGroups, { catalog, group: refinery, transport })));
    expect(shown).toContain('(Трубопровод ур. 2)');
    setActiveLocale({ id: 'en', tag: 'en-US' });
    expect(text(renderToStaticMarkup(createElement(BeltGroups, { catalog, group: refinery, transport })))).toContain('(Pipeline Mk.2)');
  });

  it('блок, помещающийся в одну ленту, строки не получает', () => {
    expect(html(factory(5, false))).not.toContain('belt-groups');
  });

  it('при учёте лент в модели строки нет', () => {
    expect(html(factory(77, true))).not.toContain('belt-groups');
  });
});
