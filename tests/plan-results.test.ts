import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHighs as loadHighs } from '../packages/solver/highs';
import { solveVariants } from '../packages/solver/variants';
import { attachSupplyDiagnosis } from '../packages/solver/diagnoseSupply';
import { attachResidueDiagnosis } from '../packages/solver/diagnoseResidues';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan, ProductionVariants } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { PlanResults } from '../apps/web/src/PlanResults';
import { readCachedReport, writeCachedReport } from '../apps/web/src/reportCache';
import type { useSolver } from '../apps/web/src/useSolver';

let highs: Awaited<ReturnType<typeof loadHighs>>;
beforeAll(async () => { highs = await loadHighs(); });
const catalog = gameCatalog as unknown as Catalog;

function fuelFromOil(allowSink: boolean): Plan {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'fuel', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 300, count: 1, purity: 1, minerId: 'oil-pump', clock: 100 }];
  plan.settings.allowSink = allowSink;
  return plan;
}

function calculate(plan: Plan): ProductionVariants {
  const report = solveVariants(catalog, plan, highs, performance.now() + 20000);
  attachSupplyDiagnosis(catalog, plan, highs, report);
  attachResidueDiagnosis(catalog, plan, highs, report);
  return report;
}

function render(plan: Plan, report = calculate(plan)) {
  const selected = report.variants[0];
  const solver = {
    report, pending: [], selected, baseline: null, choosing: false, stale: false, running: false, answered: true, accepted: false,
    error: null, startedAt: 0, result: selected.result,
    calculate: () => undefined, choose: () => null, preview: () => undefined, showChoices: () => undefined,
  } as unknown as ReturnType<typeof useSolver>;
  return { html: renderToStaticMarkup(createElement(PlanResults, { catalog, plan, setPlan: () => undefined, solver, constructionScope: 'test' })), output: selected.result.products[0].rate };
}

describe('экран результата при остатке без назначения', () => {
  it('при нулевом выпуске сначала показывает, что мешает выпуску, а затем пустой результат', () => {
    const { html, output } = render(fuelFromOil(false));
    expect(output).toBe(0);
    const blocks = html.indexOf('Что мешает выпуску?'), empty = html.indexOf('В этом плане выпуск нулевой');
    expect(empty).toBeGreaterThan(-1);
    expect(blocks).toBeGreaterThan(-1);
    expect(blocks).toBeLessThan(empty);
  }, 60000);

  it('при положительном выпуске назначение остатка остаётся под результатом', () => {
    const { html, output } = render(fuelFromOil(true));
    expect(output).toBeCloseTo(200, 6);
    const residue = html.indexOf('Назначение побочных продуктов'), title = html.indexOf('variant-title');
    expect(title).toBeGreaterThan(-1);
    if (residue > -1) expect(residue).toBeGreaterThan(title);
  }, 60000);

  it('единственный остаток называет строкой с потоком, в том числе после восстановления отчёта из кеша', async () => {
    const plan = fuelFromOil(false), report = calculate(plan);
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const identity = { scope: 'guest', planJson: JSON.stringify(plan), catalogVersion: catalog.version, solverBuild: 'build' };
    await writeCachedReport(storage, { ...identity, report, savedAt: '2026-12-19T10:00:00Z' });
    const cached = await readCachedReport(storage, identity);
    if (cached.kind !== 'hit') throw new Error(cached.kind);
    for (const shown of [report, cached.report]) {
      const { html } = render(plan, shown);
      expect(html).toContain('Остаётся без назначения: Полимерная смола 150 шт/мин');
      expect(html).not.toContain('Побочный продукт<select');
    }
  }, 60000);

  it('несколько остатков оставляет списком без посторонних предметов, а дробный поток округляет до трёх знаков', () => {
    const plan = fuelFromOil(false), report = calculate(plan);
    const options = (blockedResidues: ProductionVariants['blockedResidues']) => [...render(plan, { ...report, blockedResidues }).html
      .matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
    expect(options([{ itemId: 'polymer-resin', rate: 30 }, { itemId: 'heavy-oil-residue', rate: 10 }])).toEqual(['polymer-resin', 'heavy-oil-residue']);
    expect(render(plan, { ...report, blockedResidues: [{ itemId: 'polymer-resin', rate: 100 / 3 }] }).html).toContain('Полимерная смола 33,333 шт/мин');
  }, 60000);

  it('отчёт без списка остатков или с пустым списком показывает прежний выбор', () => {
    const plan = fuelFromOil(false), { blockedResidues, ...old } = calculate(plan);
    expect(blockedResidues).toHaveLength(1);
    for (const report of [old, { ...old, blockedResidues: [] }]) {
      const { html } = render(plan, report);
      expect(html).toContain('Побочный продукт<select');
      expect(html).toContain('<option value="polymer-resin"');
      expect(html).toContain('<option value="crude-oil"');
      expect(html).not.toContain('Остаётся без назначения');
    }
  }, 60000);
});
