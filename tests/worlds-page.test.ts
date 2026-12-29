import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createFactory, createWorld, type World } from '../packages/domain/worlds';
import { factoryLag } from '../packages/domain/factoryWorld';
import { ru } from '../apps/web/src/i18n/ru';
import { en } from '../apps/web/src/i18n/en';
import { FactoryRow } from '../apps/web/src/FactoryRow';
import { WorldCard } from '../apps/web/src/WorldCard';
import { factorySaved, goalSummary, lagText, savedWhen, worldFacts } from '../apps/web/src/worldsPage';

const catalog = catalogJson as Catalog;
const plan = createDefaultPlan(catalog);
const world = (patch: Partial<World> = {}): World => ({ ...createWorld(catalog, 'Основной мир', 'main', plan), ...patch });
const text = (node: ReactNode) => renderToStaticMarkup(node).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const nothing = () => {};
const alternates = catalog.recipes.filter(r => r.alternate).map(r => r.id);
const now = new Date(2026, 11, 28, 15, 0);

describe('сводка мира', () => {
  it('считает открытые рецепты, альтернативные и здания от общего числа в каталоге', () => {
    const facts = worldFacts(catalog, world({ unlockedRecipeIds: [...world().unlockedRecipeIds, alternates[0], alternates[1]], resourceNodes: [{ id: 'n', name: 'Узел', itemId: 'iron-ore', limit: 120 }] }));
    expect(facts.recipes).toEqual([catalog.recipes.length - alternates.length + 2, catalog.recipes.length]);
    expect(facts.alternates).toEqual([2, alternates.length]);
    expect(facts.buildings).toEqual([catalog.buildings.length + 1, catalog.buildings.length + catalog.miners.length]);
    expect(facts).toMatchObject({ beltId: 'belt3', pipeId: 'pipe1', overclock: false, nodes: 1 });
  });
  it('пустой мир даёт нули, а не пропуски', () => {
    const facts = worldFacts(catalog, world({ unlockedRecipeIds: [], unlockedBuildingIds: [] }));
    expect([facts.recipes[0], facts.alternates[0], facts.buildings[0], facts.nodes]).toEqual([0, 0, 0, 0]);
  });
});

describe('подписи строки фабрики', () => {
  it('время сохранения: сегодня — только время, иначе день и месяц', () => {
    expect(savedWhen(new Date(2026, 11, 28, 14, 32).toISOString(), now, 'ru-RU', ru)).toBe('сегодня, 14:32');
    expect(savedWhen(new Date(2026, 11, 21, 23, 10).toISOString(), now, 'ru-RU', ru)).toBe('21 декабря, 23:10');
    expect(savedWhen(new Date(2026, 11, 28, 14, 32).toISOString(), now, 'en-US', en)).toMatch(/^today, /);
  });
  it('закрытая фабрика: время, если оно известно, иначе место хранения', () => {
    const at = new Date(2026, 11, 21, 23, 10).toISOString();
    expect(factorySaved({ at, account: true, now, tag: 'ru-RU', t: ru })).toEqual({ text: 'Сохранено 21 декабря, 23:10', bad: false });
    expect(factorySaved({ at: null, account: true, now, tag: 'ru-RU', t: ru })).toEqual({ text: 'Сохранено в аккаунте', bad: false });
    expect(factorySaved({ at: null, account: false, now, tag: 'ru-RU', t: ru })).toEqual({ text: 'Сохранено в этом браузере', bad: false });
  });
  it('открытая фабрика показывает состояние автосохранения', () => {
    const base = { at: null, account: true, now, tag: 'ru-RU', t: ru };
    expect(factorySaved({ ...base, state: { kind: 'saving' } })).toEqual({ text: 'Сохраняется', bad: false });
    expect(factorySaved({ ...base, state: { kind: 'saved', at: new Date(2026, 11, 28, 14, 32).toISOString() } })).toEqual({ text: 'Сохранено сегодня, 14:32', bad: false });
    expect(factorySaved({ ...base, state: { kind: 'saved', at: null } })).toEqual({ text: 'Сохранено в аккаунте', bad: false });
    expect(factorySaved({ ...base, state: { kind: 'failed', error: null, lastSavedAt: null } })).toEqual({ text: 'Не сохранено', bad: true });
    expect(factorySaved({ ...base, state: { kind: 'invalid', error: null, lastSavedAt: null } })).toEqual({ text: 'Не сохранено', bad: true });
    expect(factorySaved({ ...base, state: { kind: 'conflict', remote: null } })).toEqual({ text: 'Изменена в другой вкладке', bad: true });
  });
  it('отставание называет числа нового и закрытого; без чисел — только сам факт', () => {
    const first = world(), mine = createFactory(plan, 'f', first);
    const opened = { ...first, revision: 2, unlockedRecipeIds: [...first.unlockedRecipeIds.filter(id => id !== plan.settings.enabledRecipeIds[0]), alternates[0], alternates[1]], unlockedMilestoneIds: ['p2:resource-wells'] };
    expect(lagText(factoryLag(catalog, mine, opened), ru)).toBe('Отстала от мира: новое 3, закрыто 1');
    expect(lagText(factoryLag(catalog, mine, { ...first, revision: 2, unlockedRecipeIds: [...first.unlockedRecipeIds, alternates[0]] }), ru)).toBe('Отстала от мира: новое 1');
    expect(lagText(factoryLag(catalog, mine, { ...first, revision: 2, resourceNodes: [{ id: 'n', name: 'Узел', itemId: 'iron-ore', limit: 1 }] }), ru)).toBe('Отстала от мира');
    expect(lagText(factoryLag(catalog, mine, { ...first, revision: 2, name: 'Иначе' }), ru)).toBeNull();
  });
  it('цель: продукт и выпуск; у режима максимума — без числа', () => {
    const item = catalog.items.find(i => i.id === plan.targets[0].itemId)!;
    expect(goalSummary(catalog, { ...plan, mode: 'target' }, ru)).toBe(`${item.name}, 10/мин`);
    expect(goalSummary(catalog, plan, ru)).toBe(`${item.name}, максимум`);
    expect(goalSummary(catalog, { ...plan, targets: [] }, ru)).toBe('Цели не заданы');
  });
});

describe('строка фабрики', () => {
  const row = (props: Partial<Parameters<typeof FactoryRow>[0]> = {}) => text(createElement(FactoryRow, {
    name: 'Моторы', goal: 'Мотор, 25/мин', open: false, saved: { text: 'Сохранено 21 декабря, 23:10', bad: false }, lag: null, recalculate: false, disabled: false,
    onOpen: nothing, onGoToPlan: nothing, onMove: nothing, onDelete: nothing, ...props }));
  it('закрытая фабрика: открыть, перенести, удалить; без «Обновить по миру» и копии', () => {
    const shown = row();
    expect(shown).toContain('Моторы');
    expect(shown).toContain('Сохранено 21 декабря, 23:10');
    expect(shown).toContain('Открыть');
    expect(shown).toContain('Перенести в мир');
    expect(shown).toContain('Удалить');
    expect(shown).not.toContain('Обновить по миру');
    expect(shown).not.toContain('Сохранить копию');
    expect(shown).not.toContain('Открыта');
  });
  it('отставшая фабрика с числами и меткой пересчёта', () => {
    const shown = row({ lag: 'Отстала от мира: новое 7, закрыто 1', recalculate: true, onUpdate: nothing });
    expect(shown).toContain('Отстала от мира: новое 7, закрыто 1');
    expect(shown).toContain('Нужен пересчёт');
    expect(shown).toContain('Обновить по миру');
  });
  it('открытая фабрика: метка, переход к расчёту и копия вместо «Открыть»', () => {
    const shown = row({ open: true, onCopy: nothing, saved: { text: 'Не сохранено', bad: true } });
    expect(shown).toContain('Открыта');
    expect(shown).toContain('К расчёту');
    expect(shown).toContain('Сохранить копию');
    expect(shown).toContain('Не сохранено');
  });
  it('длинное имя стоит целиком и в тексте, и в именах кнопок', () => {
    const name = 'Тяжёлые модульные каркасы на северном плато у водопада, вторая очередь';
    const html = renderToStaticMarkup(createElement(FactoryRow, { name, goal: '', open: false, saved: { text: 'Сохранено в аккаунте', bad: false }, lag: null, recalculate: false, disabled: false,
      onOpen: nothing, onGoToPlan: nothing, onMove: nothing, onDelete: nothing }));
    expect(html).toContain(`>${name}<`);
    expect(html).toContain(`aria-label="Открыть ${name}"`);
    expect(html).toContain(`aria-label="Удалить: ${name}"`);
  });
});

describe('время сохранения', () => {
  const now = new Date(2026, 11, 29, 15, 0);
  it('прошлый год показан с годом, нечитаемая дата — без времени', () => {
    expect(savedWhen(new Date(2025, 11, 29, 12, 0).toISOString(), now, 'ru-RU', ru)).toBe('29 декабря 2025 г., 12:00');
    expect(savedWhen('не дата', now, 'ru-RU', ru)).toBeNull();
    expect(factorySaved({ at: 'не дата', account: true, now, tag: 'ru-RU', t: ru }).text).toBe('Сохранено в аккаунте');
  });
});

describe('карточка мира', () => {
  const card = (props: Partial<Parameters<typeof WorldCard>[0]> = {}, children?: ReactNode) => text(createElement(WorldCard, {
    catalog, world: world(), factories: 0, behind: 0, primary: false, saved: 'Прогресс мира сохранён в аккаунте', excess: [], disabled: false,
    onEdit: nothing, onNew: nothing, onDelete: nothing, ...props }, children));
  it('сводка, число фабрик и отставших', () => {
    const shown = card({ factories: 4, behind: 2 });
    expect(shown).toContain('Основной мир');
    expect(shown).toContain('4 фабрики, отстали от мира: 2');
    expect(shown).toContain(`Рецепты ${catalog.recipes.length - alternates.length} из ${catalog.recipes.length}`);
    expect(shown).toContain(`Альтернативные 0 из ${alternates.length}`);
    expect(shown).toContain('Разгон закрыт');
    expect(shown).not.toContain('Общие месторождения');
    expect(shown).toContain('Прогресс мира сохранён в аккаунте');
  });
  it('мир без фабрик говорит об этом и ждёт первую', () => {
    const shown = card();
    expect(shown).toContain('Фабрик нет');
    expect(shown).toContain('Этот мир ждёт первую фабрику.');
  });
  it('превышение квоты показано в карточке', () => {
    expect(card({ excess: ['Сумма квот общего узла «Северное железо» (130) превышает его лимит (120). Фабрики: Первая, Вторая.'] })).toContain('превышает его лимит (120)');
  });
  it('общие месторождения показаны, когда они есть', () => {
    expect(card({ world: world({ resourceNodes: [{ id: 'n', name: 'Узел', itemId: 'iron-ore', limit: 120 }] }) })).toContain('Общие месторождения 1');
  });
  it('множественное число и кавычки по-английски', () => {
    expect(en.worlds.factoriesCount(1, 0)).toBe('1 factory');
    expect(en.worlds.factoriesCount(3, 1)).toBe('3 factories, behind the world: 1');
    expect(en.worlds.adoptHint(1, 1, 'Mk.3', 'Mk.1')).toContain('1 recipe, 1 building or extractor,');
    expect(en.worlds.quoted('Steel')).toBe('"Steel"');
  });
});
