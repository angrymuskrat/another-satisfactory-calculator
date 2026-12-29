import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import gameCatalog from '../packages/game-data/catalog.json';
import { MachineMultiple, MultipleForm, MultipleNotice, editedModel, multipleField, type MultipleEdit, type Reclocked } from '../apps/web/src/MachineMultiple';
import { Results } from '../apps/web/src/Results';
import { defaultScope, storageKey } from '../apps/web/src/constructionStore';
import { format } from '../apps/web/src/controls';
import { en } from '../apps/web/src/i18n/en';
import { ru } from '../apps/web/src/i18n/ru';
import { buildConstruction, type ConstructionGroup } from '../packages/domain/construction';
import type { BuiltRanges } from '../packages/domain/constructionProgress';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import { createHighs } from '../packages/solver/highs';
import type { MachineMultiples } from '../packages/solver/machineMultiples';
import { solve } from '../packages/solver/solve';

const catalog = gameCatalog as unknown as Catalog;
let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

/** 77 конструкторов железных пластин по 100%: 4 МВт и 20 пластин в минуту каждый. */
function factory(change: (plan: Plan) => void = () => {}) {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target'; plan.settings.beltId = 'belt5'; plan.settings.enabledRecipeIds = ['iron-plate'];
  plan.targets = [{ itemId: 'iron-plate', rate: 1540, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'ingots', itemId: 'iron-ingot', kind: 'flow', limit: null, count: 1, purity: 1, minerId: '', clock: 100 }];
  change(plan);
  const result = solve(catalog, plan, highs);
  expect(result.status).toBe('approximate');
  return { plan, result, base: buildConstruction(catalog, plan, result) };
}
type Factory = ReturnType<typeof factory>;
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
type FormState = { built?: BuiltRanges; current?: MachineMultiples; group?: Partial<ConstructionGroup> };
function form(source: Factory, value: string, { built = {}, current = {}, group: change = {} }: FormState = {}, component = MultipleForm) {
  const shown = editedModel(catalog, source.plan, source.base, source.result, current).model;
  const edit: MultipleEdit = { catalog, plan: source.plan, base: source.base, result: source.result, shown, current, field: multipleField(value), onApply: () => {} };
  return renderToStaticMarkup(createElement(component, { edit, group: { ...shown.production.find(g => g.id === 'recipe:iron-plate')!, ...change }, built }));
}
const disabled = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map(m => m[0].includes('disabled'));

describe('форма «кратно N» у блока', () => {
  it('до нажатия показывает число машин, частоту и мощность', () => {
    const html = form(factory(), '4');
    expect(text(html)).toContain('77 → 80 машин · 100% → 96,25% · 308 → 304,23 МВт');
    expect(text(html)).toContain('Только этот блок');
    expect(text(html)).toContain('Ко всем конструкторам · 1 блок');
    expect(disabled(html)).toEqual([false, false]);
    expect(text(html)).not.toContain('построен');
  });
  it('предупреждает, что у построенных машин меняется частота', () => {
    expect(text(form(factory(), '4', { built: { 'recipe:iron-plate': [[0, 12]] } }))).toContain('Отмечено построенными: 12. Им нужно выставить частоту 96,25%.');
  });
  it('перед уменьшением называет число снимаемых отметок', () => {
    const html = form(factory(), '6', { built: { 'recipe:iron-plate': [[0, 80]] }, current: { 'recipe:iron-plate': 4 } });
    expect(text(html)).toContain('80 → 78 машин');
    expect(text(html)).toContain('Отметки снимутся у 2 машин.');
    expect(text(html)).toContain('Вернуть расчётное число: 77');
  });
  it('до возврата называет число отметок, которые снимутся в этом блоке', () => {
    const shown = text(form(factory(), '4', { built: { 'recipe:iron-plate': [[0, 80]] }, current: { 'recipe:iron-plate': 4 } }));
    expect(shown).toContain('Вернуть расчётное число: 77');
    expect(shown).toContain('При возврате отметки снимутся у 3 машин.');
  });
  it('возврат, не снимающий отметок, о них не предупреждает', () => {
    expect(text(form(factory(), '4', { built: { 'recipe:iron-plate': [[0, 77]] }, current: { 'recipe:iron-plate': 4 } }))).not.toContain('снимутся');
  });
  it('в заголовке метка правки отделена от названия пробелом', () => {
    const html = form(factory(), '4', { current: { 'recipe:iron-plate': 4 } }, MachineMultiple);
    expect(html.replace(/<[^>]+>/g, '')).toBe('Число машин, кратное N кратно 4');
  });
  it('блок, уже кратный N, не меняется', () => {
    const html = form(factory(), '7');
    expect(text(html)).toContain('Число машин уже кратно 7.');
    expect(disabled(html)).toEqual([true, true]);
  });
  it('несохранимая правка: блок не назван кратным, причина показана', () => {
    const source = factory(plan => { plan.settings.buildingLimits = { constructor: 79 }; });
    const html = text(form(source, '4', { current: { 'recipe:iron-plate': 4 } }));
    expect(html).not.toContain('уже кратно');
    expect(html).toContain('Лимит зданий «Конструктор» — 79, нужно 80.');
  });
  it.each(['', '0', '1', '2,5', '2.5', '101', '-4', 'четыре'])('N = «%s»: кнопки выключены, граница названа', value => {
    const html = form(factory(), value);
    expect(disabled(html)).toEqual([true, true]);
    expect(html).toContain('aria-invalid="true"');
    expect(text(html)).toContain('Введите целое число от 2 до 100.');
  });
  it('отказ называет лимит и нужное число', () => {
    const html = form(factory(plan => { plan.settings.buildingLimits = { constructor: 79 }; }), '4');
    expect(disabled(html)).toEqual([true, true]);
    expect(text(html)).toContain('Лимит зданий «Конструктор» — 79, нужно 80.');
  });
  it('возврат блока, который вместе с правкой другого превысит лимит, выключен с причиной', () => {
    // Стержни округлены 1 → 100 на 1%: их пик растёт до 0,91 МВт и съедает запас, оставленный пластинами.
    const source = factory(plan => {
      plan.settings.enabledRecipeIds = ['iron-plate', 'iron-rod']; plan.settings.peakPowerLimit = 308.1;
      plan.targets.push({ itemId: 'iron-rod', rate: 0.2, weight: 1, scale: 1 });
    });
    const html = form(source, '4', { current: { 'recipe:iron-plate': 4, 'recipe:iron-rod': 100 } });
    expect(text(html)).toContain('Вернуть расчётное число нельзя.');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Вернуть расчётное число: 77</);
  });
  it('на 1% говорит, что машины будут простаивать', () => {
    expect(text(form(factory(plan => { plan.targets[0].rate = 0.4; }), '4'))).toContain('Частота упрётся в 1%: машины будут работать 50% времени.');
  });
  it.each([
    [{ kind: 'extraction' }, 'добытчиков'], [{ kind: 'sink' }, 'утилизатор'], [{ generatedPower: 75 }, 'генератор'], [{ existing: 2 }, 'уществующ'],
  ] as const)('вместо кнопок объясняет, почему правка недоступна: %j', (change, reason) => {
    const html = form(factory(), '4', { group: change as Partial<ConstructionGroup> });
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<input');
    expect(text(html)).toContain(reason);
  });
  it('при учёте конвейеров объясняет запрет', () => {
    const source = factory();
    source.plan.settings.beltRouting = { enabled: true, maxDepth: 4 };
    expect(text(form(source, '4'))).toContain('учёт конвейеров');
  });
  it('английский текст', () => {
    expect(en.machineMultiple.change(77, 80, '100', '96.25', '308', '304.23')).toBe('77 → 80 machines · 100% → 96.25% · 308 → 304.23 MW');
    expect(en.machineMultiple.all(en.machineMultiple.allOf['constructor' as string], 1)).toBe('All Constructors · 1 block');
  });
});

describe('изменённая модель', () => {
  it('сохраняет отпечаток расчётной: отметки и позиции схемы остаются', () => {
    const { plan, base, result } = factory();
    const edited = editedModel(catalog, plan, base, result, { 'recipe:iron-plate': 4 });
    expect(edited.errors).toEqual([]);
    expect(edited.model.production[0].count).toBe(80);
    expect(edited.model.fingerprint).toBe(base.fingerprint);
  });
  it('правка, не прошедшая проверку, оставляет расчётный план и причину', () => {
    const { plan, base, result } = factory();
    const edited = editedModel(catalog, plan, base, result, { 'recipe:gone': 4 });
    expect(edited.model).toBe(base);
    expect(edited.result).toBe(result);
    expect(edited.errors.map(e => e.code)).toEqual(['machineMultiples.blockUnavailable']);
  });
});

describe('плашка правки', () => {
  const notice = (current: MachineMultiples, changed: Reclocked[] = []) => {
    const { plan, base, result } = factory();
    const { model, errors } = editedModel(catalog, plan, base, result, current);
    return renderToStaticMarkup(createElement(MultipleNotice, { base, shown: model, current, errors, reclocked: changed, onReset: () => {} }));
  };
  it('без правки не показана', () => { expect(text(notice({}))).not.toContain('вручную'); });
  it('не называет план оптимальным и предлагает вернуть расчётные числа', () => {
    const shown = text(notice({ 'recipe:iron-plate': 4 }, [{ id: 'recipe:iron-plate', name: 'Железная пластина', count: 12, clock: '96,25' }]));
    expect(shown).toContain('Число машин изменено вручную: 1 блок, машин 77 → 80.');
    expect(shown).toContain('не оптимален');
    expect(shown).toContain('Вернуть расчётные числа');
    expect(shown).toContain('Железная пластина: 12 построенных, частота 96,25%');
  });
  it('после возврата называет новую частоту построенных машин', () => {
    const shown = text(notice({}, [{ id: 'recipe:iron-plate', name: 'Железная пластина', count: 12, clock: '100' }]));
    expect(shown).toContain('Показаны расчётные числа машин.');
    expect(shown).toContain('Железная пластина: 12 построенных, частота 100%');
  });
  it('неприменимая правка названа ошибкой', () => {
    const html = notice({ 'recipe:gone': 4 });
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain('Сохранённую правку числа машин применить нельзя');
    expect(text(html)).toContain('Убрать правку');
  });
});

it('у каждого здания с рецептами есть своё название в кнопке на обоих языках', () => {
  const ids = [...new Set(catalog.recipes.filter(r => !r.generation).map(r => r.buildingId))];
  expect(ids.length).toBe(11);
  for (const messages of [ru, en]) expect(Object.keys(messages.machineMultiple.allOf).sort()).toEqual([...ids].sort());
});

describe('разделы результата с сохранённой правкой', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  function page({ plan, base, result }: Factory, multiples: MachineMultiples, ranges: BuiltRanges = {}) {
    const stored = JSON.stringify({ entries: [{ fingerprint: base.fingerprint, scope: defaultScope, ids: [], ranges, multiples }] });
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === storageKey ? stored : null, setItem: () => {}, removeItem: () => {} });
    return text(renderToStaticMarkup(createElement(Results, { catalog, plan, result, stale: false, running: false, error: null })));
  }
  it('нагрузка сети при самообеспечении считается по изменённым частотам', () => {
    const source = factory(plan => {
      plan.settings.selfSupply = 'coal'; plan.settings.enabledRecipeIds = ['iron-ingot', 'generate-coal'];
      plan.targets = [{ itemId: 'iron-ingot', rate: 90, weight: 1, scale: 1 }];
      plan.sources = ['iron-ore', 'coal', 'water'].map(itemId => ({ id: itemId, itemId, kind: 'flow', limit: 200, count: 1, purity: 1, minerId: '', clock: 100, importPower: 1 }));
    });
    const multiples = { 'recipe:iron-ingot': 4 };
    const edited = editedModel(catalog, source.plan, source.base, source.result, multiples).result.generation!;
    expect(format(edited.localPower)).not.toBe(format(source.result.generation!.localPower));
    expect(page(source, multiples)).toContain(ru.results.mwPair(format(edited.localPower), format(edited.localPeak)));
  });
  it('занятые петлевики считаются по изменённому числу машин', () => {
    const source = factory(plan => { plan.targets[0].rate = 40; plan.somersloopBudget = 2; });
    expect(source.result.somersloops).toBe(1);
    expect(page(source, { 'boost:iron-plate:1': 2 })).toContain('2 ' + ru.results.amplifiers.inUse(2));
  });
  it('правка числа усиленных машин объясняет остаток запаса и убирает сравнение без петлевиков', () => {
    const source = factory(plan => { plan.targets[0].rate = 40; plan.somersloopBudget = 3; });
    const untouched = page(source, {});
    expect(untouched).toContain('1 ' + ru.results.amplifiers.inUse(3));
    expect(untouched).toContain(ru.results.amplifiers.compare);
    expect(untouched).not.toContain(ru.results.amplifiers.reasons.edited);
    const edited = page(source, { 'boost:iron-plate:1': 2 });
    expect(edited).toContain('2 ' + ru.results.amplifiers.inUse(3));
    expect(edited).toContain(ru.results.amplifiers.left(1) + ' ' + ru.results.amplifiers.reasons.edited);
    expect(edited).not.toContain(ru.results.amplifiers.compare);
  });
  it('блоки одного рецепта с усилением и без него различаются в напоминании о частоте', () => {
    const solved = factory(plan => { plan.targets[0].rate = 200; plan.somersloopBudget = 2; });
    // Решатель занимает весь бюджет петлевиков; запас нужен, чтобы увеличить и усиленный блок.
    const plan = { ...solved.plan, somersloopBudget: 10 };
    const source = { ...solved, plan, base: buildConstruction(catalog, plan, solved.result) };
    const ids = source.base.production.map(g => g.id);
    expect(ids).toEqual(expect.arrayContaining(['recipe:iron-plate', 'boost:iron-plate:1']));
    const multiples = Object.fromEntries(source.base.production.map(g => [g.id, g.count + 1]));
    const marked = Object.fromEntries(ids.map(id => [id, [[0, 1]]])) as BuiltRanges;
    const shown = page(source, multiples, marked);
    expect(shown).toContain('Железная пластина: 1 построенная, частота');
    expect(shown).toContain('Железная пластина · усилителей на машину 1: 1 построенная, частота');
  });
  it('при неприменимой правке число снимаемых отметок названо заранее', () => {
    expect(page(factory(), { 'recipe:gone': 4 }, { 'recipe:iron-plate': [[0, 80]] })).toContain('отметки снимутся у 3 машин');
  });
});
