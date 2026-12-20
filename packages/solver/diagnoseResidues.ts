import type loadHighs from 'highs';
import type { Catalog, Item, Plan, ProductResult, ProductionVariants } from '../domain/types';
import { parsePlan } from '../domain/validation';
import { effectivePlan } from '../domain/availability';
import { applyBatch } from '../domain/batch';
import { shipmentLimit, sinkAccepts } from '../domain/disposal';
import { machineLoad } from '../domain/gameMechanics';
import { producesOutput } from './diagnoseSupply';
import { materialBalance } from './materialBalance';
import { Model, add, dot, type Expression } from './model';
import { sinkAvailable } from './residues';

const MIN_RESIDUE = 1e-6;

/** A hint, not a proof: machine, power and transport limits are relaxed, so an outlet for these items may still not unblock the order. */
export function diagnoseResidues(catalog: Catalog, input: Plan, highs: Awaited<ReturnType<typeof loadHighs>>, deadline = performance.now() + 800): ProductResult[] {
  try {
    const plan = effectivePlan(catalog, applyBatch(parsePlan(input)));
    // Generator waste is outside this balance, so the list would silently miss it.
    if (plan.settings.selfSupply) return [];
    const model = new Model();
    const { balances, recipes, available } = materialBalance(catalog, plan, model);
    const targetIds = new Set(plan.targets.map(t => t.itemId));
    // A closed target stops the others only when their proportions are fixed.
    const shared = plan.mode === 'maximize' && plan.policy !== 'proportional' ? plan.targets.filter(t => t.maxRate !== 0) : plan.targets;
    const scale = Math.max(...shared.map(t => t.rate));
    if (!(scale > 0)) return [];
    const limit = plan.mode === 'target' ? scale : Math.min(...shared.map(t => (t.maxRate ?? Infinity) / t.rate * scale));
    const share = model.variable(Number.isFinite(limit) ? limit : null);
    const rates = new Map(shared.map(t => [t.itemId, t.rate]));
    for (const [id, balance] of balances) {
      const required = new Map(balance);
      if (rates.has(id)) add(required, share, -rates.get(id)! / scale);
      if (Number.isFinite(available.get(id)!)) model.constrain(required, '>=', -available.get(id)!);
    }
    const run = (goal: Expression, maximize = false) => {
      const solution = highs.solve(model.serialize(goal, maximize), { output_flag: false, time_limit: Math.max(.001, (deadline - performance.now()) / 1000), primal_feasibility_tolerance: 1e-9 });
      return solution.Status === 'Optimal' ? Object.fromEntries(Object.entries(solution.Columns).map(([name, column]) => [name, column.Primal ?? 0])) : null;
    };
    const power: Expression = new Map(recipes.map(({ configuration, recipe, variable }) => {
      const building = catalog.buildings.find(b => b.id === recipe.buildingId)!;
      return [variable, machineLoad(recipe, building, configuration.clock / 100, configuration.boost).powerPerCycle];
    }));
    const minimums = plan.mode === 'maximize' ? shared.filter(t => (t.minRate ?? 0) > 0) : [];
    if (plan.policy === 'proportional') for (const t of minimums) model.constrain(new Map([[share, 1]]), '>=', t.minRate! / t.rate * scale);
    else for (const t of minimums) if (Number.isFinite(available.get(t.itemId)!)) model.constrain(balances.get(t.itemId)!, '>=', t.minRate! - available.get(t.itemId)!);
    const minimumCycles = minimums.length ? run(power) : {};
    const widest = minimumCycles && run(new Map([[share, 1]]), true);
    if (!widest) return [];
    model.constrain(new Map([[share, 1]]), '>=', widest[share] * (1 - 1e-9));
    const cycles = run(power);
    if (!cycles) return [];
    const requiredCycles = plan.mode === 'target' ? cycles : minimumCycles;
    const sink = plan.settings.allowSink && sinkAvailable(catalog, plan);
    const hasOutlet = (item: Item, required: number) => {
      if (sink && sinkAccepts(item)) return true;
      const shipment = plan.exports?.find(e => e.itemId === item.id);
      const limit = shipment ? shipmentLimit(plan, item, shipment) : 0;
      // A short shipment only lowers a maximum, but the required output cannot shrink to fit it.
      return limit > 0 && limit >= required - MIN_RESIDUE;
    };
    return catalog.items.filter(item => !targetIds.has(item.id))
      .map(item => {
        const required = dot(balances.get(item.id)!, requiredCycles);
        return { item, required, rate: Math.max(required, dot(balances.get(item.id)!, cycles)) };
      })
      .filter(({ item, rate, required }) => rate > MIN_RESIDUE && !hasOutlet(item, required))
      .map(({ item, rate }) => ({ itemId: item.id, rate }))
      .sort((a, b) => Math.abs(a.rate - b.rate) > MIN_RESIDUE ? b.rate - a.rate : a.itemId < b.itemId ? -1 : 1);
  } catch {
    // The calculation's own validation error takes precedence over optional suggestions.
    return [];
  }
}

export function attachResidueDiagnosis(catalog: Catalog, plan: Plan, highs: Awaited<ReturnType<typeof loadHighs>>, report: ProductionVariants) {
  if (producesOutput(report) || report.supplyGaps?.length) return;
  const residues = diagnoseResidues(catalog, plan, highs);
  if (residues.length) report.blockedResidues = residues;
}
