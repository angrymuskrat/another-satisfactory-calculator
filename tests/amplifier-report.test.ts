import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { buildConstruction } from '../packages/domain/construction';
import { hasSolution, type Plan, type Result } from '../packages/domain/types';
import { AmplifierReport } from '../apps/web/src/AmplifierReport';
import { editedModel } from '../apps/web/src/MachineMultiple';
import type { MachineMultiples } from '../packages/solver/machineMultiples';
import { fixture } from './p2Fixture';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

type Options = { patch?: Partial<Pick<Result, 'status' | 'searchProgress'>>; stale?: boolean; multiples?: MachineMultiples; withoutModel?: boolean };
function shown(edit: (plan: Plan) => void, options: Options = {}) {
  const { catalog, plan } = fixture(); edit(plan);
  const solved = solve(catalog, plan, highs);
  if (!hasSolution(solved)) throw new Error(solved.status);
  const base = { ...buildConstruction(catalog, plan, solved), fingerprint: '' };
  const edited = editedModel(catalog, plan, base, solved, options.multiples ?? {});
  expect(edited.errors).toEqual([]);
  const result = { ...edited.result, ...options.patch } as typeof solved;
  const markup = renderToStaticMarkup(createElement(AmplifierReport, { catalog, plan, result, production: options.withoutModel ? null : edited.model.production, stale: !!options.stale, edited: edited.result !== solved }));
  return { markup, text: markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), result };
}
const minimumBuildings = (plan: Plan) => { plan.mode = 'target'; plan.targets[0].rate = 40; plan.settings.objective = 'buildings'; plan.sources[0].limit = 120; plan.somersloopBudget = 3; };
const COMPARE = 'Сравнить без петлевиков';
const PROVEN = 'Оптимум доказан: при цели и ограничениях этого плана больше петлевиков его не улучшают.';

describe('раздел «Петлевики» в результатах', () => {
  it('показывает итог, таблицу размещения и остаток доказанного оптимума', () => {
    const { text, result } = shown(minimumBuildings);
    expect(result.status).toBe('optimal');
    expect(text).toContain('Петлевики Оптимум доказан 1 из 3 занято');
    expect(text).toContain('Рецепт Машин На машину Всего plate Конструктор 1 1 1');
    expect(text).toContain('Осталось 2. ' + PROVEN);
    expect(text).toContain(COMPARE);
  });
  it('завершённый расчёт с подбором частот не назван ни недосчитанным, ни доказанным', () => {
    const { text, result } = shown(plan => { minimumBuildings(plan); plan.settings.objective = 'smooth-power'; });
    expect(result.status).toBe('approximate');
    expect(text).toContain('Допустимое приближение');
    expect(text).toContain('Оптимум не доказан: размещение может быть не лучшим.');
    expect(text).not.toContain('Расчёт не доведён до конца');
    expect(text).not.toContain(PROVEN);
  });
  it('результат с отметкой прерванного поиска назван недосчитанным (отметка подставлена)', () => {
    const { text } = shown(minimumBuildings, { patch: { status: 'approximate', searchProgress: { completedTiers: 1 } } });
    expect(text).toContain('Осталось 2. Расчёт не доведён до конца: размещение может быть не лучшим.');
    expect(text).not.toContain(PROVEN);
    expect(text).not.toContain('Оптимум не доказан');
  });
  it('цель «меньше энергии» не ставит ни одного: таблицы и кнопки сравнения нет', () => {
    const { text, markup, result } = shown(plan => { minimumBuildings(plan); plan.settings.objective = 'power'; });
    expect(result.somersloops ?? 0).toBe(0);
    expect(text).toContain('0 из 3 занято');
    expect(text).toContain('Петлевики не поставлены. ' + PROVEN);
    expect(markup).not.toContain('<table');
    expect(text).not.toContain(COMPARE);
  });
  it('занятый целиком запас строки об остатке не даёт', () => {
    const exact = shown(plan => { plan.somersloopBudget = 1; }).text;
    expect(exact).toContain('1 из 1 занято');
    expect(exact).not.toContain('Осталось');
    expect(exact).not.toContain('Оптимум доказан:');
  });
  it('режим «оставить» отправляет к линиям и при подборе частот', () => {
    const { text, result } = shown(plan => {
      plan.settings.objective = 'smooth-power'; plan.sources[0].limit = 60; plan.somersloopBudget = 1; plan.expansion = 'keep';
      plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops: 0, duty: 1, locked: false }];
    });
    expect(result.status).toBe('approximate');
    expect(text).toContain('Петлевики не поставлены. В режиме «оставить» расчёт не ставит петлевики сам: они задаются только у построенных линий.');
    expect(text).not.toContain('размещение может быть не лучшим');
  });
  it('после правки «две усиленные машины» занято 2 из 3, остаток объяснён правкой, сравнение не предлагается', () => {
    const { text } = shown(plan => { minimumBuildings(plan); plan.settings.objective = 'smooth-power'; }, { multiples: { 'boost:plate:1': 2 } });
    expect(text).toContain('2 из 3 занято');
    expect(text).toContain('plate Конструктор 2 1 2');
    expect(text).toContain('Осталось 1. Число машин изменено вручную.');
    expect(text).not.toContain(COMPARE);
  });
  it('план с поиском Парето сравнение не предлагает: руды хватает только с петлевиками', () => {
    const scarce = (pareto: boolean) => shown(plan => { minimumBuildings(plan); plan.sources[0].limit = 30; plan.settings.objective = 'smooth-power'; plan.settings.pareto = pareto; });
    const pareto = scarce(true);
    expect(pareto.result.somersloops).toBeGreaterThan(0);
    expect(pareto.text).not.toContain(COMPARE);
    const plain = scarce(false);
    expect(plain.result.somersloops).toBeGreaterThan(0);
    expect(plain.text).toContain(COMPARE);
  });
  it('без запаса и без петлевиков в линиях раздела нет', () => {
    expect(shown(() => {}).markup).toBe('');
    expect(shown(plan => { plan.somersloopBudget = 0; }).markup).toBe('');
  });
  it('устаревший отчёт сравнение не предлагает', () => {
    const { text } = shown(plan => { plan.somersloopBudget = 1; }, { stale: true });
    expect(text).toContain('1 из 1 занято');
    expect(text).not.toContain(COMPARE);
  });
  it('без модели строительства остаётся только итог: ни таблицы, ни объяснения, ни сравнения', () => {
    const bare = shown(plan => { plan.somersloopBudget = 3; }, { withoutModel: true });
    expect(bare.text).toBe('Петлевики Оптимум доказан 1 из 3 занято');
  });
});
