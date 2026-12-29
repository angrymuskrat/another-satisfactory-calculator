import { CLOCK_POWER_EXPONENT } from '../domain/gameMechanics';
import type { Catalog, Plan, Result } from '../domain/types';
import { parsePlan } from '../domain/validation';
import { effectivePlan } from '../domain/availability';
import { buildModel } from './build';
import { dot, type Expression } from './model';
import { validateResult } from './validate';
import { applyBatch } from '../domain/batch';
import { balancedClock } from '../domain/production';
import { hasSolution } from '../domain/types';
import { simplerMachineAllowance } from '../domain/complexity';
import { configureBeltRouting, solveWithBeltRouting, type RoutingAttempt } from './beltRouting';
import { DomainError, messageOf, msg, plainText, type Message } from '../domain/messages';
import type { HighsSolver, HighsStart } from './highs';
const tolerance = (value: number) => 1e-8 + Math.abs(value) * 1e-9;
const clean = (value: number) => Math.max(0, value);
const physicalCount = (equivalent: number) => Math.max(1, Math.ceil(equivalent - 1e-7));
export function emptyResult(status: Result['status'], message: Message): Result {
  return { status, message, products: [], steps: [], resources: [], surplus: [], power: 0, productionPower: 0, extractionPower: 0, sinkPower: 0, installedPower: 0, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
}
/** `machineStart`: a found whole-machine plan of an order whose machine minimum is not proven; the machine budget is counted from it. */
export interface SolveOptions { machineStart?: Record<string, number>; primary?: string; inputCaps?: Record<string, number>; powerCap?: number; routingAttempt?: RoutingAttempt; retainConfirmed?: boolean }
export function solve(catalog: Catalog, input: Plan, highs: HighsSolver, deadline = performance.now() + 20000, options: SolveOptions & { firstTierOnly?: boolean } = {}): Result {
  const { routingAttempt } = options;
  let requested = input;
  let approximatePower = false;
  let recover: ((reason: 'timeout' | 'numeric') => Result | null) | undefined;
  let timedValues: Record<string, number> | undefined;
  try {
    if (input.settings.beltRouting?.enabled && !routingAttempt) return solveWithBeltRouting(catalog, input, deadline, (candidate, limit, attempt) => solve(catalog, candidate, highs, limit, { ...options, retainConfirmed: false, routingAttempt: attempt }));
    const plan = effectivePlan(catalog, applyBatch(parsePlan(input)));
    requested = plan;
    if (plan.mode === 'maximize' && plan.targets.some(t => t.rate <= 0)) return emptyResult('error', msg('solve.ratioNotPositive'));
    if (plan.targets.some(t => (plan.mode === 'target' && t.rate > 0 && t.rate < 1e-6)
      || ((t.minRate ?? 0) > 0 && t.minRate! < 1e-6) || (t.maxRate != null && t.maxRate > 0 && t.maxRate < 1e-6))) {
      return emptyResult('error', msg('solve.rateTooSmall'));
    }
    const built = buildModel(catalog, plan);
    if (plan.settings.pareto && plan.mode !== 'target') return emptyResult('error', msg('solve.paretoNeedsTarget'));
    const routing = routingAttempt ? configureBeltRouting(built, catalog, plan, routingAttempt, deadline) : null;
    approximatePower = built.recipeVariables.some(r => r.autoClock);
    const { model } = built;
    for (const [id, cap] of Object.entries(options.inputCaps ?? {})) model.constrain(built.inputResources.get(id) ?? new Map(), '<=', cap);
    if (options.powerCap !== undefined) model.constrain(built.power, '<=', options.powerCap);
    let values: Record<string, number> = {};
    let confirmed = false;
    // An auxiliary routing composition has its own restricted search space.
    const retain = options.retainConfirmed && !routingAttempt;
    let completedTiers = 0;
    let currentObjective: Expression = new Map();
    let currentSign = 1;
    let lastConfirmed: Record<string, number> | undefined;
    const integerFlows = new Map<string, string[]>();
    for (const r of built.recipeVariables) if (r.countVariable) integerFlows.set(r.countVariable, [r.variable]);
    for (const s of built.sourceVariables) if (s.countVariable) integerFlows.set(s.countVariable, [s.variable]);
    if (built.sinkCount) integerFlows.set(built.sinkCount, built.disposal.map(d => d.variable));
    function runHighs(...args: Parameters<HighsSolver['solve']>) {
      try { return highs.solve(...args); }
      catch (error) { throw new SolveFailure('error', messageOf(error, msg('solve.unknownError'))); }
    }
    // The first tier runs cold on purpose: on a large order a start plan slowed down
    // the proof of the machine minimum.
    function warmStart(): HighsStart | undefined {
      if (!confirmed || ![...model.variables.values()].some(v => v.integer)) return undefined;
      return Object.fromEntries([...model.variables.keys()].map(id => [id, values[id]
        ?? (integerFlows.get(id)?.some(flow => values[flow] > 0) ? 1 : 0)]));
    }
    function optimizeRaw(objective: Expression, maximize = false, strict = false): number {
      currentObjective = objective;
      currentSign = maximize ? -1 : 1;
      const remaining = (deadline - performance.now()) / 1000;
      if (remaining <= 0) throw new SolveFailure('timeout');
      const start = warmStart();
      // A whole-number objective turns LP round-off into a whole unit: at 1e-10 HiGHS proved a machine
      // minimum above an existing plan. Other objectives only shift by that round-off and keep 1e-10:
      // 1e-9 there changes the belt-routing search, and 1e-8 loses the sink of a 1e-6/min output.
      const integrality = isCount(objective) && !strict ? 1e-9 : 1e-10;
      const solution = runHighs(model.serialize(objective, maximize), {
        time_limit: remaining, output_flag: false, log_to_console: false,
        primal_feasibility_tolerance: 1e-8, dual_feasibility_tolerance: 1e-8,
        mip_rel_gap: 1e-9, mip_abs_gap: 1e-8,
        mip_feasibility_tolerance: integrality,
      }, start);
      if ((retain || options.firstTierOnly) && statusOf(solution.Status) === 'timeout' && Object.keys(solution.Columns ?? {}).length) {
        const primal = Object.fromEntries(Object.entries(solution.Columns).map(([id, c]) => [id, c.Primal]));
        if (model.accepts(primal)) timedValues = primal;
      }
      if (solution.Status !== 'Optimal') {
        if (solution.Status.toLowerCase().includes('infeasible')) {
          const checked = runHighs(model.serialize(objective, maximize), { presolve: 'off', time_limit: Math.max(0.01, (deadline - performance.now()) / 1000), output_flag: false, primal_feasibility_tolerance: 1e-8, dual_feasibility_tolerance: 1e-8, mip_feasibility_tolerance: integrality, mip_rel_gap: 1e-9, mip_abs_gap: 1e-8 }, start);
          if (checked.Status !== 'Optimal') throw new SolveFailure(statusOf(checked.Status));
          values = Object.fromEntries(Object.entries(checked.Columns).map(([name, c]) => [name, c.Primal]));
        } else throw new SolveFailure(statusOf(solution.Status));
      } else values = Object.fromEntries(Object.entries(solution.Columns).map(([name, c]) => [name, c.Primal]));
      return dot(objective, values);
    }
    const costLocks: { index: number; expression: Expression; optimum: number }[] = [];
    function fixCount(variable: string, flows: string[]) {
      const count = Math.round(values[variable] ?? 0);
      model.constrain(new Map([[variable, 1]]), '=', count);
      if (count === 0) {
        model.variables.get(variable)!.upper = 0;
        for (const flow of flows) model.variables.get(flow)!.upper = 0;
      }
    }
    const isCount = (objective: Expression) => [...objective].every(([id, coefficient]) => Number.isInteger(coefficient) && model.variables.get(id)!.integer);
    function optimizeWhole(objective: Expression, maximize: boolean, strict: boolean): number {
      let optimum: number;
      try { optimum = optimizeRaw(objective, maximize, strict); }
      catch (error) {
        if (confirmed && error instanceof SolveFailure && error.status === 'infeasible') throw new SolveFailure('error', msg('solve.refinementNumericFailure'));
        throw error;
      }
      if (integerFlows.size) {
        const constraints = model.constraints.length;
        const bounds = new Map([...model.variables].map(([id, v]) => [id, v.upper]));
        const restore = () => {
          model.constraints.length = constraints;
          for (const [id, upper] of bounds) model.variables.get(id)!.upper = upper;
        };
        const pinned = () => {
          for (const [variable, flows] of integerFlows) fixCount(variable, flows);
          return optimizeRaw(objective, maximize, strict);
        };
        try {
          let physicalOptimum: number;
          try { physicalOptimum = pinned(); }
          catch (error) {
            if (!(error instanceof SolveFailure && error.status === 'infeasible') || !costLocks.length) throw error;
            // A count rounded to zero also zeroes a round-off flow that a goal locked within one tolerance of its optimum still needs.
            restore();
            for (const lock of costLocks) model.constraints[lock.index].rhs = Math.max(model.constraints[lock.index].rhs, lock.optimum + 10 * tolerance(lock.optimum));
            physicalOptimum = pinned();
          }
          if ((maximize ? optimum - physicalOptimum : physicalOptimum - optimum) > 10 * tolerance(optimum)) {
            throw new SolveFailure('error', msg('solve.integerMachinesUnconfirmed'));
          }
          optimum = physicalOptimum;
        } catch (error) {
          if (error instanceof SolveFailure && error.status === 'infeasible') throw new SolveFailure('error', msg('solve.integerToleranceFailure'));
          throw error;
        } finally { restore(); }
      }
      return optimum;
    }
    function optimize(objective: Expression, maximize = false): number {
      let optimum: number;
      const previous = values;
      try { optimum = optimizeWhole(objective, maximize, false); }
      catch (error) {
        // At 1e-9 a machine count below that passes for zero (the sink of what a 1e-6/min output leaves over),
        // and pinning it to zero forbids the flow it carried. The strict tolerance keeps such a machine.
        if (!(error instanceof SolveFailure) || error.detail?.code !== 'solve.integerToleranceFailure' || !isCount(objective)) throw error;
        // The failed attempt's plan relies on that zero and would be an infeasible start.
        values = previous;
        optimum = optimizeWhole(objective, maximize, true);
      }
      confirmed = true;
      completedTiers++;
      if (retain) lastConfirmed = values;
      if (options.firstTierOnly) throw new FirstTierConfirmed();
      return optimum;
    }
    const locksStart = model.constraints.length;
    const outputGoals: { expression: Expression; optimum: number }[] = [];
    let objectiveValue = 0;
    let machineBudget: Result['machineBudget'];
    const recipesFirst = !plan.settings.pareto && plan.settings.objective === 'smooth-power' ? plan.settings.recipesFirst : undefined;
    let machineMinimum: number | undefined;
    let outputConfirmed = plan.mode === 'target';
    recover = reason => {
      if (!retain || !outputConfirmed) return null;
      // Pareto lists failed directions in `failures`; a recovered plan there is labelled as out of time.
      if (reason === 'numeric' && plan.settings.pareto) return null;
      // New binary columns may only exist in the next tier (e.g. recipe selection).
      const cost = (candidate: Record<string, number>) => [...currentObjective.keys()].every(id => Object.hasOwn(candidate, id))
        ? currentSign * dot(currentObjective, candidate) : undefined;
      const candidates = (reason === 'timeout' ? [timedValues, lastConfirmed] : [lastConfirmed]).filter((v): v is Record<string, number> => !!v);
      for (const candidate of candidates.sort((a, b) => (cost(a) ?? Infinity) - (cost(b) ?? Infinity))) {
        const result = materialize(candidate);
        if (!hasSolution(result)) continue;
        result.status = 'approximate';
        // A numeric stop on a found-plan budget is not final: a later pass may prove the minimum and replace the plan.
        result.message = machineBudget?.unproven ? unprovenMinimum(machineBudget)
          : reason === 'numeric' ? msg('solve.numericFailureWithPlan')
          : msg('solve.timedOutWithPlan', machineMinimum !== undefined ? { machineMinimum } : undefined);
        result.modelNotes?.unshift(result.message);
        result.searchProgress = { completedTiers, currentCost: cost(candidate), machineMinimum, ...(reason === 'numeric' ? { stopped: reason } : {}) };
        return result;
      }
      return null;
    };
    if (plan.mode === 'maximize') {
      const goals = plan.policy === 'proportional'
        ? [new Map([[built.ratio!, 1]])]
        : plan.policy === 'priority' ? built.targets.map(t => new Map([[t.variable, 1]]))
          : [normalize(new Map(built.targets.map(t => [t.variable, t.target.weight / t.target.scale])))];
      for (const expression of goals) {
        const optimum = optimize(expression, true);
        if (!outputGoals.length) objectiveValue = optimum;
        outputGoals.push({ expression, optimum });
        model.constrain(expression, '>=', Math.max(0, optimum - tolerance(optimum)));
      }
      // Relax only after computing the original lexicographic output optimum.
      model.constraints.length = locksStart;
      for (const { expression, optimum } of outputGoals) {
        model.constrain(expression, '>=', Math.max(0, optimum * (1 - plan.settings.outputSlack / 100) - tolerance(optimum)));
      }
    }
    outputConfirmed = true;
    if (!plan.settings.pareto && plan.settings.objective === 'smooth-power' && (plan.settings.smoothPowerExtraMachines !== undefined || recipesFirst)) {
      // Only an order has the machine minimum as its first tier; elsewhere a found plan may fall short of the output optimum.
      // A plan found at the looser tolerance may carry a flow on a machine count that rounds to zero; it is not a whole-machine plan.
      const wholeMachines = (candidate: Record<string, number>) => [...integerFlows].every(([count, flows]) => Math.round(candidate[count]) > 0 || flows.every(flow => !(candidate[flow] > 1e-8)));
      const found = !routingAttempt && plan.mode === 'target' && options.machineStart && model.accepts(options.machineStart) && wholeMachines(options.machineStart) ? options.machineStart : undefined;
      if (found) {
        values = found;
        confirmed = true;
        if (retain) lastConfirmed = found;
      }
      const minimum = routingAttempt?.machineBudget?.minimum ?? Math.round(found ? dot(built.machineCount, found) : optimize(built.machineCount));
      const limit = routingAttempt?.machineBudget?.limit ?? minimum + (recipesFirst ? simplerMachineAllowance(minimum, recipesFirst.extraPercent) : plan.settings.smoothPowerExtraMachines!);
      model.constrain(built.machineCount, '<=', limit);
      machineBudget = { minimum, limit, used: 0, ...(found ? { unproven: true as const } : {}) };
      if (!found) machineMinimum = minimum;
    }
    if (recipesFirst && machineBudget) {
      // Each recipe uses at most the whole finite machine budget, which proves the
      // activation bound; no arbitrary big-M restricts the solution space.
      const recipes = new Map<string, { counts: Expression; flows: string[] }>();
      for (const r of built.recipeVariables) {
        if (!r.countVariable) continue;
        const entry = recipes.get(r.recipe.id) ?? { counts: new Map<string, number>() as Expression, flows: [] as string[] };
        entry.counts.set(r.countVariable, 1);
        entry.flows.push(r.variable, r.countVariable);
        recipes.set(r.recipe.id, entry);
      }
      const recipeCount: Expression = new Map();
      for (const { counts, flows } of recipes.values()) {
        const used = model.variable(1, true);
        model.constrain(new Map([...counts, [used, -machineBudget.limit]]), '<=', 0);
        recipeCount.set(used, 1);
        integerFlows.set(used, flows);
      }
      if (recipeCount.size) {
        // Lock only the minimal recipe count: machines, power and resources are then
        // minimized across every recipe set tied at that count, not one arbitrary set.
        const optimum = optimize(recipeCount);
        model.constrain(recipeCount, '<=', Math.round(optimum));
      }
    }
    const perResource = [...built.inputResources.entries()].sort(([a], [b]) => a.localeCompare(b));
    const primary = options.primary && options.primary !== 'power' ? built.inputResources.get(options.primary) ?? new Map() : built.power;
    const paretoGoals = [primary, ...(primary !== built.power ? [built.power] : []), ...perResource.filter(([, expression]) => expression !== primary).map(([, expression]) => expression)];
    const costGoals = plan.settings.pareto ? paretoGoals : recipesFirst ? [built.machineCount, built.power, normalize(built.resources)]
      : machineBudget ? [built.power, normalize(built.resources), built.machineCount]
      : plan.settings.objective === 'smooth-power' && plan.settings.resourcesFirst ? [normalize(built.resources), built.machineCount, built.power]
      : plan.settings.objective === 'buildings' || plan.settings.objective === 'smooth-power' ? [built.machineCount, built.power, normalize(built.resources)]
      : plan.settings.objective === 'power' ? [built.power, normalize(built.resources)] : [normalize(built.resources), built.power];
    for (const expression of costGoals) {
      const optimum = optimize(expression);
      if (!routingAttempt && !costLocks.length && expression === built.machineCount && !machineBudget) machineMinimum = Math.round(optimum);
      costLocks.push({ index: model.constraints.length, expression, optimum });
      model.constrain(expression, '<=', optimum + tolerance(optimum));
    }
    if (!plan.settings.pareto && built.needsCounts && plan.settings.objective !== 'buildings' && plan.settings.objective !== 'smooth-power') {
      const optimum = optimize(built.machineCount);
      model.constrain(built.machineCount, '<=', Math.round(optimum));
    }
    if (!plan.settings.pareto) {
      // Discrete tie-breaking needs room for propagated LP round-off. This changes
      // only objective locks, never source/target/grid/building constraints.
      for (const lock of costLocks) if (lock.expression !== built.machineCount) model.constraints[lock.index].rhs = lock.optimum + 10 * tolerance(lock.optimum);
    }
    if (!plan.settings.pareto && !recipesFirst) {
      // Positive energy coefficients and the already locked energy budget provide
      // a proven upper bound; no arbitrary big-M restricts the solution space.
      const powerLock = costLocks.find(lock => lock.expression === built.power)!;
      const budget = model.constraints[powerLock.index].rhs; const recipeCount: Expression = new Map();
      const selections: { used: string; flow: string }[] = [];
      const recipeSelections = new Map<string, string>();
      for (const r of built.recipeVariables) {
        if (r.minimumPowerPerCycle <= 0) continue;
        const used = recipeSelections.get(r.recipe.id) ?? model.variable(1, true);
        recipeSelections.set(r.recipe.id, used);
        const upper = (budget + tolerance(budget)) / r.minimumPowerPerCycle;
        model.constrain(new Map([[r.variable, 1], [used, -upper]]), '<=', 0);
        recipeCount.set(used, 1);
        selections.push({ used, flow: r.variable });
        integerFlows.set(used, [...(integerFlows.get(used) ?? []), r.variable]);
      }
      optimize(recipeCount);
      for (const { used, flow } of selections) fixCount(used, [flow]);
    }
    optimize(built.activity);
    // A MIP feasibility tolerance may admit tiny positive integer counts. Pin the
    // selected physical configuration and solve again; never erase its flows.
    if (built.sinkCount || built.needsCounts) {
      if (built.sinkCount) fixCount(built.sinkCount, built.disposal.map(d => d.variable));
      for (const r of built.recipeVariables) if (r.countVariable) fixCount(r.countVariable, [r.variable]);
      for (const s of built.sourceVariables) if (s.countVariable) fixCount(s.countVariable, [s.variable]);
      optimize(built.activity);
    }
    // Resolve trace recipes repeatedly: removing one can expose a different
    // degenerate trace in the next solution. Bounds are retained only on success.
    const positiveOutputs = built.targets.map(t => values[t.variable] ?? 0).filter(v => v > 0);
    const traceThreshold = Math.min(1e-6, positiveOutputs.length ? Math.min(...positiveOutputs) * 1e-6 : 1e-6);
    for (let pass = 0; pass < built.recipeVariables.length && performance.now() < deadline - 100; pass++) {
      const traces = built.recipeVariables.filter(r => {
        const cycles = values[r.variable] ?? 0;
        return cycles > 0 && model.variables.get(r.variable)!.upper !== 0
          && Math.max(cycles * r.powerPerCycle, ...[...r.recipe.inputs, ...r.recipe.outputs].map(i => cycles * i.amount)) < traceThreshold;
      });
      if (!traces.length) break;
      const previous = values;
      const previousBounds = traces.map(trace => model.variables.get(trace.variable)!.upper);
      for (const trace of traces) model.variables.get(trace.variable)!.upper = 0;
      try { optimize(built.activity); } catch {
        values = previous;
        traces.forEach((trace, i) => { model.variables.get(trace.variable)!.upper = previousBounds[i]; });
        break;
      }
    }
    const complete = materialize(values);
    if (machineBudget?.unproven && hasSolution(complete)) {
      complete.status = 'approximate';
      complete.message = unprovenMinimum(machineBudget);
      complete.modelNotes?.unshift(complete.message);
      complete.searchProgress = { completedTiers };
    }
    return complete;
    function materialize(values: Record<string, number>): Result {
      const result = emptyResult('optimal', msg('solve.optimalFixedClock'));
      if (approximatePower) {
        result.status = 'approximate';
        result.message = msg('solve.autoClockApproximate');
      }
      result.objectiveValue = objectiveValue;
      if (machineBudget) result.machineBudget = { ...machineBudget, used: Math.round(dot(built.machineCount, values)) };
      result.products = built.targets.map(t => ({ itemId: t.target.itemId, rate: clean(values[t.variable] ?? 0) }));
      // A flow can stay a round-off above a zero bound; where machines come from the count variable, zero machines mean no step.
      const counted = (r: typeof built.recipeVariables[number]) => !(r.autoClock || routing) || (values[r.countVariable!] ?? 0) >= .5;
      result.steps = built.recipeVariables.filter(r => r.configuration.existing || (values[r.variable] ?? 0) > 1e-12 && counted(r) || routing && (values[r.countVariable!] ?? 0) >= .5).map(r => {
        const cycles = values[r.variable];
        const installedMachines = r.autoClock || routing ? Math.round(values[r.countVariable!] ?? 0) : r.configuration.existing || physicalCount(cycles / r.capacity);
        const clock = r.autoClock ? balancedClock(r.configuration, cycles, installedMachines) : r.configuration.clock;
        const clockRatio = clock / r.configuration.clock;
        const capacity = Math.min(r.capacity, r.cyclesAtClock * clockRatio);
        const machines = cycles / capacity;
        const machinePower = r.power * clockRatio ** CLOCK_POWER_EXPONENT;
        const machineMax = r.powerMax * clockRatio ** CLOCK_POWER_EXPONENT;
        return { recipeId: r.recipe.id, ...(r.configuration.id !== r.recipe.id ? { configurationId: r.configuration.id } : {}), cycles, machines, installedMachines,
          ...(r.autoClock ? { clock } : {}),
          power: cycles / (r.cyclesAtClock * clockRatio) * machinePower, powerMax: installedMachines * machineMax,
          inputs: r.recipe.inputs.map(i => ({ itemId: i.itemId, rate: cycles * i.amount })),
          outputs: r.recipe.outputs.map(i => ({ itemId: i.itemId, rate: cycles * i.amount })),
        };
      });
      result.resources = built.sourceVariables.map(s => ({ sourceId: s.source.id, itemId: s.source.itemId, rate: clean(values[s.variable] ?? 0), limit: s.limit,
        installedMachines: s.source.kind === 'well' || routing && s.source.kind === 'node' ? Math.round(values[s.countVariable!] ?? 0) : s.source.kind === 'node' && (values[s.variable] ?? 0) > 1e-12 ? physicalCount(values[s.variable] / s.capacity) : 0,
        power: s.source.kind === 'well' ? Math.round(values[s.countVariable!] ?? 0) * s.installedPower : clean((values[s.variable] ?? 0) * s.powerPerUnit) }));
      result.exports = built.exports.filter(e => (values[e.variable] ?? 0) > 1e-12).map(e => ({ itemId: e.itemId, rate: values[e.variable] }));
      // Counted over the reported machines, not the count variables: where no goal counts machines, a count can exceed the machines the flow needs.
      const amplifiers = new Map(built.recipeVariables.map(r => [r.configuration.id, r.configuration.somersloops]));
      result.somersloops = result.steps.reduce((sum, step) => sum + step.installedMachines * (amplifiers.get(step.configurationId ?? step.recipeId) ?? 0), 0);
      result.surplus = built.disposal.filter(d => (values[d.variable] ?? 0) > 1e-12).map(d => ({ itemId: d.itemId, rate: values[d.variable] }));
      result.productionPower = result.steps.reduce((s, r) => s + r.power, 0);
      result.extractionPower = result.resources.reduce((s, r) => s + r.power, 0);
      result.sinkPower = built.sinkCount ? Math.round(values[built.sinkCount] ?? 0) * built.sinkPower : 0;
      result.power = result.productionPower + result.extractionPower + result.sinkPower;
      result.installedPower = result.steps.reduce((s, r) => s + r.powerMax, 0) + result.sinkPower
        + built.sourceVariables.reduce((sum, s) => sum + (s.source.kind === 'well' || routing && s.source.kind === 'node' ? Math.round(values[s.countVariable!] ?? 0) * s.installedPower : s.source.kind === 'flow' ? (values[s.variable] ?? 0) * s.powerPerUnit : (values[s.variable] ?? 0) > 1e-12 ? physicalCount(values[s.variable] / s.capacity) * s.installedPower : 0), 0);
      if (plan.settings.selfSupply) {
        result.fuelProvenance = {
          sources: built.fuelProvenance.sources.map(s => ({ sourceId: s.sourceId, rate: clean(values[s.variable] ?? 0) })),
          steps: built.fuelProvenance.steps.filter(s => (values[s.variable] ?? 0) > 0).map(s => ({ configurationId: s.configurationId, cycles: clean(values[s.variable] ?? 0) })),
        };
        const importPower = dot(built.importedPower, values);
        result.generation = { power: dot(built.generation, values), importPower, localPower: result.power - importPower, localPeak: result.installedPower - importPower, reserve: plan.settings.powerReserve ?? 0 };
      }
      result.modelNotes = [];
      result.modelNotes.push(msg('solve.noteAveragePower'));
      if (plan.settings.pareto) result.modelNotes.push(msg('solve.noteParetoApproximate'));
      if (!plan.settings.pareto && plan.settings.objective === 'smooth-power') result.modelNotes.push(msg('solve.noteSmoothPower', { order: machineBudget?.unproven ? msg(recipesFirst ? 'solve.smoothUnprovenRecipesFirst' : 'solve.smoothUnprovenBudget', { machines: machineBudget.minimum, limit: machineBudget.limit })
        : recipesFirst && machineBudget ? msg('solve.smoothRecipesFirst', { minimum: machineBudget.minimum, limit: machineBudget.limit })
        : machineBudget ? msg('solve.smoothMachineBudget', { minimum: machineBudget.minimum, limit: machineBudget.limit })
        : plan.settings.resourcesFirst ? msg('solve.smoothResourcesFirst') : msg('solve.smoothMachinesFirst') }));
      if (approximatePower) result.modelNotes.push(msg('solve.noteConservativePower'));
      if (built.sourceVariables.some(s => s.source.kind === 'flow' && s.source.importPower == null && (values[s.variable] ?? 0) > 1e-7)) result.warnings.push(msg('solve.importPowerUnknown'));
      if (result.somersloops) result.warnings.push(msg('solve.somersloopAverage'));
      if (result.exports.length) result.warnings.push(msg('solve.exportsNeedConsumer'));
      if (built.recipeVariables.some(r => (values[r.variable] ?? 0) > 1e-7 && (r.recipe.powerEstimated || catalog.buildings.find(b => b.id === r.recipe.buildingId)?.powerEstimated))) result.warnings.push(msg('solve.estimatedPower'));
      if (!catalog.provenance.verified) result.modelNotes.push(msg('solve.noteCatalogUnverified'));
      if (plan.settings.allowSink && !plan.settings.enabledBuildingIds.includes('awesome-sink')) result.warnings.push(msg('solve.sinkUnavailable'));
      if (plan.policy === 'weighted' && plan.mode === 'maximize') result.warnings.push(msg('solve.weightedSingleProduct'));
      if (plan.batch && plan.targets.every(t => t.rate === 0)) result.message = msg('solve.batchInStock');
      else if (result.products.every(p => p.rate < 1e-7)) result.diagnostics.push(msg('solve.noPositiveOutput'));
      for (const r of result.resources) if (r.limit !== null && r.limit > 0 && r.limit - r.rate < 1e-5) result.diagnostics.push(msg('solve.sourceExhausted', { item: { ref: 'item', id: r.itemId }, source: plan.sources.find(s => s.id === r.sourceId)?.name || r.sourceId }));
      if (plan.settings.powerLimit !== null && Math.abs(result.power - plan.settings.powerLimit) < 1e-5) result.diagnostics.push(msg('solve.powerLimitReached'));
      routing?.complete(result, values);
      const validation = validateResult(catalog, plan, result);
      result.maxBalanceError = validation.maxBalanceError;
      if (validation.errors.length) return { ...emptyResult('error', msg('solve.validationFailed')), diagnostics: validation.errors };
      return result;
    }
  } catch (error) {
    if (error instanceof FirstTierConfirmed) throw error;
    if (options.firstTierOnly && error instanceof SolveFailure && error.status === 'timeout' && timedValues) throw new FirstTierFound(timedValues);
    if (error instanceof SolveFailure) {
      // A confirmed solution stays feasible for every later tier and costs are never negative,
      // so any later refusal except a timeout is numerical, whatever status HiGHS reports.
      const incumbent = recover?.(error.status === 'timeout' ? 'timeout' : 'numeric');
      if (incumbent) return incumbent;
      if (approximatePower && error.status === 'infeasible') return emptyResult('error', msg('solve.autoClockInfeasible'));
      const result = emptyResult(error.status, {
        infeasible: msg('solve.infeasible'),
        unbounded: msg('solve.unbounded'),
        timeout: msg('solve.timeout'),
        error: msg('solve.error'), optimal: plainText(''), approximate: plainText(''),
      }[error.status]);
      if (error.detail) result.message = error.detail;
      if (error.status === 'infeasible') {
        if (input.targets.some(t => (t.minRate ?? 0) > 0)) result.message = msg('solve.minimumsInfeasible');
        result.diagnostics.push(msg('solve.checkConstraints'));
        if (!routingAttempt && !options.firstTierOnly && requested.mode === 'target' && requested.targets.some(t => t.rate > 0) && performance.now() < deadline) {
          const targets = requested.targets.filter(t => t.rate > 0);
          const alternative = solve(catalog, { ...requested, batch: undefined, targets, mode: 'maximize', policy: 'proportional', settings: { ...requested.settings, outputSlack: 0 } }, highs, deadline);
          if (hasSolution(alternative)) {
            const fraction = Math.min(...targets.map(t => (alternative.products.find(p => p.itemId === t.itemId)?.rate ?? 0) / t.rate));
            result.feasibleAlternative = { products: alternative.products, fraction, power: alternative.power, bottlenecks: alternative.diagnostics };
          } else result.diagnostics.push(msg('solve.alternativeIncomplete'));
        }
      }
      return result;
    }
    return emptyResult('error', messageOf(error, msg('solve.unknownError')));
  }
}
/** `incumbent`: целочисленный план, найденный до срока, оптимальность которого не доказана. */
export type FirstTier = { proven: true } | { proven: false; incumbent?: Record<string, number> };
/** Решает только первую ступень; без `incumbent` плана нет: срок вышел раньше или решатель отказал. */
export function confirmFirstTier(catalog: Catalog, input: Plan, highs: HighsSolver, deadline: number): FirstTier {
  try { solve(catalog, input, highs, deadline, { firstTierOnly: true }); }
  catch (error) {
    if (error instanceof FirstTierConfirmed) return { proven: true };
    if (error instanceof FirstTierFound) return { proven: false, incumbent: error.incumbent };
    throw error;
  }
  return { proven: false };
}
const unprovenMinimum = (budget: { minimum: number; limit: number }) => msg('solve.unprovenMachineMinimum', { machines: budget.minimum, limit: budget.limit });
class FirstTierConfirmed extends Error {}
class FirstTierFound extends Error { constructor(public incumbent: Record<string, number>) { super('first tier interrupted'); } }
class SolveFailure extends Error { constructor(public status: Result['status'], public detail?: Message) { super(detail?.code ?? status); } }
function statusOf(status: string): Result['status'] {
  if (status.toLowerCase().includes('unbounded')) return 'unbounded';
  if (status.toLowerCase().includes('infeasible')) return 'infeasible';
  if (status.toLowerCase().includes('time') || status.toLowerCase().includes('limit')) return 'timeout';
  return 'error';
}
function normalize(expression: Expression): Expression {
  const nonzero = [...expression.values()].filter(v => v !== 0).map(Math.abs);
  if (!nonzero.length) return expression;
  const scale = Math.max(...nonzero);
  if (Math.min(...nonzero) / scale < 1e-8) throw new DomainError('solve.weightRange');
  return new Map([...expression].map(([variable, coefficient]) => [variable, coefficient / scale]));
}
