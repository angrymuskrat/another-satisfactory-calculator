import { beforeAll, describe, expect, it } from 'vitest';
import { alternateEffect, alternateGroups, alternatesOf } from '../apps/web/src/alternateGroups';
import type { AlternatesProgress } from '../apps/web/src/useAlternates';
import { createDefaultPlan } from '../packages/domain/defaults';
import { msg } from '../packages/domain/messages';
import type { Catalog, Result } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { alternateCandidates, analyze, type AnalysisReport, type AnalysisVariant } from '../packages/solver/analysis';
import { createHighs } from '../packages/solver/highs';
import { emptyResult, solve } from '../packages/solver/solve';

const catalog = gameCatalog as Catalog;
const timeout = emptyResult('timeout', msg('analysis.timeBudgetExhausted'));
const variant = (id: string, values: Partial<AnalysisVariant> = {}): AnalysisVariant => ({ id, label: msg('analysis.alternate', { recipe: { ref: 'recipe', id } }), candidateIds: [id], result: timeout, summary: null, comparison: null, benefit: 'unknown', ...values });
const report = (ids: string[], values: Partial<AnalysisReport> = {}): AnalysisReport => ({ kind: 'alternates', baseline: timeout, baselineSummary: null, variants: ids.map(id => variant(id)), noProductionPath: false, complete: true, omittedCandidates: 0, notes: [], ...values });
/** Only the items of the steps matter for grouping. */
const chain = (...itemIds: string[]) => ({ ...timeout, steps: [{ inputs: itemIds.map(itemId => ({ itemId, amount: 1 })), outputs: [] }] }) as unknown as Result;
const shape = (value: AnalysisReport, result: Result) => alternateGroups(catalog, value, result).map(group => [group.itemId, group.variants.map(v => v.id)]);

describe('альтернативы по продуктам', () => {
  it('группы идут по лучшему варианту, строки внутри — в порядке отчёта, ничего не потеряно', () => {
    const value = report(['alt-iron-wire', 'alt-screw', 'alt-caterium-wire']);
    expect(shape(value, chain('screw', 'wire'))).toEqual([['wire', ['alt-iron-wire', 'alt-caterium-wire']], ['screw', ['alt-screw']]]);
  });
  it('рецепт с двумя выходами стоит в одной группе — первого выхода из цепочки, а находится по обоим', () => {
    const recipe = catalog.recipes.find(r => r.alternate && r.outputs.length === 2)!;
    const [first, second] = recipe.outputs.map(output => output.itemId), value = report([recipe.id]);
    expect(shape(value, chain(first, second))).toEqual([[first, [recipe.id]]]);
    expect(shape(value, chain(second))).toEqual([[second, [recipe.id]]]);
    for (const itemId of [first, second]) expect(alternatesOf(catalog, value, itemId).map(v => v.id)).toEqual([recipe.id]);
    expect(alternatesOf(catalog, value, recipe.inputs[0].itemId)).toEqual([]);
  });
  it('рецепт без выходов в цепочке стоит в группе своего первого выхода', () => {
    expect(shape(report(['alt-screw', 'alt-iron-wire']), chain('wire'))).toEqual([['screw', ['alt-screw']], ['wire', ['alt-iron-wire']]]);
  });
  it('пустой отчёт — ни групп, ни вариантов', () => {
    expect(alternateGroups(catalog, report([]), chain('screw'))).toEqual([]);
    expect(alternatesOf(catalog, report([]), 'screw')).toEqual([]);
  });
});

describe('влияние альтернативы на рассчитанный план', () => {
  const plan = createDefaultPlan(catalog);
  const candidates = { ids: ['alt-screw'], omitted: 0 };
  const ready = (value: AnalysisReport): AlternatesProgress => ({ kind: 'ready', report: value });
  const effect = (state: AlternatesProgress, recipeId = 'alt-screw', stale = false) => alternateEffect({ ...state, plan, stale, candidates }, recipeId);

  it('проверенный вариант отдаётся вместе с признаком прежнего расчёта', () => {
    const value = report([], { variants: [variant('alt-screw', { result: emptyResult('infeasible', msg('analysis.timeBudgetExhausted')) })] });
    expect(effect(ready(value))).toEqual({ kind: 'evaluated', variant: value.variants[0], stale: false });
    expect(effect(ready(value), 'alt-screw', true)).toEqual({ kind: 'evaluated', variant: value.variants[0], stale: true });
  });
  it('не вошедшая в проверку, не успевшая и сломавшаяся — разные состояния', () => {
    expect(effect(ready(report([])), 'alt-iron-wire')).toEqual({ kind: 'not-checked', stale: false });
    expect(effect(ready(report([])), 'alt-iron-wire', true)).toEqual({ kind: 'not-checked', stale: true });
    expect(effect(ready(report(['alt-screw'])))).toEqual({ kind: 'timeout', stale: false });
    expect(effect(ready(report([], { complete: false })), 'alt-screw', true)).toEqual({ kind: 'timeout', stale: true });
    const error = emptyResult('error', msg('analysis.timeBudgetExhausted'));
    expect(effect(ready(report([], { variants: [variant('alt-screw', { result: error })] })))).toEqual({ kind: 'failed' });
    expect(effect(ready(report([], { baseline: error, complete: false })))).toEqual({ kind: 'failed' });
  });
  it('ход, ожидание и сбой оценки названы без чисел', () => {
    expect(effect({ kind: 'running' })).toEqual({ kind: 'running' });
    expect(effect({ kind: 'idle' })).toEqual({ kind: 'waiting' });
    expect(effect({ kind: 'failed', message: 'Анализ отменён.' })).toEqual({ kind: 'failed' });
    expect(effect({ kind: 'running' }, 'alt-iron-wire')).toEqual({ kind: 'not-checked', stale: false });
  });
  it('рецепт рассчитанного плана и отсутствие расчёта эффекта не имеют', () => {
    const states: AlternatesProgress[] = [{ kind: 'idle' }, { kind: 'running' }, { kind: 'failed', message: 'Анализ отменён.' }, ready(report(['alt-screw']))];
    for (const state of states) for (const stale of [false, true]) expect(effect(state, plan.settings.enabledRecipeIds[0], stale), state.kind).toBeNull();
    const none = { ids: [], omitted: 0 };
    expect(alternateEffect({ kind: 'idle', plan: null, stale: false, candidates: none }, 'alt-screw')).toBeNull();
    expect(alternateEffect({ kind: 'idle', plan, stale: false, candidates: none }, 'alt-screw')).toBeNull();
  });
  it('несоставленный список кандидатов — сбой, а не отсутствие эффекта', () => {
    expect(alternateEffect({ kind: 'failed', message: '', plan, stale: false, candidates: { ids: [], omitted: 0 } }, 'alt-screw')).toEqual({ kind: 'failed' });
  });
});

describe('настоящий отчёт решателя', () => {
  let highs: Awaited<ReturnType<typeof createHighs>>;
  beforeAll(async () => { highs = await createHighs(); });
  it('каждая проверенная альтернатива стоит ровно в одной группе предмета цепочки', () => {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target'; plan.targets[0].rate = 10;
    const result = solve(catalog, plan, highs);
    const { ids } = alternateCandidates(catalog, plan, result);
    const checked = ['alt-screw', ...ids.filter(id => id !== 'alt-screw').slice(0, 3)];
    const value = analyze(catalog, plan, highs, { kind: 'alternates', candidates: { ids: checked, omitted: ids.length - checked.length } }, performance.now() + 60000);
    expect(value.variants).toHaveLength(checked.length);
    const groups = alternateGroups(catalog, value, result);
    expect(groups.flatMap(group => group.variants).map(v => v.id).sort()).toEqual(value.variants.map(v => v.id).sort());
    expect(groups[0].variants[0]).toBe(value.variants[0]);
    expect(groups.find(group => group.variants.some(v => v.id === 'alt-screw'))!.itemId).toBe('screw');
    const items = new Set(result.steps.flatMap(step => [...step.inputs, ...step.outputs]).map(flow => flow.itemId));
    for (const group of groups) expect(items.has(group.itemId), group.itemId).toBe(true);
  });
});
