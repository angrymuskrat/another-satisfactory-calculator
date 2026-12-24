import type { Catalog } from '../../../packages/domain/types';
import type { ConstructionGroup, ConstructionModel } from '../../../packages/domain/construction';
import { beltGroups } from '../../../packages/domain/beltGroups';
import { gameName } from './i18n/gameNames';
import { useT } from './i18n';
import { displayNumber } from './displayNumber';
import { unit } from './controls';

export function BeltGroups({ catalog, group, transport }: { catalog: Catalog; group: ConstructionGroup; transport: ConstructionModel['transport'] }) {
  const t = useT();
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const split = beltGroups(group, id => !!item(id)?.fluid, transport);
  if (!split) return null;
  const name = (id: string) => gameName('item', id, item(id)?.name ?? id);
  const flows = (size: number, flows: ConstructionGroup['activeInputs']) => flows.filter(f => f.rate > 0)
    .map(f => `${name(f.itemId)} ${displayNumber(size * f.rate)} ${unit(item(f.itemId))}`).join(', ');
  const { limiting } = split;
  const line = transport[limiting.carrier], carrier = gameName(limiting.carrier, line.id, line.name);
  return <details className="belt-groups">
    <summary>{t.beltGroups.summary(split.sizes.reduce((total, size) => total + size.groups, 0))}</summary>
    <ul>{split.sizes.map(({ machines, groups }) => <li key={machines}>
      <strong>{t.beltGroups.groupsOf(groups, machines)}</strong>
      <span>{t.beltGroups.input}: {flows(machines, group.activeInputs) || t.beltGroups.none}</span>
      <span>{t.beltGroups.output}: {flows(machines, group.activeOutputs) || t.beltGroups.none}</span>
    </li>)}</ul>
    <p className="hint">{t.beltGroups.tightest(name(limiting.itemId), displayNumber(limiting.perMachine), displayNumber(limiting.capacity), carrier)}</p>
  </details>;
}
