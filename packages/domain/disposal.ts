import type { Item, Plan } from './types';

export const sinkAccepts = (item: Item) => item.sinkable && !item.fluid;

export function shipmentLimit(plan: Plan, item: Item, shipment: NonNullable<Plan['exports']>[number]): number {
  return shipment.name.trim() && !(plan.settings.processFluidsOnSite && item.fluid) ? shipment.limit : 0;
}
