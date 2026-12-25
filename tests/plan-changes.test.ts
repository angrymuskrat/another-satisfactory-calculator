import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { setActiveLocale } from '../apps/web/src/i18n/active';
import { en } from '../apps/web/src/i18n/en';
import { ru } from '../apps/web/src/i18n/ru';
import { planChanges } from '../apps/web/src/planChanges';

const catalog = gameCatalog as unknown as Catalog;
const base = (): Plan => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'iron-plate', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 240, count: 1, purity: 1, minerId: 'miner-mk2', clock: 100 }];
  return plan;
};
const changed = (edit: (plan: Plan) => void, before = base()) => {
  const after = structuredClone(before);
  edit(after);
  return planChanges(catalog, before, after, ru);
};

afterEach(() => setActiveLocale({ id: 'ru', tag: 'ru-RU' }));

describe('что изменилось в плане после расчёта', () => {
  it('одинаковые планы изменений не дают', () => {
    expect(changed(() => {})).toEqual([]);
  });

  it('источник: предел было → стало, в том числе ноль и «без лимита»', () => {
    expect(changed(p => { p.sources[0].limit = 300; })).toEqual(['источник «Железная руда» 240 → 300']);
    expect(changed(p => { p.sources[0].limit = 0; })).toEqual(['источник «Железная руда» 240 → 0']);
    expect(changed(p => { p.sources[0].limit = null; })).toEqual(['источник «Железная руда» 240 → без лимита']);
  });

  it('месторождение: предел считается по добытчику, частоте и числу узлов', () => {
    const before = base();
    before.sources[0] = { ...before.sources[0], kind: 'node', limit: null };
    expect(changed(p => { p.sources[0].count = 2; }, before)).toEqual(['источник «Железная руда» 120 → 240']);
  });

  it('источник: добавлен, убран, сменил предмет', () => {
    expect(changed(p => { p.sources.push({ ...p.sources[0], id: 'copper', itemId: 'copper-ore' }); })).toEqual(['источник «Медная руда» добавлен']);
    expect(changed(p => { p.sources = []; })).toEqual(['источник «Железная руда» убран']);
    expect(changed(p => { p.sources[0].itemId = 'copper-ore'; })).toEqual(['источник «Железная руда» заменён на «Медная руда»']);
  });

  it('источник: правка без смены предела и предел, неотличимый на экране, называются изменением, а не «240 → 240»', () => {
    expect(changed(p => { p.sources[0].importPower = 5; })).toEqual(['источник «Железная руда» изменён']);
    expect(changed(p => { p.sources[0].limit = 240 + 1e-9; })).toEqual(['источник «Железная руда» изменён']);
  });

  it('цель: выпуск было → стало, добавлена, убрана, изменены границы', () => {
    expect(changed(p => { p.targets[0].rate = 12.5; })).toEqual(['цель «Железная пластина» 10 → 12,5']);
    expect(changed(p => { p.targets.push({ itemId: 'wire', rate: 1, weight: 1, scale: 1 }); })).toEqual(['цель «Проволока» добавлена']);
    expect(changed(p => { p.targets[0].itemId = 'wire'; })).toEqual(['цель «Проволока» добавлена', 'цель «Железная пластина» убрана']);
    expect(changed(p => { p.targets[0].minRate = 3; })).toEqual(['цель «Железная пластина» изменена']);
  });

  it('рецепты и здания: сколько включено и выключено', () => {
    const [first, second] = base().settings.enabledRecipeIds;
    const alternate = catalog.recipes.find(r => r.alternate)!.id;
    expect(changed(p => { p.settings.enabledRecipeIds = [...p.settings.enabledRecipeIds.filter(id => id !== first && id !== second), alternate]; }))
      .toEqual(['рецепты (включено 1, выключено 2)']);
    expect(changed(p => { p.settings.enabledRecipeIds.push(alternate); })).toEqual(['рецепты (включено 1)']);
    expect(changed(p => { p.settings.enabledBuildingIds.pop(); })).toEqual(['здания (выключено 1)']);
  });

  it('добытчики: выключение считается вместе со зданиями, а не «другими настройками»', () => {
    const before = base();
    before.settings.disabledExtractorIds = ['miner-mk1'];
    expect(changed(p => { p.settings.disabledExtractorIds = ['miner-mk1', 'resource-well-extractor']; })).toEqual(['здания (выключено 2)']);
    expect(changed(p => { delete p.settings.disabledExtractorIds; p.settings.enabledBuildingIds.pop(); }, before)).toEqual(['здания (включено 1, выключено 1)']);
    expect(changed(p => { p.settings.disabledExtractorIds = []; })).toEqual([]);
  });

  it('лента, труба, частота и название плана', () => {
    expect(changed(p => { p.settings.beltId = 'belt5'; p.settings.pipeId = 'pipe2'; p.settings.clock = 150; p.name = 'Другой'; }))
      .toEqual(['Конвейерная лента ур. 3 → Конвейерная лента ур. 5', 'Трубопровод ур. 1 → Трубопровод ур. 2', 'частота 100% → 150%', 'название плана']);
  });

  it('остальное — «другие настройки» одной строкой и после названных правок', () => {
    expect(changed(p => { p.settings.powerLimit = 500; p.settings.allowSink = true; p.sources[0].limit = 300; }))
      .toEqual(['источник «Железная руда» 240 → 300', 'другие настройки']);
    expect(changed(p => { p.batch = { minutes: 60, items: [{ itemId: 'wire', required: 1, stock: 0 }] }; })).toEqual(['другие настройки']);
  });

  it('смена порядка целей — настройка, а порядок ключей, рецептов и пустые необязательные поля — нет', () => {
    const two = base();
    two.targets.push({ itemId: 'wire', rate: 1, weight: 1, scale: 1 });
    expect(changed(p => { p.targets.reverse(); }, two)).toEqual(['другие настройки']);
    expect(changed(p => { p.settings.enabledRecipeIds.reverse(); })).toEqual([]);
    expect(changed(p => { p.settings = Object.fromEntries(Object.entries(p.settings).reverse()) as unknown as Plan['settings']; })).toEqual([]);
    expect(changed(p => { p.settings.pareto = false; p.settings.selfSupply = undefined; p.sources[0].importPower = null; p.targets[0].maxRate = null; })).toEqual([]);
  });

  it('партия: количество и запас предмета было → стало, время и состав — «другие настройки»', () => {
    const before = base();
    before.batch = { minutes: 60, items: [{ itemId: 'wire', required: 100, stock: 0 }, { itemId: 'iron-plate', required: 50, stock: 5 }] };
    expect(changed(p => { p.batch!.items[0].required = 250; }, before)).toEqual(['партия «Проволока» 100 → 250']);
    expect(changed(p => { p.batch!.items[1].stock = 0; }, before)).toEqual(['запас для партии «Железная пластина» 5 → 0']);
    expect(changed(p => { p.batch!.items[0] = { itemId: 'wire', required: 250, stock: 10 }; }, before)).toEqual(['партия «Проволока» 100 → 250', 'запас для партии «Проволока» 0 → 10']);
    expect(changed(p => { p.batch!.items[0].required = 100 + 1e-9; }, before)).toEqual(['партия «Проволока» изменена']);
    expect(changed(p => { p.batch!.minutes = 30; }, before)).toEqual(['другие настройки']);
    expect(changed(p => { p.batch!.items.pop(); }, before)).toEqual(['другие настройки']);
    setActiveLocale({ id: 'en', tag: 'en-US' });
    const after = structuredClone(before);
    after.batch!.items[0] = { itemId: 'wire', required: 1250, stock: 10 };
    expect(planChanges(catalog, before, after, en)).toEqual(['batch "Wire" 100 → 1,250', 'batch stock "Wire" 0 → 10']);
  });

  it('названия и слова — на текущем языке', () => {
    setActiveLocale({ id: 'en', tag: 'en-US' });
    const before = base(), after = structuredClone(before);
    after.sources[0].limit = 1300;
    after.targets[0].rate = 12.5;
    expect(planChanges(catalog, before, after, en)).toEqual(['source "Iron Ore" 240 → 1,300', 'goal "Iron Plate" 10 → 12.5']);
  });
});
