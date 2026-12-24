import type { ConstructionGroup, ConstructionModel } from './construction';

export interface BeltGroups {
  sizes: { machines: number; groups: number }[];
  limiting: { itemId: string; direction: 'input' | 'output'; carrier: 'belt' | 'pipe'; perMachine: number; capacity: number };
}

export function beltGroups(
  group: Pick<ConstructionGroup, 'count' | 'activeInputs' | 'activeOutputs'>,
  isFluid: (itemId: string) => boolean,
  transport: ConstructionModel['transport'],
): BeltGroups | null {
  if (!(group.count > 0)) return null;
  let limiting: BeltGroups['limiting'] | null = null;
  let perGroup = Infinity;
  for (const [direction, flows] of [['input', group.activeInputs], ['output', group.activeOutputs]] as const) {
    for (const { itemId, rate } of flows) {
      if (!(rate > 0)) continue;
      const carrier = isFluid(itemId) ? 'pipe' : 'belt', capacity = transport[carrier].rate;
      const fits = Math.floor(capacity / rate + 1e-9);
      if (fits < perGroup) { perGroup = fits; limiting = { itemId, direction, carrier, perMachine: rate, capacity }; }
    }
  }
  if (!limiting || perGroup < 1 || group.count <= perGroup) return null;
  const groups = Math.ceil(group.count / perGroup);
  const base = Math.floor(group.count / groups), larger = group.count % groups;
  const sizes = [{ machines: base + 1, groups: larger }, { machines: base, groups: groups - larger }].filter(size => size.groups > 0);
  return { sizes, limiting };
}
