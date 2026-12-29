import { BOOST_POWER_EXPONENT, CLOCK_POWER_EXPONENT, MIN_CLOCK_RATIO, machineLoad } from '../domain/gameMechanics';
import type { Catalog, Plan, Recipe, Source } from '../domain/types';
import { add, Model, type Expression } from './model';
import { canOptimizeClock, productionConfigurations, wellConfiguration, type ProductionConfiguration } from '../domain/production';
import { clockPower } from './clockPower';
import { buildFuelProvenance } from './fuelProvenance';
import { shipmentLimit, sinkAccepts } from '../domain/disposal';
import { DomainError } from '../domain/messages';

/** Under 1% of its minimum load an amplified machine is a trace of solver tolerance, not a machine. */
const AMPLIFIED_IDLE_ALLOWANCE = 0.99;
export interface RecipeVariable { configuration: ProductionConfiguration; recipe: Recipe; variable: string; countVariable: string | null; capacity: number; cyclesAtClock: number; power: number; powerMax: number; powerPerCycle: number; minimumPowerPerCycle: number; autoClock: boolean }
export interface SourceVariable { source: Source; variable: string; countVariable: string | null; capacity: number; limit: number | null; powerPerUnit: number; installedPower: number }

export function buildModel(catalog: Catalog, plan: Plan) {
  const model = new Model();
  const power: Expression = new Map(); const resources: Expression = new Map(); const activity: Expression = new Map();
  const peakPower: Expression = new Map(); const machineCount: Expression = new Map();
  const importedPower: Expression = new Map(); const generation: Expression = new Map();
  const inputResources = new Map<string, Expression>();
  const countsByBuilding = new Map<string, Expression>();
  const loops: Expression = new Map();
  const needsCounts = !!plan.settings.beltRouting?.enabled || !!plan.settings.selfSupply || !!plan.lines?.length || (plan.somersloopBudget ?? 0) > 0 || plan.sources.some(s => s.kind === 'well') || plan.settings.objective === 'buildings' || plan.settings.objective === 'smooth-power' || plan.settings.peakPowerLimit != null || Object.keys(plan.settings.buildingLimits ?? {}).length > 0;
  const countFor = (id: string, upper: number | null = null) => {
    const variable = model.variable(upper, true);
    add(machineCount, variable, 1);
    const counts = countsByBuilding.get(id) ?? new Map(); add(counts, variable, 1); countsByBuilding.set(id, counts);
    return variable;
  };
  const balance = new Map(catalog.items.map(i => [i.id, new Map<string, number>()]));
  const items = new Map(catalog.items.map(i => [i.id, i]));
  const buildings = new Map(catalog.buildings.map(b => [b.id, b]));
  const belt = catalog.belts.find(b => b.id === plan.settings.beltId);
  const pipe = catalog.pipes.find(p => p.id === plan.settings.pipeId);
  if (!belt || !pipe) throw new DomainError('build.transportMissing');
  const check = (id: string) => { if (!items.has(id)) throw new DomainError('build.itemMissing', { id }); };
  plan.targets.forEach(t => check(t.itemId)); plan.sources.forEach(s => check(s.itemId));
  if (plan.catalogVersion !== catalog.version) throw new DomainError('build.catalogVersionMismatch');
  const knownRecipes = new Set(catalog.recipes.map(r => r.id));
  if (plan.settings.enabledRecipeIds.some(id => !knownRecipes.has(id)) || plan.settings.enabledBuildingIds.some(id => !buildings.has(id))) throw new DomainError('build.unknownRecipesOrBuildings');
  const enabledRecipes = new Set(plan.settings.enabledRecipeIds);
  const enabledBuildings = new Set(plan.settings.enabledBuildingIds);
  const recipeVariables: RecipeVariable[] = [];
  for (const configuration of productionConfigurations(catalog, plan)) {
    const recipe = { ...configuration.recipe, outputs: configuration.recipe.outputs.map(i => ({ ...i, amount: i.amount * configuration.boost })) };
    const clock = configuration.clock / 100;
    if (!enabledRecipes.has(recipe.id) || !enabledBuildings.has(recipe.buildingId)) continue;
    const building = buildings.get(recipe.buildingId);
    if (!building || recipe.seconds <= 0 || (!recipe.generation && recipe.outputs.length === 0)) throw new DomainError('build.invalidRecipe', { id: recipe.id });
    const { cycles: cyclesAtClock, power: machinePower, powerPerCycle } = machineLoad(recipe, building, clock, configuration.boost);
    const machineMax = (recipe.powerMax ?? building.powerMax ?? recipe.power ?? building.power) * clock ** CLOCK_POWER_EXPONENT * configuration.boost ** BOOST_POWER_EXPONENT;
    if (!Number.isFinite(machinePower) || machinePower < 0) throw new DomainError('build.unknownRecipePower', { id: recipe.id });
    let capacity = cyclesAtClock;
    const variable = model.variable();
    for (const [sign, ingredients] of [[-1, recipe.inputs], [1, recipe.outputs]] as const) {
      for (const ingredient of ingredients) {
        const item = items.get(ingredient.itemId);
        if (!item || !(ingredient.amount > 0) || !Number.isFinite(ingredient.amount)) throw new DomainError('build.invalidRecipeIngredients', { id: recipe.id });
        add(balance.get(item.id)!, variable, sign * ingredient.amount);
        capacity = Math.min(capacity, (item.fluid ? pipe.rate : belt.rate) / ingredient.amount);
      }
    }
    const autoClock = canOptimizeClock(plan, configuration);
    const minimumPowerPerCycle = autoClock ? powerPerCycle * (MIN_CLOCK_RATIO / clock) ** (CLOCK_POWER_EXPONENT - 1) : powerPerCycle;
    const countVariable = needsCounts ? countFor(recipe.buildingId, configuration.existing || null) : null;
    if (countVariable) {
      if (recipe.generation) { model.constrain(new Map([[variable, 1], [countVariable, -1]]), '=', 0); add(generation, variable, recipe.generation.power); }
      // Beyond full load at 1%, extra idle new machines cannot improve energy. An amplified machine gets less than one idle machine:
      // a later Pareto goal would spend an earlier lock's tolerance on a trace flow through one, and it would hold a Somersloop.
      const amplified = configuration.somersloops > 0;
      const minimumLoad = (autoClock ? 60 / recipe.seconds : capacity) * MIN_CLOCK_RATIO;
      if (plan.settings.pareto && (autoClock || amplified) && !configuration.existing) model.constrain(new Map([[countVariable, 1], [variable, -1 / minimumLoad]]), '<=', amplified ? AMPLIFIED_IDLE_ALLOWANCE : 1);
      if (configuration.existing) model.constrain(new Map([[countVariable, 1]]), '=', configuration.existing);
      if (configuration.duty !== null) model.constrain(new Map([[variable, 1]]), '=', configuration.existing * cyclesAtClock * configuration.duty);
      model.constrain(new Map([[variable, 1 / capacity], [countVariable, -1]]), '<=', 0);
      if (autoClock) {
        const envelope = clockPower(model, variable, countVariable, 60 / recipe.seconds, clock);
        add(power, envelope.average, machinePower / clock ** CLOCK_POWER_EXPONENT);
        add(peakPower, envelope.peak, machineMax / clock ** CLOCK_POWER_EXPONENT);
      } else add(peakPower, countVariable, machineMax);
      add(loops, countVariable, configuration.somersloops);
    }
    if (!autoClock) add(power, variable, powerPerCycle);
    add(activity, variable, 1);
    recipeVariables.push({ configuration, recipe, variable, countVariable, capacity, cyclesAtClock, power: machinePower, powerMax: machineMax, powerPerCycle, minimumPowerPerCycle, autoClock });
  }
  const allSources = [...plan.sources];
  if (plan.settings.resourcePolicy === 'unlimited-unlisted') {
    const listed = new Set(allSources.map(s => s.itemId));
    for (const item of catalog.items.filter(i => i.raw && !listed.has(i.id))) {
      allSources.push({ id: `implicit:${item.id}`, itemId: item.id, kind: 'flow', limit: null, count: 1, purity: 1, minerId: '', clock: 100 });
    }
  }
  const sourceVariables: SourceVariable[] = allSources.map(source => {
    let limit = source.limit; let powerPerUnit = source.kind === 'flow' ? source.importPower ?? 0 : 0; let installedPower = 0; let perMachineCapacity = 0;
    if (source.kind === 'node') {
      const miner = catalog.miners.find(m => m.id === source.minerId);
      if (!miner || !miner.resourceIds.includes(source.itemId)) throw new DomainError('build.minerMismatch');
      if (miner.id === 'water-extractor' && source.purity !== 1) throw new DomainError('build.waterPurity');
      const c = source.clock / 100;
      const rate = miner.rate * source.purity * c;
      const perNodePower = miner.power * c ** CLOCK_POWER_EXPONENT;
      perMachineCapacity = Math.min(rate, items.get(source.itemId)!.fluid ? pipe.rate : belt.rate);
      const capacity = perMachineCapacity * source.count;
      limit = source.limit === null ? capacity : Math.min(capacity, source.limit);
      powerPerUnit = perNodePower / rate;
      installedPower = perNodePower;
    }
    if (source.kind === 'well') {
      const well = wellConfiguration(catalog, plan, source);
      perMachineCapacity = well.capacity; installedPower = well.power;
      limit = limit === null ? well.capacity : Math.min(limit, well.capacity);
    }
    if (limit === null && (source.reserve ?? 0) > 0) throw new DomainError('build.reserveNeedsLimit');
    if (limit !== null) limit = Math.max(0, limit - (source.reserve ?? 0));
    const variable = model.variable(limit);
    const countVariable = source.kind === 'well' ? countFor('resource-well-pressurizer', 1) : needsCounts && source.kind === 'node' ? countFor(source.minerId, source.count) : null;
    if (countVariable) {
      model.constrain(new Map([[variable, 1 / perMachineCapacity], [countVariable, -1]]), '<=', 0);
      add(peakPower, countVariable, installedPower);
      if (source.kind === 'well') { add(power, countVariable, installedPower); add(machineCount, countVariable, wellConfiguration(catalog, plan, source).count); }
    }
    if (source.kind === 'flow') add(peakPower, variable, powerPerUnit);
    add(balance.get(source.itemId)!, variable, 1);
    add(power, variable, powerPerUnit); add(resources, variable, plan.settings.resourceWeights[source.itemId] ?? 1);
    if (source.kind === 'flow') add(importedPower, variable, powerPerUnit);
    const perItem = inputResources.get(source.itemId) ?? new Map(); add(perItem, variable, 1); inputResources.set(source.itemId, perItem);
    return { source, variable, countVariable, capacity: perMachineCapacity, limit, powerPerUnit, installedPower };
  });
  const targets = plan.targets.map(t => {
    const variable = model.variable(t.maxRate ?? null); add(balance.get(t.itemId)!, variable, -1);
    if ((t.minRate ?? 0) > 0) model.constrain(new Map([[variable, 1]]), '>=', t.minRate!);
    if (plan.mode === 'target') model.constrain(new Map([[variable, 1]]), '=', t.rate);
    return { target: t, variable };
  });
  let ratio: string | null = null;
  if (plan.mode === 'maximize' && plan.policy === 'proportional') {
    ratio = model.variable();
    const scale = Math.max(...plan.targets.map(t => t.rate));
    if (Math.min(...plan.targets.map(t => t.rate)) / scale < 1e-8) throw new DomainError('build.ratioRange');
    for (const { target, variable } of targets) model.constrain(new Map([[variable, 1], [ratio, -target.rate / scale]]), '=', 0);
  }
  const disposal: { itemId: string; variable: string }[] = [];
  const exports = (plan.exports ?? []).map(e => {
    check(e.itemId);
    const variable = model.variable(shipmentLimit(plan, items.get(e.itemId)!, e));
    add(balance.get(e.itemId)!, variable, -1);
    return { itemId: e.itemId, variable };
  });
  let sinkCount: string | null = null;
  const sink = buildings.get('awesome-sink');
  if (plan.settings.allowSink && enabledBuildings.has('awesome-sink') && sink) {
    sinkCount = model.variable(null, true); add(power, sinkCount, sink.power);
    add(peakPower, sinkCount, sink.power); add(machineCount, sinkCount, 1);
    countsByBuilding.set('awesome-sink', new Map([[sinkCount, 1]]));
    const throughput = new Map([[sinkCount, -belt.rate]]);
    for (const item of catalog.items.filter(sinkAccepts)) {
      const variable = model.variable(); add(balance.get(item.id)!, variable, -1); add(throughput, variable, 1);
      disposal.push({ itemId: item.id, variable });
    }
    model.constrain(throughput, '<=', 0);
  }
  for (const expression of balance.values()) model.constrain(expression, '=', 0);
  for (const [id, limit] of Object.entries(plan.settings.inputLimits ?? {})) {
    check(id); if (limit !== null) model.constrain(inputResources.get(id) ?? new Map(), '<=', limit);
  }
  if (plan.settings.selfSupply) {
    const nonRaw = plan.sources.filter(s => !items.get(s.itemId)?.raw);
    if (nonRaw.length) throw new DomainError('build.selfSupplyRawOnly', { sources: nonRaw.map(s => s.name || s.itemId).join(', ') });
    if (!generation.size) throw new DomainError('build.noGenerator');
    const coverage = new Map(generation);
    for (const [v, c] of peakPower) add(coverage, v, -c);
    for (const [v, c] of importedPower) add(coverage, v, c);
    model.constrain(coverage, '>=', plan.settings.powerReserve ?? 0);
  }
  model.constrain(loops, '<=', plan.somersloopBudget ?? 0);
  if (plan.settings.powerLimit !== null) model.constrain(power, '<=', plan.settings.powerLimit);
  if (plan.settings.peakPowerLimit != null) model.constrain(peakPower, '<=', plan.settings.peakPowerLimit - (plan.settings.powerReserve ?? 0));
  for (const [id, limit] of Object.entries(plan.settings.buildingLimits ?? {})) {
    if (!buildings.has(id) && !catalog.miners.some(m => m.id === id) && id !== 'resource-well-pressurizer') throw new DomainError('build.buildingLimitUnknown');
    model.constrain(countsByBuilding.get(id) ?? new Map(), '<=', limit);
  }
  const fuelProvenance = buildFuelProvenance(catalog, plan, model, recipeVariables, sourceVariables);
  return { model, power, peakPower, importedPower, generation, fuelProvenance, inputResources, machineCount, needsCounts, loops, exports, resources, activity, recipeVariables, sourceVariables, targets, ratio, disposal, sinkCount, sinkPower: sink?.power ?? 30 };
}
