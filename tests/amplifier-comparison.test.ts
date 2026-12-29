import { beforeAll, describe, expect, it } from 'vitest';
import { createHighs } from '../packages/solver/highs';
import { analyze } from '../packages/solver/analysis';
import { amplifierComparisonRows, amplifierDifference } from '../apps/web/src/amplifierComparison';
import { format } from '../apps/web/src/controls';
import { fixture } from './p2Fixture';

let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

function order() {
  const { catalog, plan } = fixture();
  plan.mode = 'target'; plan.targets[0].rate = 40; plan.settings.objective = 'buildings';
  plan.sources[0].limit = 120; plan.somersloopBudget = 1;
  return { catalog, plan };
}
const rows = (report: ReturnType<typeof analyze>) => amplifierComparisonRows(report)?.map(row => [row.id, +row.withAmplifiers.toFixed(4), +row.without.toFixed(4)]);

describe('строки сравнения «с петлевиками / без»', () => {
  it('тот же выпуск: машины, руда и обе мощности, строки выпуска нет', () => {
    const { catalog, plan } = order();
    expect(rows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))).toEqual([
      ['machines', 1, 2], ['item:ore', 30, 60], ['power', 16, 8], ['peak', 16, 8],
    ]);
  });
  it('узел руды: меньше руды — меньше буров, строка добычи появляется только при разнице', () => {
    const { catalog, plan } = order();
    catalog.miners = [{ id: 'mk1', name: 'Mk1', rate: 30, power: 5, resourceIds: ['ore'] }];
    plan.sources = [{ id: 'ore', itemId: 'ore', kind: 'node', limit: null, count: 2, purity: 1, minerId: 'mk1', clock: 100 }];
    expect(rows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))).toEqual([
      ['machines', 1, 2], ['extraction', 1, 2], ['item:ore', 30, 60], ['power', 21, 18], ['peak', 21, 18],
    ]);
  });
  it('один бур в обоих планах: строки добычи нет', () => {
    const { catalog, plan } = fixture(); plan.somersloopBudget = 1;
    catalog.miners = [{ id: 'mk1', name: 'Mk1', rate: 30, power: 5, resourceIds: ['ore'] }];
    plan.sources = [{ id: 'ore', itemId: 'ore', kind: 'node', limit: null, count: 1, purity: 1, minerId: 'mk1', clock: 100 }];
    expect(rows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))).toEqual([
      ['out:plate', 40, 20], ['machines', 1, 1], ['item:ore', 30, 30], ['power', 21, 9], ['peak', 21, 9],
    ]);
  });
  it('лишний выпуск усиленной линии уходит в утилизатор: строка утилизаторов 1 против 0, мощность 46 против 4', () => {
    const { catalog, plan } = fixture();
    catalog.buildings.push({ id: 'awesome-sink', name: 'Утилизатор', nameEn: 'Sink', power: 30 });
    plan.settings.enabledBuildingIds.push('awesome-sink'); plan.settings.allowSink = true;
    plan.targets[0].maxRate = 20; plan.somersloopBudget = 1; plan.expansion = 'keep';
    plan.lines = [{ id: 'old', name: 'Цех', recipeId: 'plate', count: 1, clock: 100, somersloops: 1, duty: 1, locked: true }];
    expect(rows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))).toEqual([
      ['machines', 1, 1], ['sinks', 1, 0], ['item:ore', 30, 30], ['power', 46, 4], ['peak', 46, 4],
    ]);
  });
  it('два источника одной руды складываются в одну строку', () => {
    const { catalog, plan } = order();
    plan.sources = [{ ...plan.sources[0], limit: 20 }, { ...plan.sources[0], id: 'ore2', limit: 100 }];
    expect(rows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))?.[1]).toEqual(['item:ore', 30, 60]);
  });
  it('при максимуме выпуска первой идёт строка выпуска: 40 против 20', () => {
    const { catalog, plan } = fixture(); plan.somersloopBudget = 1;
    expect(rows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))).toEqual([
      ['out:plate', 40, 20], ['machines', 1, 1], ['item:ore', 30, 30], ['power', 16, 4], ['peak', 16, 4],
    ]);
  });
  it('невыполнимый без петлевиков заказ строк не даёт', () => {
    const { catalog, plan } = order(); plan.sources[0].limit = 30;
    expect(amplifierComparisonRows(analyze(catalog, plan, highs, { kind: 'amplifiers' }))).toBeNull();
  });
});

describe('разница словами', () => {
  const row = (withAmplifiers: number, without: number) => ({ id: 'machines' as const, withAmplifiers, without });
  it('меньше и больше считаются от плана с петлевиками', () => {
    expect(amplifierDifference(row(1, 2), format)).toEqual({ kind: 'less', amount: '1' });
    expect(amplifierDifference(row(16, 8), format)).toEqual({ kind: 'more', amount: '8' });
  });
  it('разница, которая печатается нулём, — без изменений', () => {
    expect(amplifierDifference(row(60, 60), format)).toEqual({ kind: 'same' });
    expect(amplifierDifference(row(60, 60 + 1e-9), format)).toEqual({ kind: 'same' });
  });
});
