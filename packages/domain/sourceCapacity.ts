import type { Catalog, Plan, Source } from './types';
import { extractorDisabled } from './extractors';
import { wellConfiguration } from './production';
import { errorString, msg, type Message } from './messages';

export function sourceCapacity(catalog: Catalog, plan: Plan, source: Source): { limit: number | null; explanation: Message } {
  const reserve = source.reserve ?? 0;
  if (source.kind === 'flow') return { limit: source.limit === null ? null : Math.max(0, source.limit - reserve), explanation: msg('sourceCapacity.flow', { reserve, ...(source.importPower == null ? {} : { importPower: source.importPower }) }) };
  if (source.kind === 'well') {
    if (plan.world && !plan.world.unlockedMilestoneIds.includes('p2:resource-wells')) return { limit: 0, explanation: msg('sourceCapacity.wellsLocked') };
    if (extractorDisabled(plan.settings, source)) return { limit: 0, explanation: msg('sourceCapacity.wellDisabled') };
    try { const worldPipe = plan.world && catalog.pipes.find(p => p.id === plan.world!.pipeId); const localPipe = catalog.pipes.find(p => p.id === plan.settings.pipeId); const effective = worldPipe && localPipe && worldPipe.rate < localPipe.rate ? { ...plan, settings: { ...plan.settings, pipeId: worldPipe.id } } : plan; const well = wellConfiguration(catalog, effective, source); return { limit: Math.max(0, Math.min(source.limit ?? well.capacity, well.capacity) - reserve), explanation: msg('sourceCapacity.well', { count: well.count, power: well.power, reserve }) }; } catch (error) { return { limit: 0, explanation: errorString(error) }; }
  }
  if (plan.world && !plan.world.unlockedBuildingIds.includes(source.minerId)) return { limit: 0, explanation: msg('sourceCapacity.minerLocked') };
  if (extractorDisabled(plan.settings, source)) return { limit: 0, explanation: msg('sourceCapacity.minerDisabled') };
  const miner = catalog.miners.find(m => m.id === source.minerId);
  const item = catalog.items.find(i => i.id === source.itemId);
  const transports = item?.fluid ? catalog.pipes : catalog.belts;
  const local = transports.find(t => t.id === (item?.fluid ? plan.settings.pipeId : plan.settings.beltId));
  const world = plan.world && transports.find(t => t.id === (item?.fluid ? plan.world!.pipeId : plan.world!.beltId));
  const transport = world && local && world.rate < local.rate ? world : local;
  if (!miner || !transport) return { limit: 0, explanation: msg('sourceCapacity.missing') };
  const nominal = miner.rate * source.purity * source.clock / 100;
  const capacity = Math.min(nominal, transport.rate) * source.count;
  const limit = source.limit === null ? capacity : Math.min(source.limit, capacity);
  return { limit: Math.max(0, limit - reserve), explanation: msg('sourceCapacity.node', {
    miner: { ref: 'miner', id: miner.id }, minerRate: miner.rate, purity: source.purity, clock: source.clock, nominal,
    transport: { ref: item?.fluid ? 'pipe' : 'belt', id: transport.id }, transportRate: transport.rate, count: source.count,
    ...(source.limit === null ? {} : { limit: source.limit }),
  }) };
}
