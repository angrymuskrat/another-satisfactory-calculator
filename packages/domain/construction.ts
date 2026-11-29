import { BOOST_POWER_EXPONENT, CLOCK_POWER_EXPONENT } from './gameMechanics';
import type { Catalog, Ingredient, Plan, ProductResult, Result } from './types';
import { effectivePlan } from './availability';
import { sourceLabel } from './sourceLabel';
import { balancedClock, canOptimizeClock, productionConfigurations, wellConfiguration } from './production';
import { DomainError, msg, type Message } from './messages';
import mechanics from '../game-data/p2-mechanics.json' with { type: 'json' };

export interface ConstructionGroup {
  generatedPower?: number;
  controllerId?: string;
  existing?: number;
  somersloops?: number;
  id: string;
  kind: 'production' | 'extraction' | 'sink';
  buildingId: string;
  name: Message;
  recipeId?: string;
  count: number;
  clock: number;
  activeDuty: number;
  activeInputs: ProductResult[];
  activeOutputs: ProductResult[];
  averageInputs: ProductResult[];
  averageOutputs: ProductResult[];
  activePower: number;
  averagePower: number;
  peakPower: number;
  powerEstimated: boolean;
}
export interface MaterialBill {
  items: Ingredient[];
  unknown: { buildingId: string; name: Message; count: number }[];
  totalMachines: number;
  knownMachines: number;
  complete: boolean;
}

// Keep tiny positive flows. Only absorb a relative rounding error at an integer boundary.
const physicalCount = (n: number) => n > 0 ? Math.max(1, Math.ceil(n - Math.min(1e-7, n * 1e-8))) : 0;
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)])) : value;

/** Recompute the shown fixed-clock/duty configuration from catalog coefficients, independently of solver MW and flow totals. */
export function buildConstruction(catalog: Catalog, input: Plan, result: Result) {
  const plan = effectivePlan(catalog, input);
  const configurations = productionConfigurations(catalog, plan);
  const belt = catalog.belts.find(t => t.id === plan.settings.beltId), pipe = catalog.pipes.find(t => t.id === plan.settings.pipeId);
  if (!belt || !pipe) throw new DomainError('construction.transportMissing');
  // Отметки строительства привязаны к прежним техническим именам; подпись для пользователя их не меняет.
  const legacyNames = new Map<string, string>();
  const production: ConstructionGroup[] = result.steps.map(step => {
    const recipe = catalog.recipes.find(r => r.id === step.recipeId);
    if (!recipe) throw new DomainError('construction.recipeMissing', { id: step.recipeId });
    const building = catalog.buildings.find(b => b.id === recipe.buildingId);
    if (!building) throw new DomainError('construction.buildingMissing', { id: recipe.buildingId });
    const configuration = configurations.find(c => c.id === (step.configurationId ?? step.recipeId));
    if (!configuration) throw new DomainError('construction.configurationMissing');
    const count = step.installedMachines;
    const expectedClock = canOptimizeClock(plan, configuration) ? balancedClock(configuration, step.cycles, count) : configuration.clock;
    if ((step.clock !== undefined || canOptimizeClock(plan, configuration)) && (!Number.isFinite(step.clock) || Math.abs(step.clock! - expectedClock) > 1e-6)) throw new DomainError('construction.invalidClock');
    const clock = expectedClock / 100, cyclesAtClock = 60 / recipe.seconds * clock;
    if (!Number.isInteger(count) || count <= 0 || !(cyclesAtClock > 0)) throw new DomainError('construction.invalidConfiguration', { recipe: { ref: 'recipe', id: recipe.id } });
    const id = step.configurationId ?? `recipe:${recipe.id}`;
    const lineName = plan.lines?.find(line => `line:${line.id}` === configuration.id)?.name;
    legacyNames.set(id, configuration.name);
    const activeDuty = step.cycles / (count * cyclesAtClock);
    const activePower = (recipe.power ?? building.power) * clock ** CLOCK_POWER_EXPONENT * configuration.boost ** BOOST_POWER_EXPONENT;
    const peak = (recipe.powerMax ?? building.powerMax ?? recipe.power ?? building.power) * clock ** CLOCK_POWER_EXPONENT * configuration.boost ** BOOST_POWER_EXPONENT;
    const outputs = recipe.outputs.map(i => ({ ...i, amount: i.amount * configuration.boost }));
    const flows = (ingredients: Ingredient[], cycles: number) => ingredients.map(i => ({ itemId: i.itemId, rate: i.amount * cycles }));
    return { id, kind: 'production', buildingId: building.id, name: msg('construction.name', { name: lineName || { ref: 'recipe', id: configuration.recipe.id } }), recipeId: recipe.id,
      existing: configuration.existing, somersloops: configuration.somersloops, count, clock: expectedClock, activeDuty, activeInputs: flows(recipe.inputs, cyclesAtClock), activeOutputs: flows(outputs, cyclesAtClock),
      averageInputs: flows(recipe.inputs, step.cycles), averageOutputs: flows(outputs, step.cycles),
      ...(recipe.generation ? { generatedPower: recipe.generation.power * count } : {}),
      activePower, averagePower: activePower * step.cycles / cyclesAtClock, peakPower: count * peak,
      powerEstimated: !!(recipe.powerEstimated || building.powerEstimated) };
  });
  const extraction: ConstructionGroup[] = [];
  const externalSources: { sourceId: string; name: Message; itemId: string; rate: number; power: number | null }[] = [];
  for (const resource of result.resources) {
    if (!(resource.rate > 0)) continue;
    const source = plan.sources.find(s => s.id === resource.sourceId);
    const item = catalog.items.find(i => i.id === resource.itemId);
    const itemName = item?.name ?? resource.itemId;
    const legacyName = source?.name?.trim() || `${itemName} · ${resource.sourceId}`;
    const name = sourceLabel(catalog, plan, resource.sourceId, resource.itemId);
    if (!source || source.kind === 'flow') {
      externalSources.push({ sourceId: resource.sourceId, name, itemId: resource.itemId, rate: resource.rate, power: source?.importPower == null ? null : source.importPower * resource.rate }); continue;
    }
    if (source.kind === 'well') {
      const well = wellConfiguration(catalog, plan, source);
      legacyNames.set(`source:${source.id}`, `${legacyName} · компенсатор`);
      extraction.push({ id: `source:${source.id}`, kind: 'extraction', buildingId: 'resource-well-pressurizer', name: msg('construction.wellPressurizer', { source: name }), count: 1, clock: source.clock,
        activeDuty: 1, activeInputs: [], activeOutputs: [], averageInputs: [], averageOutputs: [], activePower: well.power, averagePower: well.power, peakPower: well.power, powerEstimated: false });
      for (const [i, satellite] of source.well!.satellites.entries()) {
        const nominal = mechanics.well.rate * satellite.purity * source.clock / 100;
        const rate = resource.rate * satellite.count * Math.min(pipe.rate, nominal) / well.capacity;
        legacyNames.set(`satellites:${source.id}:${i}`, `${legacyName} · спутники ×${satellite.purity}`);
        extraction.push({ id: `satellites:${source.id}:${i}`, controllerId: `source:${source.id}`, kind: 'extraction', buildingId: 'resource-well-extractor', name: msg('construction.wellSatellites', { source: name, purity: satellite.purity }), count: satellite.count, clock: source.clock,
          activeDuty: rate / (satellite.count * nominal), activeInputs: [], activeOutputs: [{ itemId: source.itemId, rate: nominal }], averageInputs: [], averageOutputs: [{ itemId: source.itemId, rate }], activePower: 0, averagePower: 0, peakPower: 0, powerEstimated: false });
      }
      continue;
    }
    const miner = catalog.miners.find(m => m.id === source.minerId);
    if (!miner) throw new DomainError('construction.minerMissing', { id: source.minerId });
    const clock = source.clock / 100, nominal = miner.rate * source.purity * clock;
    const capacity = Math.min(nominal, item?.fluid ? pipe.rate : belt.rate);
    const count = resource.installedMachines ?? physicalCount(resource.rate / capacity);
    if (!Number.isInteger(count) || count <= 0 || !(nominal > 0)) throw new DomainError('construction.invalidSource', { source: name });
    const activePower = miner.power * clock ** CLOCK_POWER_EXPONENT;
    legacyNames.set(`source:${source.id}`, legacyName);
    extraction.push({ id: `source:${source.id}`, kind: 'extraction', buildingId: miner.id, name, count, clock: source.clock,
      activeDuty: resource.rate / (count * nominal), activeInputs: [], activeOutputs: [{ itemId: resource.itemId, rate: nominal }],
      averageInputs: [], averageOutputs: [{ itemId: resource.itemId, rate: resource.rate }], activePower,
      averagePower: resource.rate / nominal * activePower, peakPower: count * activePower, powerEstimated: false });
  }
  const sinks: ConstructionGroup[] = [];
  const disposalRate = result.surplus.reduce((sum, f) => sum + f.rate, 0);
  if (disposalRate > 0 && result.beltRouting) {
    const sink = catalog.buildings.find(b => b.id === 'awesome-sink');
    if (!sink) throw new DomainError('construction.sinkMissing');
    for (const flow of result.surplus.filter(f => f.rate > 0)) {
      const count = result.beltRouting.sinkCounts[flow.itemId];
      if (!Number.isSafeInteger(count) || count < 1 || flow.rate > count * belt.rate + 1e-6) throw new DomainError('construction.invalidSinkRouting');
      legacyNames.set(`sink:${flow.itemId}`, sink.name);
      sinks.push({ id: `sink:${flow.itemId}`, kind: 'sink', buildingId: sink.id, name: msg('construction.name', { name: { ref: 'building', id: sink.id } }), count, clock: 100, activeDuty: 1,
        activeInputs: [{ ...flow, rate: flow.rate / count }], activeOutputs: [], averageInputs: [flow], averageOutputs: [],
        activePower: sink.power, averagePower: count * sink.power, peakPower: count * (sink.powerMax ?? sink.power), powerEstimated: !!sink.powerEstimated });
    }
  } else if (disposalRate > 0) {
    const sink = catalog.buildings.find(b => b.id === 'awesome-sink');
    if (!sink) throw new DomainError('construction.sinkMissing');
    const count = physicalCount(disposalRate / belt.rate);
    legacyNames.set('sink:awesome-sink', sink.name);
    sinks.push({ id: 'sink:awesome-sink', kind: 'sink', buildingId: sink.id, name: msg('construction.name', { name: { ref: 'building', id: sink.id } }), count, clock: 100, activeDuty: 1,
      activeInputs: result.surplus.map(f => ({ ...f, rate: f.rate / count })), activeOutputs: [], averageInputs: result.surplus.map(f => ({ ...f })), averageOutputs: [],
      activePower: sink.power, averagePower: count * sink.power, peakPower: count * (sink.powerMax ?? sink.power), powerEstimated: !!sink.powerEstimated });
  }
  const groups = [...production, ...extraction, ...sinks];
  for (const group of groups) {
    if (![group.activeDuty, group.activePower, group.averagePower, group.peakPower, ...group.activeInputs.map(f => f.rate), ...group.activeOutputs.map(f => f.rate)].every(n => Number.isFinite(n) && n >= 0) || group.activeDuty > 1 + 1e-6) {
      throw new DomainError('construction.invalidFlows', { group: group.name });
    }
  }
  const { bill: materials, legacyNames: legacyMaterialNames } = materialBill(catalog, groups);
  const addedMaterials = constructionMaterials(catalog, groups.map(g => ({ ...g, count: g.count - (g.existing ?? 0) })).filter(g => g.count > 0));
  const importPower = externalSources.reduce((s, e) => s + (e.power ?? 0), 0);
  // Exact canonical configuration, no hash collisions. Persist as a value, not a storage key.
  // Derived schematic links must not invalidate existing construction checkmarks.
  const fingerprint = JSON.stringify(canonical({ plan: input, catalogVersion: catalog.version, groups: groups.map(({ controllerId, ...group }) => ({ ...group, name: legacyNames.get(group.id)! })),
    materials: { ...materials, unknown: materials.unknown.map(entry => ({ ...entry, name: legacyMaterialNames.get(entry.buildingId)! })) } }));
  return { production, extraction, sinks, externalSources, materials, addedMaterials, fingerprint, transport: { belt, pipe }, ...(result.beltRouting ? { beltRouting: result.beltRouting } : {}),
    productionIdlePower: production.reduce((s, g) => s + Math.max(0, g.count * g.activePower - g.averagePower), 0),
    productionPower: production.reduce((s, g) => s + g.averagePower, 0), extractionPower: extraction.reduce((s, g) => s + g.averagePower, 0) + importPower,
    sinkPower: sinks.reduce((s, g) => s + g.averagePower, 0),
    averagePower: groups.reduce((s, g) => s + g.averagePower, 0) + importPower, peakPower: groups.reduce((s, g) => s + g.peakPower, 0) + importPower };
}
export type ConstructionModel = ReturnType<typeof buildConstruction>;

export const constructionMaterials = (catalog: Catalog, groups: ConstructionGroup[]): MaterialBill => materialBill(catalog, groups).bill;

function materialBill(catalog: Catalog, groups: ConstructionGroup[]) {
  const items = new Map<string, number>(), unknown = new Map<string, MaterialBill['unknown'][number]>(), legacyNames = new Map<string, string>();
  let knownMachines = 0, totalMachines = 0;
  for (const group of groups) {
    totalMachines += group.count;
    const building = group.kind === 'extraction' ? catalog.miners.find(b => b.id === group.buildingId) : catalog.buildings.find(b => b.id === group.buildingId);
    const wellCost = group.kind === 'extraction' && catalog.version === mechanics.provenance.catalogVersion
      ? (mechanics.well.buildCosts as Record<string, Ingredient[]>)[group.buildingId] : undefined;
    const cost = building?.buildCost ?? wellCost;
    if (!cost || !cost.every(i => catalog.items.some(item => item.id === i.itemId) && Number.isFinite(i.amount) && i.amount > 0)) {
      const previous = unknown.get(group.buildingId);
      const name = building ? { ref: group.kind === 'extraction' ? 'miner' as const : 'building' as const, id: building.id } : group.buildingId;
      unknown.set(group.buildingId, { buildingId: group.buildingId, name: msg('construction.name', { name }), count: (previous?.count ?? 0) + group.count });
      legacyNames.set(group.buildingId, building?.name ?? group.buildingId);
      continue;
    }
    knownMachines += group.count;
    for (const ingredient of cost) items.set(ingredient.itemId, (items.get(ingredient.itemId) ?? 0) + ingredient.amount * group.count);
  }
  const bill: MaterialBill = { items: [...items].sort(([a], [b]) => a.localeCompare(b)).map(([itemId, amount]) => ({ itemId, amount })),
    unknown: [...unknown.values()], knownMachines, totalMachines, complete: knownMachines === totalMachines };
  return { bill, legacyNames };
}
