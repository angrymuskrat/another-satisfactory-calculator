import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { buildConstruction } from '../packages/domain/construction';
import { hasSolution, type Plan, type Result } from '../packages/domain/types';
import { AmplifierReport } from '../apps/web/src/AmplifierReport';
import { fixture } from './p2Fixture';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

type Options = { afterSolve?: (plan: Plan) => void; patch?: Partial<Pick<Result, 'status' | 'searchProgress'>>; stale?: boolean; edited?: boolean; withoutModel?: boolean };
function shown(edit: (plan: Plan) => void, options: Options = {}) {
  const { catalog, plan } = fixture(); edit(plan);
  const solved = solve(catalog, plan, highs);
  if (!hasSolution(solved)) throw new Error(solved.status);
  options.afterSolve?.(plan);
  const result = { ...solved, ...options.patch } as typeof solved;
  const production = options.withoutModel ? null : buildConstruction(catalog, plan, solved).production;
  const markup = renderToStaticMarkup(createElement(AmplifierReport, { catalog, plan, result, production, stale: !!options.stale, edited: options.edited }));
  return { markup, text: markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), result };
}
const minimumBuildings = (plan: Plan) => { plan.mode = 'target'; plan.targets[0].rate = 40; plan.settings.objective = 'buildings'; plan.sources[0].limit = 120; plan.somersloopBudget = 3; };
const COMPARE = 'Сравнить без петлевиков';

describe('раздел «Петлевики» в результатах', () => {
  it('показывает итог, таблицу размещения и остаток доказанного оптимума с названием цели', () => {
    const { text, result } = shown(minimumBuildings);
    expect(result.status).toBe('optimal');
    expect(text).toContain('Петлевики Оптимум доказан 1 из 3 занято');
    expect(text).toContain('Рецепт Машин На машину Всего plate Конструктор 1 1 1');
    expect(text).toContain('Осталось 2. При цели «меньше зданий» и заданных ограничениях дополнительные петлевики план не улучшают.');
    expect(text).toContain(COMPARE);
  });
  it('завершённый расчёт с подбором частот не назван недосчитанным', () => {
    const { text, result } = shown(plan => { minimumBuildings(plan); plan.settings.objective = 'smooth-power'; });
    expect(result.status).toBe('approximate');
    expect(text).toContain('Допустимое приближение');
    expect(text).toContain('Оптимум не доказан: размещение может быть не лучшим.');
    expect(text).not.toContain('Расчёт не доведён до конца');
    expect(text).not.toContain('план не улучшают');
  });
  it('прерванный поиск назван недосчитанным', () => {
    const { text } = shown(minimumBuildings, { patch: { status: 'approximate', searchProgress: { completedTiers: 1 } } });
    expect(text).toContain('Осталось 2. Расчёт не доведён до конца: размещение может быть не лучшим.');
  });
  it('цель «меньше энергии» не ставит ни одного: таблицы и кнопки сравнения нет', () => {
    const { text, markup, result } = shown(plan => { minimumBuildings(plan); plan.settings.objective = 'power'; });
    expect(result.somersloops ?? 0).toBe(0);
    expect(text).toContain('0 из 3 занято');
    expect(text).toContain('Петлевики не поставлены. При цели «меньше энергии» и заданных ограничениях петлевики план не улучшают: усиленная машина потребляет вчетверо больше.');
    expect(markup).not.toContain('<table');
    expect(text).not.toContain(COMPARE);
  });
  it('максимум выпуска: остаток назван целью «максимум выпуска», занятый целиком запас строки не даёт', () => {
    expect(shown(plan => { plan.somersloopBudget = 3; }).text).toContain('Осталось 2. При цели «максимум выпуска» и заданных ограничениях дополнительные петлевики план не улучшают.');
    const exact = shown(plan => { plan.somersloopBudget = 1; }).text;
    expect(exact).toContain('1 из 1 занято');
    expect(exact).not.toContain('Осталось');
    expect(exact).not.toContain('не улучшают');
  });
  it('режим «оставить» отправляет к линиям, а не к цели', () => {
    const { text } = shown(plan => {
      plan.sources[0].limit = 60; plan.somersloopBudget = 1; plan.expansion = 'keep';
      plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops: 0, duty: 1, locked: false }];
    });
    expect(text).toContain('Петлевики не поставлены. В режиме «оставить» расчёт не ставит петлевики сам: их число задаётся у каждой линии.');
    expect(text).not.toContain('не улучшают');
  });
  it('после ручной правки числа машин остаток объяснён правкой, сравнение не предлагается', () => {
    const { text } = shown(minimumBuildings, { patch: { status: 'approximate' }, edited: true });
    expect(text).toContain('Осталось 2. Число машин изменено вручную.');
    expect(text).not.toContain(COMPARE);
  });
  it('вариант Парето не называет цель и не предлагает сравнение', () => {
    const { text } = shown(minimumBuildings, { afterSolve: plan => { plan.settings.pareto = true; } });
    expect(text).toContain('1 из 3 занято');
    expect(text).toMatch(/Осталось 2\.$/);
    expect(text).not.toContain(COMPARE);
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
