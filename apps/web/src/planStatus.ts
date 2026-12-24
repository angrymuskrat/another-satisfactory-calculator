import { batchEstimate } from '../../../packages/domain/batch';
import type { ConstructionModel } from '../../../packages/domain/construction';
import type { Plan, ProductResult, ResourceResult, Result } from '../../../packages/domain/types';
import { usedResources } from './resultResources';

export const EPSILON = 1e-6;
const FULL_SHARE = 0.98;

export interface PlanStatus {
  outputs: { itemId: string; rate: number; wanted: number | null; state: 'met' | 'short' | 'over' | 'free' }[];
  power: { average: number; peak: number; averageLimit: number | null; peakLimit: number | null; averageOver: boolean; peakOver: boolean; unknownImport: boolean };
  raw: { over: ResourceResult[]; full: ResourceResult[]; limited: number };
  surplus: ProductResult[];
  exports: ProductResult[];
  batch?: { minutes: number | null; stalled: string[] };
}

const tolerance = (value: number) => EPSILON * Math.max(1, value);

function wantedRate(plan: Plan, itemId: string): number | null {
  const target = plan.targets.find(t => t.itemId === itemId);
  if (!target) return null;
  if (plan.mode === 'target') return target.rate;
  return target.minRate ? target.minRate : null;
}

export function outputState(rate: number, wanted: number | null): PlanStatus['outputs'][number]['state'] {
  if (wanted === null) return 'free';
  if (rate < wanted - tolerance(wanted)) return 'short';
  return rate > wanted + tolerance(wanted) ? 'over' : 'met';
}

export function planStatus(plan: Plan, result: Result, model: ConstructionModel): PlanStatus {
  const settings = plan.settings;
  const averageLimit = settings.powerLimit, peakLimit = settings.peakPowerLimit ?? null;
  const limited = usedResources(plan, result.resources).filter(source => source.limit !== null);
  const estimate = batchEstimate(plan, result);
  const pending = estimate?.items.filter(item => item.remaining > 0) ?? [];
  const finite = pending.filter(item => Number.isFinite(item.minutes));
  const over = (source: ResourceResult) => source.rate > source.limit! + tolerance(source.limit!);
  return {
    outputs: result.products.map(product => { const wanted = estimate ? null : wantedRate(plan, product.itemId); return { itemId: product.itemId, rate: product.rate, wanted, state: outputState(product.rate, wanted) }; }),
    power: {
      average: model.averagePower, peak: model.peakPower, averageLimit, peakLimit,
      averageOver: averageLimit !== null && model.averagePower > averageLimit + tolerance(averageLimit),
      peakOver: peakLimit !== null && model.peakPower + (settings.powerReserve ?? 0) > peakLimit + tolerance(peakLimit),
      unknownImport: model.externalSources.some(source => source.power === null),
    },
    raw: {
      over: limited.filter(over),
      full: limited.filter(source => !over(source) && source.limit! > 0 && source.rate / source.limit! > FULL_SHARE),
      limited: limited.length,
    },
    surplus: result.surplus,
    exports: result.exports ?? [],
    ...(estimate && { batch: { minutes: finite.length ? Math.max(...finite.map(item => item.minutes)) : null, stalled: pending.filter(item => !Number.isFinite(item.minutes)).map(item => item.itemId) } }),
  };
}
