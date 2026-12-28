import type { Catalog, Plan, Result } from '../domain/types';
import { hasSolution } from '../domain/types';
import { effectivePlan } from '../domain/availability';
import { extractorDisabled, setExtractorEnabled, WELL_BUILDING_IDS } from '../domain/extractors';
import { emptyResult, solve } from './solve';
import { DomainError, msg, type Message, type MessageRef } from '../domain/messages';
import { applyBatch } from '../domain/batch';
import { buildConstruction } from '../domain/construction';
import { buildComplexity } from '../domain/complexity';
import { sourceLabel } from '../domain/sourceLabel';
import { compareResidueRoutes, sinkAvailable, type ResidueRequest, type ResidueReport } from './residues';

export type AnalysisRequest = { kind: 'objectives' } | { kind: 'expansion' } | { kind: 'amplifiers' } | { kind: 'recipes'; recipeIds: string[] } | { kind: 'constraints'; candidateIds?: string[] } | { kind: 'alternates'; candidates?: AlternateCandidates } | ResidueRequest;
export type Benefit = 'output' | 'feasibility' | 'reachable-output' | 'cost' | 'none' | 'unknown';
type Change =
  | { kind: 'source-limit' | 'source-node'; id: string; value: number }
  | { kind: 'source-add'; itemId: string; sourceId: string; value: number }
  | { kind: 'powerLimit' | 'peakPowerLimit'; value: number }
  | { kind: 'building-limit'; id: string; value: number }
  | { kind: 'recipe' | 'building' | 'unlock-recipe' | 'unlock-building'; id: string }
  | { kind: 'extractor'; ids: readonly string[] }
  | { kind: 'sink' };
export interface ConstraintCandidate { id: string; label: Message; change: Change }
export interface Delta { before: number; after: number; delta: number }
export interface FlowDelta extends Delta { id: string; itemId: string }
export interface Summary {
  power: number; installedPower: number; productionIdlePower: number; resourceCost: number; distinctRecipes: number;
  physical: { production: number; extraction: number; sinks: number; total: number };
}
export interface Comparison {
  power: Delta; installedPower: Delta; productionIdlePower: Delta; resourceCost: Delta; distinctRecipes: Delta;
  physical: Record<keyof Summary['physical'], Delta>;
  outputs: FlowDelta[]; sources: FlowDelta[];
  recipes: { id: string; cycles: Delta; machines: Delta }[];
}
export interface AnalysisVariant {
  id: string; label: Message; candidateIds: string[]; result: Result;
  summary: Summary | null; comparison: Comparison | null; benefit: Benefit;
}
export interface AnalysisReport {
  residues?: ResidueReport;
  kind: AnalysisRequest['kind']; baseline: Result; baselineSummary: Summary | null;
  variants: AnalysisVariant[]; noProductionPath: boolean; complete: boolean;
  omittedCandidates: number; notes: Message[];
}
const EPSILON = 1e-5;
const delta = (before: number, after: number): Delta => ({ before, after, delta: after - before });
const differs = (a: number, b: number) => Math.abs(a - b) > EPSILON + Math.max(Math.abs(a), Math.abs(b)) * 1e-7;
const increasedLimit = (value: number, minimum: number) => Math.min(1e9, value + Math.max(minimum, value));
export const objectiveLabels: Record<Plan['settings']['objective'], Message> = { power: msg('analysis.objectivePower'), 'smooth-power': msg('analysis.objectiveSmoothPower'), resources: msg('analysis.objectiveResources'), buildings: msg('analysis.objectiveBuildings') };
const joint = (labels: Message[]) => msg('analysis.joint', Object.fromEntries(labels.map((label, i) => [i, label])));
const perMinute = (fluid: boolean | undefined) => msg(fluid ? 'analysis.perMinuteFluid' : 'analysis.perMinuteItems');
/** A limit key absent from the catalog is printed as the id itself. */
function limitedBuilding(catalog: Catalog, id: string): MessageRef | string {
  if (catalog.buildings.some(b => b.id === id)) return { ref: 'building', id };
  return catalog.miners.some(m => m.id === id) ? { ref: 'miner', id } : id;
}

/** Built lines lose their amplifiers too: a zero stock with amplified lines left in place is infeasible, not a plan without amplifiers. */
export function withoutAmplifiers(input: Plan): Plan {
  const plan = structuredClone(input);
  plan.somersloopBudget = 0;
  if (plan.lines) plan.lines = plan.lines.map(line => ({ ...line, somersloops: 0 }));
  return plan;
}

export const ALTERNATE_LIMIT = 24;
export interface AlternateCandidates { ids: string[]; omitted: number }
/** Disabled alternates the world allows that produce an item of the solved chain; a recipe without such an output cannot change the plan alone. */
export function alternateCandidates(catalog: Catalog, input: Plan, baseline: Result): AlternateCandidates {
  const plan = effectivePlan(catalog, input);
  const items = new Set([...plan.targets.map(t => t.itemId), ...baseline.steps.flatMap(s => [...s.inputs, ...s.outputs].map(f => f.itemId))]);
  const ids = catalog.recipes.filter(r => r.alternate && !input.settings.enabledRecipeIds.includes(r.id)
    && (!input.world || input.world.unlockedRecipeIds.includes(r.id)) && plan.settings.enabledBuildingIds.includes(r.buildingId)
    && r.outputs.some(f => items.has(f.itemId))).map(r => r.id);
  return { ids: ids.slice(0, ALTERNATE_LIMIT), omitted: Math.max(0, ids.length - ALTERNATE_LIMIT) };
}

/** Each proposal changes one named restriction. Node count and its optional cap are independent. */
export function constraintCandidates(catalog: Catalog, plan: Plan): ConstraintCandidate[] {
  const candidates: ConstraintCandidate[] = [];
  const stopped = plan.sources.filter(s => extractorDisabled(plan.settings, s));
  for (const id of new Set(stopped.filter(s => s.kind === 'node').map(s => s.minerId))) {
    candidates.push({ id: `extractor:${id}`, label: msg('analysis.enableExtractor', { extractor: { ref: 'miner', id } }), change: { kind: 'extractor', ids: [id] } });
  }
  if (stopped.some(s => s.kind === 'well')) candidates.push({ id: 'extractor:well', label: msg('analysis.enableWell'), change: { kind: 'extractor', ids: WELL_BUILDING_IDS } });
  for (const source of plan.sources) {
    const label = sourceLabel(catalog, plan, source.id, source.itemId);
    if (source.limit !== null && source.limit < 1e9) {
      const value = increasedLimit(source.limit, 60);
      candidates.push({ id: `source-limit:${source.id}`, label: msg('analysis.sourceLimit', { source: label, limit: source.limit, value, unit: perMinute(catalog.items.find(i => i.id === source.itemId)?.fluid) }), change: { kind: 'source-limit', id: source.id, value } });
    }
    if (source.kind === 'node' && source.count < 10000) candidates.push({ id: `source-node:${source.id}`, label: msg('analysis.sourceAddMiner', { source: label, count: source.count, next: source.count + 1 }), change: { kind: 'source-node', id: source.id, value: source.count + 1 } });
  }
  if (plan.settings.resourcePolicy === 'listed-only' && plan.sources.length < 512) {
    for (const item of catalog.items.filter(i => i.raw && !plan.sources.some(s => s.itemId === i.id))) {
      let sourceId = `analysis:source:${item.id}`;
      while (plan.sources.some(s => s.id === sourceId)) sourceId += ':new';
      candidates.push({ id: `source-add:${item.id}`, label: msg('analysis.sourceAddFlow', { item: { ref: 'item', id: item.id }, rate: 60, unit: perMinute(item.fluid) }), change: { kind: 'source-add', itemId: item.id, sourceId, value: 60 } });
    }
  }
  for (const kind of ['powerLimit', 'peakPowerLimit'] as const) {
    const limit = plan.settings[kind];
    if (limit != null && limit < 1e9) {
      const value = increasedLimit(limit, 10);
      candidates.push({ id: kind, label: msg(kind === 'powerLimit' ? 'analysis.powerLimit' : 'analysis.peakPowerLimit', { limit, value }), change: { kind, value } });
    }
  }
  for (const [id, limit] of Object.entries(plan.settings.buildingLimits ?? {})) {
    if (limit >= 10000) continue;
    candidates.push({ id: `building-limit:${id}`, label: msg('analysis.buildingLimit', { building: limitedBuilding(catalog, id), limit, next: limit + 1 }), change: { kind: 'building-limit', id, value: limit + 1 } });
  }
  const buildings = [...new Map([...catalog.buildings, ...catalog.miners].map(b => [b.id, b])).values()];
  for (const building of buildings) {
    const name: MessageRef = { ref: catalog.miners.some(m => m.id === building.id) ? 'miner' : 'building', id: building.id };
    if (catalog.buildings.some(b => b.id === building.id) && !plan.settings.enabledBuildingIds.includes(building.id)) candidates.push({ id: `building:${building.id}`, label: msg('analysis.enableBuilding', { building: name }), change: { kind: 'building', id: building.id } });
    if (plan.world && !plan.world.unlockedBuildingIds.includes(building.id)) candidates.push({ id: `unlock-building:${building.id}`, label: msg('analysis.unlockBuilding', { building: name }), change: { kind: 'unlock-building', id: building.id } });
  }
  if (!plan.settings.allowSink && sinkAvailable(catalog, plan)) candidates.push({ id: 'sink', label: msg('analysis.enableSink'), change: { kind: 'sink' } });
  for (const recipe of catalog.recipes) {
    const name: MessageRef = { ref: 'recipe', id: recipe.id };
    if (!plan.settings.enabledRecipeIds.includes(recipe.id)) candidates.push({ id: `recipe:${recipe.id}`, label: msg('analysis.enableRecipe', { recipe: name }), change: { kind: 'recipe', id: recipe.id } });
    if (plan.world && !plan.world.unlockedRecipeIds.includes(recipe.id)) candidates.push({ id: `unlock-recipe:${recipe.id}`, label: msg('analysis.unlockRecipe', { recipe: name }), change: { kind: 'unlock-recipe', id: recipe.id } });
  }
  return candidates;
}
function applyChanges(input: Plan, changes: Change[]): Plan {
  const plan = structuredClone(input);
  for (const change of changes) {
    switch (change.kind) {
      case 'source-limit': plan.sources.find(s => s.id === change.id)!.limit = change.value; break;
      case 'source-node': plan.sources.find(s => s.id === change.id)!.count = change.value; break;
      case 'source-add': plan.sources.push({ id: change.sourceId, itemId: change.itemId, kind: 'flow', limit: change.value, count: 1, purity: 1, minerId: '', clock: 100 }); break;
      case 'powerLimit': case 'peakPowerLimit': plan.settings[change.kind] = change.value; break;
      case 'building-limit': plan.settings.buildingLimits = { ...plan.settings.buildingLimits, [change.id]: change.value }; break;
      case 'recipe': plan.settings.enabledRecipeIds.push(change.id); break;
      case 'building': plan.settings.enabledBuildingIds.push(change.id); break;
      case 'unlock-recipe': plan.world!.unlockedRecipeIds.push(change.id); break;
      case 'unlock-building': plan.world!.unlockedBuildingIds.push(change.id); break;
      case 'extractor': plan.settings = change.ids.reduce((settings, id) => setExtractorEnabled(settings, id, true), plan.settings); break;
      case 'sink': plan.settings.allowSink = true; break;
    }
  }
  return plan;
}

export function summarizeResult(catalog: Catalog, input: Plan, result: Result): Summary {
  const plan = effectivePlan(catalog, input);
  const production = result.steps.reduce((sum, r) => sum + r.installedMachines, 0);
  const extraction = result.resources.reduce((sum, r) => {
    const source = plan.sources.find(s => s.id === r.sourceId);
    return sum + (source?.kind === 'well' && r.rate > 1e-12 ? 1 + (source.well?.satellites.reduce((s, n) => s + n.count, 0) ?? 0) : source?.kind === 'node' && r.rate > 1e-12 ? r.installedMachines ?? source.count : 0);
  }, 0);
  const sinkPower = catalog.buildings.find(b => b.id === 'awesome-sink')?.power ?? 30;
  const sinks = sinkPower > 0 ? Math.round(result.sinkPower / sinkPower)
    : Math.ceil(result.surplus.reduce((sum, r) => sum + r.rate, 0) / (catalog.belts.find(b => b.id === plan.settings.beltId)?.rate ?? 1) - 1e-7);
  return { power: result.power, installedPower: result.installedPower,
    productionIdlePower: buildConstruction(catalog, plan, result).productionIdlePower,
    resourceCost: result.resources.reduce((sum, r) => sum + r.rate * (plan.settings.resourceWeights[r.itemId] ?? 1), 0),
    distinctRecipes: buildComplexity(plan, result).distinctRecipes,
    physical: { production, extraction, sinks: Math.max(0, sinks), total: production + extraction + Math.max(0, sinks) } };
}
function compare(before: Result, after: Result, a: Summary, b: Summary): Comparison {
  const flows = (left: { id: string; itemId: string; rate: number }[], right: { id: string; itemId: string; rate: number }[]): FlowDelta[] =>
    [...new Set([...left, ...right].map(r => r.id))].map(id => ({ id, itemId: [...left, ...right].find(r => r.id === id)!.itemId, ...delta(left.find(r => r.id === id)?.rate ?? 0, right.find(r => r.id === id)?.rate ?? 0) }));
  const recipes = [...new Set([...before.steps, ...after.steps].map(r => r.recipeId))].map(id => {
    const total = (r: Result, key: 'cycles' | 'installedMachines') => r.steps.filter(s => s.recipeId === id).reduce((sum, s) => sum + s[key], 0);
    return { id, cycles: delta(total(before, 'cycles'), total(after, 'cycles')), machines: delta(total(before, 'installedMachines'), total(after, 'installedMachines')) };
  }).filter(r => differs(r.cycles.before, r.cycles.after) || r.machines.delta !== 0);
  return { power: delta(a.power, b.power), installedPower: delta(a.installedPower, b.installedPower), resourceCost: delta(a.resourceCost, b.resourceCost),
    distinctRecipes: delta(a.distinctRecipes, b.distinctRecipes),
    productionIdlePower: delta(a.productionIdlePower, b.productionIdlePower),
    physical: { production: delta(a.physical.production, b.physical.production), extraction: delta(a.physical.extraction, b.physical.extraction), sinks: delta(a.physical.sinks, b.physical.sinks), total: delta(a.physical.total, b.physical.total) },
    outputs: flows(before.products.map(r => ({ ...r, id: r.itemId })), after.products.map(r => ({ ...r, id: r.itemId }))),
    sources: flows(before.resources.map(r => ({ ...r, id: r.sourceId })), after.resources.map(r => ({ ...r, id: r.sourceId }))), recipes };
}
function benefit(plan: Plan, baseline: Result, result: Result, comparison: Comparison | null): Benefit {
  if (baseline.status === 'infeasible' && hasSolution(result)) return 'feasibility';
  if (baseline.status === 'infeasible' && result.status === 'infeasible') {
    const a = baseline.feasibleAlternative?.fraction, b = result.feasibleAlternative?.fraction;
    return a != null && b != null ? b > a && differs(a, b) ? 'reachable-output' : 'none' : 'unknown';
  }
  if (!comparison) return 'unknown';
  if (plan.mode === 'maximize') {
    const changes = plan.targets.map(t => comparison.outputs.find(r => r.id === t.itemId)!);
    if (plan.policy === 'weighted') {
      const maxWeight = Math.max(...plan.targets.map(t => t.weight / t.scale));
      const score = (key: 'before' | 'after') => changes.reduce((sum, r, i) => sum + r[key] * (plan.targets[i].weight / plan.targets[i].scale / maxWeight), 0);
      const a = score('before'), b = score('after');
      if (differs(a, b)) return b > a ? 'output' : 'none';
    } else {
      const changed = changes.find(r => differs(r.before, r.after));
      if (changed) return changed.delta > 0 ? 'output' : 'none';
    }
  }
  const changed = costOrder(plan, comparison).find(r => differs(r.before, r.after));
  return changed && changed.delta < 0 ? 'cost' : 'none';
}
/** Cost deltas in the plan's own objective order, so a benefit always means the solver's next criterion improved. */
function costOrder(plan: Plan, comparison: Comparison): Delta[] {
  const { power, resourceCost } = comparison, machines = comparison.physical.total;
  if (plan.settings.objective === 'smooth-power') {
    if (plan.settings.recipesFirst) return [comparison.distinctRecipes, machines, power, resourceCost];
    if (plan.settings.resourcesFirst) return [resourceCost, machines, power];
    if (plan.settings.smoothPowerExtraMachines !== undefined) return [power, resourceCost, machines];
    return [machines, power, resourceCost];
  }
  return plan.settings.objective === 'power' ? [power, resourceCost, machines]
    : plan.settings.objective === 'resources' ? [resourceCost, power, machines] : [machines, power, resourceCost];
}
const benefitRank: Record<Benefit, number> = { feasibility: 0, 'reachable-output': 1, output: 2, cost: 3, none: 4, unknown: 5 };
/** Best first: benefit class, then output gain, then costs in objective order; unknown results stay last. */
function rankVariants(plan: Plan, variants: AnalysisVariant[]) {
  const gain = (v: AnalysisVariant) => v.comparison ? plan.targets.reduce((sum, t) => sum + (v.comparison!.outputs.find(o => o.id === t.itemId)?.delta ?? 0) * t.weight / t.scale, 0) : 0;
  return [...variants].sort((a, b) => {
    if (benefitRank[a.benefit] !== benefitRank[b.benefit]) return benefitRank[a.benefit] - benefitRank[b.benefit];
    if (differs(gain(a), gain(b))) return gain(b) - gain(a);
    if (!a.comparison || !b.comparison) return a.comparison ? -1 : b.comparison ? 1 : 0;
    const left = costOrder(plan, a.comparison), right = costOrder(plan, b.comparison);
    const index = left.findIndex((d, i) => differs(d.delta, right[i].delta));
    return index < 0 ? 0 : left[index].delta - right[index].delta;
  });
}

/** Full independent solves; one shared deadline and a per-solve allowance leave room for other probes. */
export function analyze(catalog: Catalog, input: Plan, highs: Parameters<typeof solve>[2], request: AnalysisRequest, deadline = performance.now() + 20000): AnalysisReport {
  const plan = applyBatch(structuredClone(input));
  const run = (variant: Plan) => performance.now() >= deadline ? emptyResult('timeout', msg('analysis.timeBudgetExhausted'))
    : solve(catalog, variant, highs, Math.min(deadline, performance.now() + 5000));
  const baseline = run(plan);
  const baselineSummary = hasSolution(baseline) ? summarizeResult(catalog, plan, baseline) : null;
  const report: AnalysisReport = { kind: request.kind, baseline, baselineSummary, variants: [],
    noProductionPath: plan.mode === 'maximize' && baseline.status === 'optimal' && baseline.objectiveValue <= 0 && baseline.products.every(p => p.rate === 0),
    complete: !['timeout', 'error'].includes(baseline.status), omittedCandidates: 0, notes: [] };
  const add = (id: string, label: Message, variant: Plan, candidateIds: string[] = []) => {
    const result = run(variant), summary = hasSolution(result) ? summarizeResult(catalog, variant, result) : null;
    const comparison = baselineSummary && summary ? compare(baseline, result, baselineSummary, summary) : null;
    report.variants.push({ id, label, candidateIds, result, summary, comparison, benefit: benefit(plan, baseline, result, comparison) });
    if (['timeout', 'error'].includes(result.status)) report.complete = false;
  };
  if (request.kind === 'residues') {
    report.residues = compareResidueRoutes(catalog, input, request, baseline, run, deadline);
    report.complete &&= report.residues.complete;
  } else if (request.kind === 'expansion') {
    for (const [expansion, label] of [['keep', 'analysis.expansionKeep'], ['add', 'analysis.expansionAdd'], ['rebuild', 'analysis.expansionRebuild']] as const) add(expansion, msg(label), { ...structuredClone(plan), expansion });
    report.notes.push(msg('analysis.noteExpansion'));
  } else if (request.kind === 'amplifiers') {
    add('no-amplifiers', msg('analysis.withoutAmplifiers'), withoutAmplifiers(plan));
  } else if (request.kind === 'objectives') {
    for (const objective of ['power', 'smooth-power', 'resources', 'buildings'] as const) add(objective, objectiveLabels[objective], { ...structuredClone(plan), settings: { ...structuredClone(plan.settings), objective } });
    report.notes.push(msg('analysis.noteObjectives'));
  } else if (request.kind === 'alternates') {
    const { ids, omitted } = request.candidates ?? alternateCandidates(catalog, plan, baseline);
    if (baseline.status === 'timeout' || baseline.status === 'error') {
      report.omittedCandidates = ids.length + omitted;
      report.notes = baseline.status === 'timeout' ? [msg('analysis.noteAlternatesTooLarge')] : [msg('analysis.noteAlternatesFailed'), baseline.message];
      return report;
    }
    report.omittedCandidates = omitted;
    for (const id of ids) {
      const variant = structuredClone(plan);
      variant.settings.enabledRecipeIds = [...variant.settings.enabledRecipeIds, id];
      add(id, msg('analysis.alternate', { recipe: { ref: 'recipe', id } }), variant, [id]);
    }
    report.variants = rankVariants(plan, report.variants);
    report.notes.push(msg('analysis.noteAlternates'));
    if (!ids.length) report.notes.push(msg('analysis.noteNoAlternates'));
    if (omitted) report.notes.push(msg('analysis.noteAlternatesOmitted', { checked: ids.length, omitted }));
  } else if (request.kind === 'recipes') {
    const ids = [...new Set(request.recipeIds)];
    if (!ids.length || ids.some(id => !catalog.recipes.some(r => r.id === id))) throw new DomainError('analysis.recipesMissing');
    const selected = ids.slice(0, 12); report.omittedCandidates = ids.length - selected.length;
    const toggle = (recipeIds: string[]) => {
      const variant = structuredClone(plan), enabled = new Set(variant.settings.enabledRecipeIds);
      for (const id of recipeIds) { if (enabled.has(id)) enabled.delete(id); else enabled.add(id); }
      variant.settings.enabledRecipeIds = [...enabled]; return variant;
    };
    const label = (id: string) => msg(plan.settings.enabledRecipeIds.includes(id) ? 'analysis.toggleDisable' : 'analysis.toggleEnable', { recipe: { ref: 'recipe', id } });
    for (const id of selected) add(id, label(id), toggle([id]), [id]);
    if (selected.length > 1) add('joint', joint(selected.map(label)), toggle(selected), selected);
    report.notes.push(msg('analysis.noteRecipes'));
  } else {
    const candidates = constraintCandidates(catalog, plan);
    const ids = [...new Set(request.candidateIds ?? candidates.slice(0, 8).map(c => c.id))];
    if (ids.some(id => !candidates.some(c => c.id === id))) throw new DomainError('analysis.constraintsChanged');
    const selected = ids.slice(0, 12).map(id => candidates.find(c => c.id === id)!);
    report.omittedCandidates = candidates.length - selected.length;
    for (const candidate of selected) add(candidate.id, candidate.label, applyChanges(plan, [candidate.change]), [candidate.id]);
    if (selected.length > 1) add('joint', joint(selected.map(c => c.label)), applyChanges(plan, selected.map(c => c.change)), selected.map(c => c.id));
    report.notes.push(msg('analysis.noteConstraints'));
    if (report.omittedCandidates) report.notes.push(msg('analysis.noteOtherChecksSkipped', { count: report.omittedCandidates }));
  }
  if (!report.complete) report.notes.push(msg('analysis.notePartial'));
  return report;
}
