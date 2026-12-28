import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { buildConstruction } from '../packages/domain/construction';
import { hasSolution, type Plan } from '../packages/domain/types';
import { AmplifierReport } from '../apps/web/src/AmplifierReport';
import { fixture } from './p2Fixture';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

function shown(edit: (plan: Plan) => void, options: { status?: 'approximate'; stale?: boolean; withoutModel?: boolean } = {}) {
  const { catalog, plan } = fixture(); edit(plan);
  const solved = solve(catalog, plan, highs);
  if (!hasSolution(solved)) throw new Error(solved.status);
  const result = { ...solved, status: options.status ?? solved.status };
  const production = options.withoutModel ? null : buildConstruction(catalog, plan, solved).production;
  const markup = renderToStaticMarkup(createElement(AmplifierReport, { catalog, plan, result, production, stale: !!options.stale }));
  return { markup, text: markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), result };
}
const minimumBuildings = (plan: Plan) => { plan.mode = 'target'; plan.targets[0].rate = 40; plan.settings.objective = 'buildings'; plan.sources[0].limit = 120; };

describe('раздел «Петлевики» в результатах', () => {
  it('показывает итог, таблицу размещения и остаток оптимального плана с названием цели', () => {
    const { text, result } = shown(plan => { minimumBuildings(plan); plan.somersloopBudget = 3; });
    expect(result.status).toBe('optimal');
    expect(text).toContain('Петлевики Оптимум доказан 1 из 3 занято');
    expect(text).toContain('Рецепт Машин На машину Всего plate Конструктор 1 1 1');
    expect(text).toContain('Осталось 2. При цели «меньше зданий» они не улучшают план.');
    expect(text).toContain('Сравнить без петлевиков');
  });
  it('приближённый план не объясняет остаток целью', () => {
    const { text } = shown(plan => { minimumBuildings(plan); plan.somersloopBudget = 3; }, { status: 'approximate' });
    expect(text).toContain('Допустимое приближение');
    expect(text).toContain('Осталось 2. Расчёт не доведён до конца: размещение может быть не лучшим.');
    expect(text).not.toContain('не улучшают план');
  });
  it('цель «меньше энергии» не ставит ни одного: таблицы и кнопки сравнения нет', () => {
    const { text, markup, result } = shown(plan => { minimumBuildings(plan); plan.settings.objective = 'power'; plan.somersloopBudget = 3; });
    expect(result.somersloops ?? 0).toBe(0);
    expect(text).toContain('0 из 3 занято');
    expect(text).toContain('При цели «меньше энергии» петлевики не улучшают план: усиленная машина потребляет вчетверо больше.');
    expect(markup).not.toContain('<table');
    expect(text).not.toContain('Сравнить без петлевиков');
  });
  it('максимум выпуска занимает весь запас: строки об остатке нет', () => {
    const { text } = shown(plan => { plan.somersloopBudget = 1; });
    expect(text).toContain('1 из 1 занято');
    expect(text).not.toContain('Осталось');
    expect(text).not.toContain('не улучшают');
  });
  it('без запаса и без петлевиков в линиях раздела нет', () => {
    expect(shown(() => {}).markup).toBe('');
    expect(shown(plan => { plan.somersloopBudget = 0; }).markup).toBe('');
  });
  it('устаревший отчёт сравнение не предлагает, без модели строительства остаётся только итог', () => {
    expect(shown(plan => { plan.somersloopBudget = 1; }, { stale: true }).text).not.toContain('Сравнить без петлевиков');
    const bare = shown(plan => { plan.somersloopBudget = 1; }, { withoutModel: true });
    expect(bare.text).toContain('1 из 1 занято');
    expect(bare.markup).not.toContain('<table');
  });
});
