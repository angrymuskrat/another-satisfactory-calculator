import { buildComplexity } from '../../../packages/domain/complexity';
import { buildConstruction, type ConstructionModel } from '../../../packages/domain/construction';
import { buildingSummary } from '../../../packages/domain/buildingSummary';
import type { Catalog, Plan, ProductionVariant, Result } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import { usedResources } from './resultResources';
import { displayMetric, displayNumber, roundDisplay, roundMetric } from './displayNumber';

export type ComparisonGroup = 'key' | 'outputs' | 'cost' | 'logistics' | 'rebuild';
export interface ComparisonCell { value: number | null; best: boolean; delta: number | null; partial?: boolean }
export interface ComparisonRow {
  key: string; group: ComparisonGroup; itemId?: string; buildingId?: string;
  cells: ComparisonCell[]; equal: boolean;
  limitShare?: (number | null)[];
  added?: string[][]; removed?: string[][];
  children?: ComparisonRow[];
}
export interface VariantComparison { variantIds: string[]; baseId: string; rows: ComparisonRow[] }
export interface BuiltMachines { buildingId: string; recipeId?: string; count: number }

export const weightedResources = (plan: Plan, result: Result) => result.resources.reduce((sum, r) => sum + r.rate * (plan.settings.resourceWeights[r.itemId] ?? 1), 0);

interface Facts {
  result: Result | null;
  model: ConstructionModel | null;
  recipeIds: string[];
  weighted: number | null;
  distinctRecipes: number | null;
}

const attempt = <T>(compute: () => T): T | null => { try { return compute(); } catch { return null; } };
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
/** How the table shows a row: cells with the same text are equal, and the difference is taken between shown values. */
export type Precision = 'number' | 'metric';
export const rowPrecision = (key: string): Precision => key === 'power' || key === 'peak' ? 'metric' : 'number';
const SHOWN: Record<Precision, { text: (value: number) => string; round: (value: number) => number }> = {
  number: { text: displayNumber, round: roundDisplay },
  metric: { text: displayMetric, round: roundMetric },
};
const machineKey = (buildingId: string, recipeId?: string) => `${buildingId}\u0000${recipeId ?? ''}`;

function facts(catalog: Catalog, variant: ProductionVariant): Facts {
  if (!hasSolution(variant.result)) return { result: null, model: null, recipeIds: [], weighted: null, distinctRecipes: null };
  const { plan, result } = variant;
  const model = attempt(() => buildConstruction(catalog, plan, result));
  if (!model) return { result: null, model: null, recipeIds: [], weighted: null, distinctRecipes: null };
  return {
    result,
    model,
    recipeIds: [...new Set(result.steps.filter(step => step.cycles > 0).map(step => step.recipeId))],
    weighted: weightedResources(plan, result),
    distinctRecipes: attempt(() => buildComplexity(plan, result).distinctRecipes),
  };
}

function mark(values: (number | null)[], baseIndex: number, higherIsBetter: boolean, precision: Precision): Pick<ComparisonRow, 'cells' | 'equal'> {
  const { text, round } = SHOWN[precision];
  const same = (a: number, b: number) => text(a) === text(b);
  const known = values.filter((value): value is number => value !== null);
  const equal = known.length > 1 && known.every(value => same(value, known[0]));
  const target = known.length > 1 && !equal ? (higherIsBetter ? Math.max(...known) : Math.min(...known)) : null;
  const base = values[baseIndex];
  return { equal, cells: values.map((value, index) => ({
    value, best: target !== null && value !== null && same(value, target),
    delta: index === baseIndex || value === null || base === null || same(value, base) ? null : round(value) - round(base),
  })) };
}

const modelGroups = (model: ConstructionModel) => [...model.production, ...model.extraction, ...model.sinks];
const orderedUnion = (lists: string[][]) => [...new Set(lists.flat())];

export function compareVariants(catalog: Catalog, variants: ProductionVariant[], baseId: string, built?: BuiltMachines[]): VariantComparison {
  const data = variants.map(variant => facts(catalog, variant));
  const baseIndex = Math.max(0, variants.findIndex(variant => variant.id === baseId));
  const row = (key: string, group: ComparisonGroup, values: (number | null)[], higherIsBetter = false, extra: Partial<ComparisonRow> = {}): ComparisonRow =>
    ({ key, group, ...mark(values, baseIndex, higherIsBetter, rowPrecision(key)), ...extra });
  const modelValue = (read: (model: ConstructionModel) => number) => data.map(d => d.model ? read(d.model) : null);

  const buildingRows = (() => {
    const summaries = data.map(d => d.model ? buildingSummary(d.model, {}) : null);
    const buildingIds = orderedUnion(summaries.map(rows => rows?.map(r => r.buildingId) ?? []));
    return row('buildings', 'key', modelValue(model => model.materials.totalMachines), false, {
      children: buildingIds.map(buildingId => row(`building:${buildingId}`, 'key', summaries.map(rows => rows ? sum(rows.filter(r => r.buildingId === buildingId).map(r => r.count)) : null), false, { buildingId })),
    });
  })();

  const recipeIds = data.map(d => d.recipeIds), baseRecipes = new Set(recipeIds[baseIndex]);
  const recipes = row('recipes', 'key', data.map(d => d.distinctRecipes), false, {
    added: recipeIds.map((ids, index) => index === baseIndex || !data[index].result ? [] : ids.filter(id => !baseRecipes.has(id))),
    removed: recipeIds.map((ids, index) => index === baseIndex || !data[index].result ? [] : [...baseRecipes].filter(id => !ids.includes(id))),
  });

  const usage = data.map((d, index) => d.result ? usedResources(variants[index].plan, d.result.resources) : null);
  const rawItems = orderedUnion(usage.map(list => list?.map(r => r.itemId) ?? []));
  const raw = rawItems.map(itemId => {
    const perVariant = usage.map(list => list?.filter(r => r.itemId === itemId) ?? null);
    return row(`raw:${itemId}`, 'key', perVariant.map(list => list && sum(list.map(r => r.rate))), false, {
      itemId,
      limitShare: perVariant.map(list => list && list.length && list.every(r => r.limit !== null) && sum(list.map(r => r.limit!)) > 0 ? sum(list.map(r => r.rate)) / sum(list.map(r => r.limit!)) : null),
    });
  });

  const key: ComparisonRow[] = [
    buildingRows, recipes,
    row('power', 'key', data.map(d => d.result?.power ?? null)),
    row('peak', 'key', data.map(d => d.result?.installedPower ?? null)),
    ...raw,
    row('weighted', 'key', data.map(d => d.weighted)),
  ];

  const productIds = orderedUnion(data.map(d => d.result?.products.map(p => p.itemId) ?? []));
  const outputs = productIds.map(itemId => row(`output:${itemId}`, 'outputs', data.map(d => d.result ? d.result.products.find(p => p.itemId === itemId)?.rate ?? 0 : null), true, { itemId }));

  const materialIds = orderedUnion(data.map(d => d.model?.materials.items.map(i => i.itemId) ?? []));
  const cost = materialIds.map(itemId => {
    const made = row(`material:${itemId}`, 'cost', data.map(d => d.model ? d.model.materials.items.find(i => i.itemId === itemId)?.amount ?? 0 : null), false, { itemId });
    made.cells.forEach((cell, index) => { if (data[index].model && !data[index].model!.materials.complete) cell.partial = true; });
    return made;
  });

  const solved = data.filter(d => d.result);
  const routed = solved.length > 0 && solved.every(d => d.result!.beltRouting);
  const networks = (d: Facts) => d.result?.beltRouting?.networks ?? [];
  const nodeCount = (kind: 'split' | 'merge') => data.map(d => d.result ? sum(networks(d).map(n => n.nodes.filter(node => node.kind === kind).length)) : null);
  const logistics = routed ? [
    row('belts', 'logistics', data.map(d => d.result ? sum(networks(d).map(n => n.edges.length)) : null)),
    row('splitters', 'logistics', nodeCount('split')),
    row('mergers', 'logistics', nodeCount('merge')),
  ] : [];

  const rebuild = built ? [(() => {
    const keys = built.map(b => machineKey(b.buildingId, b.recipeId));
    return row('rebuild', 'rebuild', data.map((d, variant) => {
      if (!d.model) return null;
      // The player may have built more machines here than the solver calculated; they are all in place.
      if (variant === baseIndex) return 0;
      const counts = new Map<string, number>();
      for (const group of modelGroups(d.model)) counts.set(machineKey(group.buildingId, group.recipeId), (counts.get(machineKey(group.buildingId, group.recipeId)) ?? 0) + group.count);
      return sum(built.map((b, index) => Math.max(0, b.count - (counts.get(keys[index]) ?? 0))));
    }));
  })()] : [];

  return { variantIds: variants.map(v => v.id), baseId: variants[baseIndex]?.id ?? baseId, rows: [...key, ...outputs, ...cost, ...logistics, ...rebuild] };
}
