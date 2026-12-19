import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHighs as loadHighs } from '../packages/solver/highs';
import { solveVariants } from '../packages/solver/variants';
import { attachSupplyDiagnosis } from '../packages/solver/diagnoseSupply';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan, ProductionVariants } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { PlanResults } from '../apps/web/src/PlanResults';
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

function render(plan: Plan) {
  const report: ProductionVariants = solveVariants(catalog, plan, highs, performance.now() + 20000);
  attachSupplyDiagnosis(catalog, plan, highs, report);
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
});
