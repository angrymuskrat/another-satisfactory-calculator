import { applyBatch } from '../domain/batch';
import { effectivePlan } from '../domain/availability';
import type { ConstructionGroup, ConstructionModel } from '../domain/construction';
import { BOOST_POWER_EXPONENT, CLOCK_POWER_EXPONENT } from '../domain/gameMechanics';
import { messageOf, msg, type Message } from '../domain/messages';
import { balancedClock, productionConfigurations } from '../domain/production';
import type { Catalog, Plan, Result, StepResult } from '../domain/types';
import { validateResult } from './validate';

/** `ConstructionGroup.id` → N. */
export type MachineMultiples = Record<string, number>;
export const MULTIPLE_MIN = 2;
export const MULTIPLE_MAX = 100;
export const isMultiple = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= MULTIPLE_MIN && (value as number) <= MULTIPLE_MAX;

export const sameMultiples = (a: MachineMultiples, b: MachineMultiples) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, n]) => b[id] === n);

export type MultipleBlock = 'belts' | 'extraction' | 'sink' | 'generator' | 'existing' | 'fixedClock';
export type MultipleTarget = { groupId: string } | { buildingId: string };

export const roundUp = (count: number, multiple: number) => Math.ceil(count / multiple) * multiple;

/** Why the machine count of a block cannot be changed; `null` when it can. */
export function multipleBlock(plan: Plan, group: ConstructionGroup): MultipleBlock | null {
  if (group.kind !== 'production') return group.kind;
  if (group.generatedPower !== undefined) return 'generator';
  if (group.existing) return 'existing';
  if (plan.settings.beltRouting?.enabled) return 'belts';
  return plan.settings.objective === 'smooth-power' ? null : 'fixedClock';
}

/** `model` is the solver's model: counts are always rounded from it, never from an earlier edit. */
export function withMultiple(plan: Plan, model: ConstructionModel, current: MachineMultiples, target: MultipleTarget, multiple: number | null): MachineMultiples {
  const next = { ...current };
  for (const group of model.production) {
    if ('groupId' in target ? group.id !== target.groupId : group.buildingId !== target.buildingId) continue;
    if (multipleBlock(plan, group)) continue;
    if (multiple === null || roundUp(group.count, multiple) === group.count) delete next[group.id];
    else next[group.id] = multiple;
  }
  return next;
}

export type AdjustedResult = { result: Result; errors: [] } | { result: null; errors: Message[] };

export function applyMachineMultiples(catalog: Catalog, input: Plan, result: Result, multiples: MachineMultiples): AdjustedResult {
  const wanted = new Map(Object.entries(multiples));
  if (!wanted.size) return { result, errors: [] };
  const refused = (...errors: Message[]): AdjustedResult => ({ result: null, errors });
  try {
    const plan = effectivePlan(catalog, applyBatch(input));
    const configurations = productionConfigurations(catalog, plan);
    const changedBuildings = new Set<string>();
    let somersloops = 0;
    const steps = result.steps.map((step): StepResult => {
      const configuration = configurations.find(c => c.id === (step.configurationId ?? step.recipeId))!;
      const id = step.configurationId ?? `recipe:${step.recipeId}`, multiple = wanted.get(id);
      const count = multiple === undefined ? step.installedMachines : roundUp(step.installedMachines, multiple);
      somersloops += count * configuration.somersloops;
      if (multiple === undefined) return step;
      wanted.delete(id);
      const { recipe, boost } = configuration;
      const building = catalog.buildings.find(b => b.id === recipe.buildingId)!;
      changedBuildings.add(building.id);
      const clock = balancedClock(configuration, step.cycles, count);
      const activeRate = 60 / recipe.seconds * clock / 100;
      const factor = (clock / 100) ** CLOCK_POWER_EXPONENT * boost ** BOOST_POWER_EXPONENT;
      const portRate = (itemId: string) => catalog.items.find(i => i.id === itemId)?.fluid
        ? catalog.pipes.find(p => p.id === plan.settings.pipeId)!.rate : catalog.belts.find(b => b.id === plan.settings.beltId)!.rate;
      const capacity = Math.min(activeRate, ...recipe.inputs.map(i => portRate(i.itemId) / i.amount), ...recipe.outputs.map(i => portRate(i.itemId) / (i.amount * boost)));
      return { ...step, installedMachines: count, clock, machines: step.cycles / capacity,
        power: (recipe.power ?? building.power) * factor * step.cycles / activeRate,
        powerMax: count * (recipe.powerMax ?? building.powerMax ?? recipe.power ?? building.power) * factor };
    });
    if (wanted.size) return refused(msg('machineMultiples.blockUnavailable'));

    const limits: Message[] = [];
    for (const buildingId of changedBuildings) {
      const limit = plan.settings.buildingLimits?.[buildingId];
      const needed = steps.reduce((sum, step) => sum + (catalog.recipes.find(r => r.id === step.recipeId)?.buildingId === buildingId ? step.installedMachines : 0), 0);
      if (limit !== undefined && needed > limit) limits.push(msg('machineMultiples.buildingLimit', { building: { ref: 'building', id: buildingId }, limit, needed }));
    }
    const loopLimit = plan.somersloopBudget ?? 0;
    if (somersloops > loopLimit) limits.push(msg('machineMultiples.somersloops', { limit: loopLimit, needed: somersloops }));
    if (limits.length) return refused(...limits);

    const total = (key: 'power' | 'powerMax', of: StepResult[]) => of.reduce((sum, step) => sum + step[key], 0);
    const { machineBudget, ...rest } = result;
    const productionPower = total('power', steps);
    const power = productionPower + result.extractionPower + result.sinkPower;
    const installedPower = result.installedPower - total('powerMax', result.steps) + total('powerMax', steps);
    const adjusted: Result = { ...rest, status: 'approximate', steps, somersloops, productionPower, power, installedPower,
      ...(result.generation ? { generation: { ...result.generation, localPower: power - result.generation.importPower, localPeak: installedPower - result.generation.importPower } } : {}) };
    // The allowance for extra machines steers the solver's search; the player's own machine count is not bound by it.
    const { smoothPowerExtraMachines, recipesFirst, ...settings } = input.settings;
    const { errors, maxBalanceError } = validateResult(catalog, { ...input, settings }, adjusted);
    return errors.length ? refused(...errors) : { result: { ...adjusted, maxBalanceError }, errors: [] };
  } catch (error) { return refused(messageOf(error, msg('machineMultiples.blockUnavailable'))); }
}
