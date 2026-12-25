import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AlternatesRanking } from '../apps/web/src/AlternatesRanking';
import { AlternatesContext, findReport, rememberReport, type AlternatesState, type StoredReport } from '../apps/web/src/useAlternates';
import { createDefaultPlan } from '../packages/domain/defaults';
import { msg } from '../packages/domain/messages';
import type { Catalog } from '../packages/domain/types';
import type { AnalysisReport } from '../packages/solver/analysis';
import { emptyResult } from '../packages/solver/solve';
import gameCatalog from '../packages/game-data/catalog.json';

const catalog = gameCatalog as unknown as Catalog;
const baseline = emptyResult('timeout', msg('analysis.timeBudgetExhausted'));
const report = (values: Partial<AnalysisReport> = {}): AnalysisReport => ({ kind: 'alternates', baseline, baselineSummary: null, variants: [], noProductionPath: false, complete: true, omittedCandidates: 0, notes: [], ...values });

describe('последние отчёты об альтернативах', () => {
  const candidates = { ids: ['a', 'b'], omitted: 0 };
  const stored = (planJson: string, checked = candidates): StoredReport => ({ planJson, candidates: checked, report: report() });
  it('пятый план вытесняет самый старый, свежий стоит первым', () => {
    let reports: StoredReport[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e']) reports = rememberReport(reports, stored(id));
    expect(reports.map(r => r.planJson)).toEqual(['e', 'd', 'c', 'b']);
  });
  it('новый отчёт того же плана заменяет прежний и не вытесняет чужие', () => {
    const before = ['a', 'b', 'c', 'd'].map(id => stored(id)), next = stored('c');
    const after = rememberReport(before, next);
    expect(after.map(r => r.planJson)).toEqual(['c', 'a', 'b', 'd']);
    expect(after[0]).toBe(next);
    expect(before.map(r => r.planJson)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('решения одного плана с разными кандидатами не делят отчёт', () => {
    const full = stored('a'), shorter = stored('a', { ids: ['a'], omitted: 0 }), cut = stored('a', { ids: ['a', 'b'], omitted: 3 });
    const reports = [full, shorter, cut].reduce<StoredReport[]>(rememberReport, []);
    expect(reports).toHaveLength(3);
    for (const entry of [full, shorter, cut]) expect(findReport(reports, 'a', { ...entry.candidates })).toBe(entry.report);
    expect(findReport([full], 'a', shorter.candidates)).toBeNull();
    expect(findReport([full], 'b', full.candidates)).toBeNull();
  });
});

describe('раздел «Что дадут альтернативы»', () => {
  const plan = createDefaultPlan(catalog);
  const alternate = catalog.recipes.find(r => r.alternate && r.outputs.some(f => f.itemId === plan.targets[0].itemId))!;
  const live = (html: string) => html.match(/<p class="sr-only" aria-live="polite">([^<]*)<\/p>/)?.[1];
  const show = (state: AlternatesState, stale = false, ids = [alternate.id]) => renderToStaticMarkup(createElement(AlternatesContext.Provider, { value: { ...state, candidates: { ids, omitted: 0 }, cancel: () => undefined, retry: () => undefined } },
    createElement(AlternatesRanking, { catalog, plan, result: baseline, stale, onEnable: () => undefined })));
  const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0];
  const variant = { id: alternate.id, label: msg('analysis.alternate', { recipe: { ref: 'recipe', id: alternate.id } }), candidateIds: [alternate.id], result: baseline, summary: null, comparison: null, benefit: 'unknown' as const };

  it('до оценки сообщает, что она начнётся сама, и не предлагает её запустить', () => {
    const html = show({ kind: 'idle' });
    expect(html).toContain('Проверка альтернатив начнётся сама');
    expect(html).not.toContain('<button');
  });
  it('счётчик раздела — кандидаты самой оценки', () => {
    expect(show({ kind: 'running' }, false, ['a', 'b', 'c'])).toContain('<span class="count-badge">3</span>');
    expect(show({ kind: 'idle' }, false, [])).toContain('Нет альтернатив для проверки');
  });
  it('ход можно отменить, сбой и отмену — повторить', () => {
    expect(button(show({ kind: 'running' }), 'Отменить')).toBeDefined();
    const failed = show({ kind: 'failed', message: 'Анализ отменён.' });
    expect(failed).toContain('Анализ отменён.');
    expect(button(failed, 'Повторить')).not.toContain('disabled');
    expect(button(show({ kind: 'failed', message: 'Анализ отменён.' }, true), 'Повторить')).toContain('disabled');
  });
  it('слишком большой план: причина и повтор вместо пустой таблицы', () => {
    const html = show({ kind: 'ready', plan, stale: false, report: report({ complete: false, omittedCandidates: 5, notes: [msg('analysis.noteAlternatesTooLarge')] }) });
    expect(html).toContain('План слишком велик для оценки альтернатив');
    expect(html).toContain('не означает, что пользы нет');
    expect(html).not.toContain('<table');
    expect(live(html)).toContain('План слишком велик');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('Нет улучшения');
    expect(button(html, 'Повторить')).toBeDefined();
  });
  it('незавершённая проба названа тайм-аутом; у отчёта прежнего плана разрешение недоступно', () => {
    const partial = report({ complete: false, variants: [variant] });
    const fresh = show({ kind: 'ready', plan, stale: false, report: partial });
    expect(fresh).toContain('Время истекло');
    expect(live(fresh)).toContain('готов частично');
    expect(live(show({ kind: 'ready', plan, stale: false, report: report({ variants: [variant] }) }))).toBe('Рейтинг альтернатив готов.');
    expect(fresh).toContain('Разницы считаны от повторного решения этого плана');
    expect(fresh).toContain('не означают отсутствие пользы');
    expect(fresh).not.toContain('Нет улучшения');
    expect(button(fresh, 'Разрешить в плане')).not.toContain('disabled');
    expect(button(show({ kind: 'ready', plan, stale: true, report: partial }, true), 'Разрешить в плане')).toContain('disabled');
  });
});
