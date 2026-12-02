import { beforeAll, describe, expect, it } from 'vitest';
import type { Catalog, Plan } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createHighs } from '../packages/solver/highs';
import { solveVariants } from '../packages/solver/variants';
import catalogJson from '../packages/game-data/catalog.json';
import { parseCatalogPlan } from '../apps/web/src/planStorage';
import { canonicalJson } from '../apps/web/src/reportCache';
import { solverPlan } from '../apps/web/src/solverPlan';

const catalog = catalogJson as Catalog;
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value));
let highs: Awaited<ReturnType<typeof createHighs>>;
beforeAll(async () => { highs = await createHighs(); });

/** A plan as the editor leaves it: optional settings appended in the order they were touched. */
function editedPlan(): Plan {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'iron-plate', rate: 10, weight: 1, scale: 1 }];
  plan.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate'];
  plan.sources = [{ id: 'iron-ore', itemId: 'iron-ore', kind: 'flow', limit: 60, count: 1, purity: 1, minerId: 'miner-mk1', clock: 100 }];
  plan.settings = { ...plan.settings, variantOptions: { simplerExtraPercent: 20, outputLoss: 7, extraMachines: 1 }, inputLimits: { 'iron-ore': 50, coal: 1 } };
  return plan;
}

describe('план для решателя', () => {
  it('продолжение после перезагрузки и после принятия любого варианта сохраняет прежний отчёт', () => {
    const sent = editedPlan();
    const reloaded = parseCatalogPlan(stored(sent), catalog);
    expect(JSON.stringify(reloaded)).not.toBe(JSON.stringify(sent));
    const first = stored(solveVariants(catalog, solverPlan(sent, catalog), highs));
    expect(first.pass).toBe(1);
    const inputs: [string, Plan][] = [['отправленный план', sent], ['после перезагрузки', reloaded],
      ...first.variants.flatMap((v): [string, Plan][] => [[`принят ${v.id}`, v.plan], [`принят ${v.id} и перезагрузка`, parseCatalogPlan(v.plan, catalog)]])];
    for (const [name, input] of inputs) {
      const next = solveVariants(catalog, solverPlan(input, catalog), highs, performance.now() + 25000, undefined, first);
      expect([name, next.pass]).toEqual([name, 2]);
      expect(next.variants.map(v => v.result)).toEqual(first.variants.map(v => v.result));
    }
  });

  it('содержание плана и порядок записей ресурсов не меняются', () => {
    const plan = editedPlan();
    plan.settings.inputLimits = { 'iron-ore': 50, coal: 1, 'copper-ore': 2 };
    plan.settings.recipesFirst = { extraPercent: 15 };
    const sent = solverPlan(plan, catalog);
    expect(canonicalJson(sent)).toBe(canonicalJson(plan));
    expect(Object.keys(sent.settings.inputLimits!)).toEqual(['iron-ore', 'coal', 'copper-ore']);
    expect(Object.keys(sent.settings.resourceWeights)).toEqual(Object.keys(plan.settings.resourceWeights));
    expect(JSON.stringify(solverPlan(sent, catalog))).toBe(JSON.stringify(sent));
  });

  it('план, который не читается, уходит как есть: об ошибке сообщит решатель', () => {
    const plan = editedPlan();
    plan.targets = [];
    expect(solverPlan(plan, catalog)).toBe(plan);
  });
});
