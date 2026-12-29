import { BOOST_POWER_EXPONENT, CLOCK_POWER_EXPONENT, MIN_CLOCK_PERCENT } from '../domain/gameMechanics';
import type { Catalog, Plan, Result } from '../domain/types';
import { effectivePlan } from '../domain/availability';
import { canOptimizeClock, productionConfigurations, wellConfiguration } from '../domain/production';
import { applyBatch } from '../domain/batch';
import { simplerMachineAllowance } from '../domain/complexity';
import { validateFuelProvenance } from './fuelProvenance';
import { buildConstruction } from '../domain/construction';
import { physicalBeltEndpoints } from '../domain/beltRoutingResult';
import { validateBeltNetwork } from '../domain/beltNetwork';
import { errorString, messageOf, msg, type Message } from '../domain/messages';
/** Recomputes conservation from catalog coefficients, independent of LP serialization. */
export function validateResult(catalog: Catalog, plan: Plan, result: Result) {
  const errors: Message[] = [];
  try { plan = effectivePlan(catalog, applyBatch(plan)); } catch (error) { return { maxBalanceError: Infinity, errors: [messageOf(error, msg('validate.worldUnavailable'))] }; }
  const counts = new Map<string, number>();
  const count = (id: string, amount: number) => counts.set(id, (counts.get(id) ?? 0) + amount);
  const close = (actual: number, expected: number) => Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-6 + Math.abs(expected) * 1e-8;
  const beltRate = catalog.belts.find(b => b.id === plan.settings.beltId)?.rate ?? 0;
  const pipeRate = catalog.pipes.find(p => p.id === plan.settings.pipeId)?.rate ?? 0;
  let configurations: ReturnType<typeof productionConfigurations>;
  try { configurations = productionConfigurations(catalog, plan); } catch (error) { return { maxBalanceError: Infinity, errors: [errorString(error)] }; }
  let somersloops = 0;
  let wellSatellites = 0;
  let productionPower = 0; let extractionPower = 0; let installedPower = 0;
  const seenRecipes = new Set<string>(); const seenSources = new Set<string>();
  const balances = new Map(catalog.items.map(i => [i.id, 0]));
  const magnitude = new Map(catalog.items.map(i => [i.id, 0]));
  const bump = (id: string, rate: number) => {
    balances.set(id, (balances.get(id) ?? 0) + rate);
    magnitude.set(id, (magnitude.get(id) ?? 0) + Math.abs(rate));
  };
  for (const step of result.steps) {
    const configuration = configurations.find(c => c.id === (step.configurationId ?? step.recipeId) && c.recipe.id === step.recipeId);
    if (!configuration) { errors.push(msg('validate.invalidConfiguration')); continue; }
    const autoClock = canOptimizeClock(plan, configuration);
    const expectedClock = autoClock ? Math.min(configuration.clock, Math.max(MIN_CLOCK_PERCENT, step.cycles * configuration.recipe.seconds / (60 * step.installedMachines) * 100)) : configuration.clock;
    if ((autoClock || step.clock !== undefined) && !close(step.clock!, expectedClock)) errors.push(msg('validate.stageClock'));
    const clock = expectedClock / 100, boost = configuration.boost;
    const recipe = catalog.recipes.find(r => r.id === step.recipeId);
    if (recipe?.generation && (!close(step.cycles, step.installedMachines) || configuration.clock !== 100 || configuration.somersloops !== 0 || recipe.generation.family !== plan.settings.selfSupply)) errors.push(msg('validate.generatorMode'));
    if (!recipe || !plan.settings.enabledRecipeIds.includes(step.recipeId) || !plan.settings.enabledBuildingIds.includes(recipe.buildingId)) { errors.push(msg('validate.unavailableRecipe')); continue; }
    if (seenRecipes.has(configuration.id)) errors.push(msg('validate.duplicateConfiguration'));
    seenRecipes.add(configuration.id);
    if (!Number.isFinite(step.cycles) || step.cycles < -1e-7) errors.push(msg('validate.recipeLoad'));
    const building = catalog.buildings.find(b => b.id === recipe.buildingId)!;
    const activeRate = 60 / recipe.seconds * clock;
    const power = (recipe.power ?? building.power) * clock ** CLOCK_POWER_EXPONENT * boost ** BOOST_POWER_EXPONENT * step.cycles / activeRate;
    let capacity = activeRate;
    for (const ingredient of [...recipe.inputs, ...recipe.outputs.map(i => ({ ...i, amount: i.amount * boost }))]) capacity = Math.min(capacity, (catalog.items.find(i => i.id === ingredient.itemId)?.fluid ? pipeRate : beltRate) / ingredient.amount);
    const machines = step.cycles / capacity;
    const physical = configuration.existing || (autoClock || plan.settings.beltRouting?.enabled ? step.installedMachines : Math.max(1, Math.ceil(machines - 1e-7)));
    if (!Number.isInteger(physical) || physical <= 0) errors.push(msg('validate.machineCount'));
    if (machines > physical + 1e-7) errors.push(msg('validate.lineCapacityExceeded'));
    if (configuration.duty !== null && !close(step.cycles, configuration.existing * activeRate * configuration.duty)) errors.push(msg('validate.pinnedLineChanged'));
    somersloops += physical * configuration.somersloops;
    count(recipe.buildingId, physical);
    const peak = physical * (recipe.powerMax ?? building.powerMax ?? recipe.power ?? building.power) * clock ** CLOCK_POWER_EXPONENT * boost ** BOOST_POWER_EXPONENT;
    if (!close(step.power, power) || !close(step.powerMax, peak)) errors.push(msg('validate.stagePower'));
    if (!close(step.machines, machines) || step.installedMachines !== physical) errors.push(msg('validate.machinesInsufficient'));
    productionPower += power; installedPower += peak;
    for (const i of recipe.inputs) bump(i.itemId, -i.amount * step.cycles);
    for (const i of recipe.outputs) bump(i.itemId, i.amount * boost * step.cycles);
    for (const [shown, expected] of [[step.inputs, recipe.inputs], [step.outputs, recipe.outputs.map(i => ({ ...i, amount: i.amount * boost }))]] as const) {
      if (shown.length !== expected.length || shown.some((f, i) => f.itemId !== expected[i]?.itemId || !close(f.rate, expected[i].amount * step.cycles))) errors.push(msg('validate.stageFlowsSwapped'));
    }
  }
  if (configurations.some(c => c.existing > 0 && !seenRecipes.has(c.id))) errors.push(msg('validate.existingLineSkipped'));
  if (somersloops > (plan.somersloopBudget ?? 0) || (result.somersloops ?? 0) !== somersloops) errors.push(msg('validate.amplifierBudget'));
  for (const source of result.resources) {
    if (seenSources.has(source.sourceId)) errors.push(msg('validate.duplicateSource'));
    seenSources.add(source.sourceId);
    bump(source.itemId, source.rate);
    const original = plan.sources.find(s => s.id === source.sourceId);
    let limit: number | null = null; let sourcePower = 0;
    if (original) {
      if (original.itemId !== source.itemId) errors.push(msg('validate.sourceItemSwapped'));
      limit = original.limit;
      if (original.kind === 'flow') { sourcePower = source.rate * (original.importPower ?? 0); installedPower += sourcePower; }
      if (original.kind === 'well') {
        try {
          const well = wellConfiguration(catalog, plan, original);
          limit = limit === null ? well.capacity : Math.min(limit, well.capacity);
          const physical = source.rate > 1e-12 ? 1 : 0;
          wellSatellites += physical * well.count;
          if (source.installedMachines !== physical) errors.push(msg('validate.wellCompensators'));
          sourcePower = physical * well.power; installedPower += sourcePower; count('resource-well-pressurizer', physical);
        } catch { errors.push(msg('validate.invalidWell')); }
      }
      if (original.kind === 'node') {
        const miner = catalog.miners.find(m => m.id === original.minerId);
        if (!miner || !miner.resourceIds.includes(original.itemId)) { errors.push(msg('validate.invalidNode')); continue; }
        const nominalRate = miner.rate * original.purity * original.clock / 100;
        const maximum = Math.min(nominalRate, catalog.items.find(i => i.id === original.itemId)?.fluid ? pipeRate : beltRate) * original.count;
        limit = limit === null ? maximum : Math.min(maximum, limit);
        const activePower = miner.power * (original.clock / 100) ** CLOCK_POWER_EXPONENT;
        sourcePower = source.rate / nominalRate * activePower;
        const minimum = source.rate > 1e-12 ? Math.max(1, Math.ceil(source.rate / (maximum / original.count) - 1e-7)) : 0;
        const physical = plan.settings.beltRouting?.enabled ? source.installedMachines ?? minimum : minimum;
        if (!Number.isSafeInteger(physical) || physical < minimum || physical > original.count) errors.push(msg('validate.minerCount'));
        if (source.installedMachines !== undefined && source.installedMachines !== physical) errors.push(msg('validate.minerCountMismatch'));
        count(original.minerId, physical); installedPower += physical * activePower;
      }
      if (limit === null && (original.reserve ?? 0) > 0) errors.push(msg('validate.reserveNeedsFinite'));
      if (limit !== null) limit = Math.max(0, limit - (original.reserve ?? 0));
    } else if (plan.settings.resourcePolicy !== 'unlimited-unlisted' || plan.sources.some(s => s.itemId === source.itemId)
      || !catalog.items.find(i => i.id === source.itemId)?.raw || source.sourceId !== `implicit:${source.itemId}`) errors.push(msg('validate.externalSourceNotAllowed'));
    if (source.limit === null ? limit !== null : limit === null || !close(source.limit, limit)) errors.push(msg('validate.sourceLimit'));
    if (!Number.isFinite(source.rate) || source.rate < -1e-6 || (limit !== null && source.rate > limit + 1e-6 + limit * 1e-8)) errors.push(msg('validate.resourceLimitExceeded'));
    if (!close(source.power, sourcePower)) errors.push(msg('validate.miningPower'));
    extractionPower += sourcePower;
  }
  const productIds = new Set<string>();
  for (const [id, limit] of Object.entries(plan.settings.inputLimits ?? {})) {
    if (!catalog.items.some(i => i.id === id)) errors.push(msg('validate.unknownTotalLimitItem'));
    const rate = result.resources.filter(s => s.itemId === id).reduce((n, s) => n + s.rate, 0);
    if (limit !== null && (limit === 0 ? rate > 0 : rate > limit + Math.min(1e-6, limit * 1e-7))) errors.push(msg('validate.totalLimitExceeded', { id }));
  }
  for (const p of result.products) {
    if (productIds.has(p.itemId) || !plan.targets.some(t => t.itemId === p.itemId) || !Number.isFinite(p.rate) || p.rate < -1e-7) errors.push(msg('validate.invalidShipment'));
    productIds.add(p.itemId); bump(p.itemId, -p.rate);
  }
  if (productIds.size !== plan.targets.length) errors.push(msg('validate.productMissing'));
  const exportIds = new Set<string>();
  for (const flow of result.exports ?? []) {
    const allowed = plan.exports?.find(e => e.itemId === flow.itemId);
    if (flow.rate > 0 && (!allowed?.name.trim() || (plan.settings.processFluidsOnSite && catalog.items.find(i => i.id === flow.itemId)?.fluid))) errors.push(msg('validate.exportNoReceiver'));
    if (exportIds.has(flow.itemId) || !allowed || !Number.isFinite(flow.rate) || flow.rate < 0 || flow.rate > allowed.limit + 1e-7) errors.push(msg('validate.invalidExport'));
    exportIds.add(flow.itemId); bump(flow.itemId, -flow.rate);
  }
  let sinkRate = 0;
  for (const p of result.surplus) {
    bump(p.itemId, -p.rate);
    const item = catalog.items.find(i => i.id === p.itemId);
    if (!plan.settings.allowSink || !plan.settings.enabledBuildingIds.includes('awesome-sink') || !item?.sinkable || item.fluid || !Number.isFinite(p.rate) || p.rate < 0) errors.push(msg('validate.invalidSink'));
    sinkRate += p.rate;
  }
  const sinkPower = catalog.buildings.find(b => b.id === 'awesome-sink')?.power ?? 30;
  const sinks = Math.round(result.sinkPower / sinkPower);
  count('awesome-sink', sinks);
  if (sinkRate > 0 && sinks === 0) errors.push(msg('validate.sinkNeedsPhysical'));
  if (sinks < 0 || !close(result.sinkPower, sinks * sinkPower) || sinkRate > sinks * beltRate + 1e-5) errors.push(msg('validate.sinksInsufficient'));
  const totalPower = productionPower + extractionPower + sinks * sinkPower;
  if (plan.settings.selfSupply) {
    if (plan.sources.some(s => !catalog.items.find(i => i.id === s.itemId)?.raw)) errors.push(msg('validate.selfSupplyRawOnly'));
    const generated = result.steps.reduce((n, step) => n + (catalog.recipes.find(r => r.id === step.recipeId)?.generation?.power ?? 0) * step.cycles, 0);
    const imported = result.resources.reduce((n, s) => { const original = plan.sources.find(o => o.id === s.sourceId); return n + (original?.kind === 'flow' ? s.rate * (original.importPower ?? 0) : 0); }, 0);
    const localPeak = installedPower + sinks * sinkPower - imported;
    const reserve = plan.settings.powerReserve ?? 0;
    const g = result.generation;
    if (!g || !close(g.power, generated) || !close(g.importPower, imported) || !close(g.localPower, totalPower - imported) || !close(g.localPeak, localPeak) || !close(g.reserve, reserve)) errors.push(msg('validate.generationSummary'));
    if (generated + 1e-6 < localPeak + reserve) errors.push(msg('validate.generationShort'));
  } else if (result.generation || result.steps.some(s => catalog.recipes.find(r => r.id === s.recipeId)?.generation)) errors.push(msg('validate.generationNotAllowed'));
  if (!close(result.productionPower, productionPower) || !close(result.extractionPower, extractionPower) || !close(result.power, totalPower)
    || !close(result.installedPower, installedPower + sinks * sinkPower)) errors.push(msg('validate.totalPower'));
  let maxBalanceError = 0;
  for (const [id, value] of balances) {
    maxBalanceError = Math.max(maxBalanceError, Math.abs(value));
    if (!Number.isFinite(value) || Math.abs(value) > 1e-6 + (magnitude.get(id) ?? 0) * 1e-8) errors.push(msg('validate.balance', { id }));
  }
  if (plan.mode === 'target') for (const target of plan.targets) {
    const output = result.products.find(p => p.itemId === target.itemId)?.rate ?? 0;
    if (Math.abs(output - target.rate) > Math.min(1e-6 + target.rate * 1e-8, target.rate * 1e-6)) errors.push(msg('validate.orderNotMet'));
  }
  for (const target of plan.targets) {
    const output = result.products.find(p => p.itemId === target.itemId)?.rate ?? 0;
    const minimum = target.minRate ?? 0;
    if (output < minimum - Math.min(1e-6 + minimum * 1e-8, minimum * 1e-6)) errors.push(msg('validate.minimumNotMet'));
    if (target.maxRate === 0 && output > 0) errors.push(msg('validate.productForbidden'));
    if (target.maxRate != null && output > target.maxRate + 1e-6 + target.maxRate * 1e-8) errors.push(msg('validate.maximumExceeded'));
  }
  if (plan.mode === 'maximize' && plan.policy === 'proportional') {
    const largest = plan.targets.reduce((a, b) => a.rate >= b.rate ? a : b);
    const output = result.products.find(p => p.itemId === largest.itemId)?.rate ?? 0;
    for (const target of plan.targets) if (!close(result.products.find(p => p.itemId === target.itemId)?.rate ?? 0, output * target.rate / largest.rate)) errors.push(msg('validate.proportionViolated'));
  }
  if (plan.settings.powerLimit !== null && totalPower > plan.settings.powerLimit + 1e-6 + plan.settings.powerLimit * 1e-8) errors.push(msg('validate.powerLimitExceeded'));
  const peakLimit = plan.settings.peakPowerLimit;
  if (peakLimit != null && installedPower + sinks * sinkPower + (plan.settings.powerReserve ?? 0) > peakLimit + 1e-6 + peakLimit * 1e-8) errors.push(msg('validate.peakPowerLimitExceeded'));
  for (const [id, limit] of Object.entries(plan.settings.buildingLimits ?? {})) if ((counts.get(id) ?? 0) > limit) errors.push(msg('validate.buildingLimitExceeded', { id }));
  const recipesFirst = !plan.settings.pareto && plan.settings.objective === 'smooth-power' ? plan.settings.recipesFirst : undefined;
  if (!plan.settings.pareto && plan.settings.objective === 'smooth-power' && (plan.settings.smoothPowerExtraMachines !== undefined || recipesFirst)) {
    const budget = result.machineBudget;
    const used = [...counts.values()].reduce((sum, value) => sum + value, wellSatellites);
    // Минимум получен отдельной целью решателя; здесь независимо проверяются
    // физическое количество и соблюдение объявленного конечного бюджета.
    const allowance = budget && recipesFirst ? simplerMachineAllowance(budget.minimum, recipesFirst.extraPercent) : plan.settings.smoothPowerExtraMachines;
    if (!budget || ![budget.minimum, budget.limit, budget.used].every(value => Number.isInteger(value) && value >= 0)
      || budget.limit !== budget.minimum + allowance!
      || budget.used !== used || used > budget.limit || (!budget.unproven && used < budget.minimum)) errors.push(msg('validate.machineBudget'));
  }
  errors.push(...validateFuelProvenance(catalog, plan, result));
  if (plan.settings.beltRouting?.enabled) {
    if (!result.beltRouting) errors.push(msg('validate.beltSchemeMissing'));
    else try {
      const routing = result.beltRouting;
      if (routing.depth !== plan.settings.beltRouting.maxDepth) errors.push(msg('validate.beltDepthMismatch'));
      const sinkCounts = Object.entries(routing.sinkCounts);
      if (sinkCounts.some(([id, n]) => !Number.isSafeInteger(n) || n < 1 || !result.surplus.some(f => f.itemId === id && f.rate > 0))
        || sinkCounts.reduce((sum, [, n]) => sum + n, 0) !== sinks) errors.push(msg('validate.beltSinkCount'));
      const model = buildConstruction(catalog, plan, result);
      const endpoints = physicalBeltEndpoints(catalog, model, { products: result.products, exports: result.exports }, routing);
      const items = new Set(endpoints.map(e => e.itemId)), seen = new Set<string>();
      for (const network of routing.networks) {
        if (!items.has(network.itemId) || seen.has(network.itemId)) errors.push(msg('validate.beltExtraNetwork'));
        seen.add(network.itemId);
        errors.push(...validateBeltNetwork(network, endpoints.filter(e => e.itemId === network.itemId), plan.settings.beltRouting.maxDepth, beltRate));
      }
      if ([...items].some(id => !seen.has(id))) errors.push(msg('validate.beltItemMissing'));
    } catch (error) { errors.push(messageOf(error, msg('validate.beltCheckFailed'))); }
  }
  return { maxBalanceError, errors };
}
