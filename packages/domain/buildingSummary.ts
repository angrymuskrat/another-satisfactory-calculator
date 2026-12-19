import type { ConstructionGroup, ConstructionModel } from './construction';
import { builtCount, type BuiltRanges } from './constructionProgress';
import { msg, type Message } from './messages';

export interface BuildingSummaryRow {
  buildingId: string;
  kind: ConstructionGroup['kind'];
  count: number;
  built: number;
  groups: { id: string; name: Message; count: number; built: number; clock: number; somersloops: number }[];
}

/** A sink group is named after its building; with one sunk item that item tells the groups apart. */
const groupName = (group: ConstructionGroup) => group.kind === 'sink' && group.averageInputs.length === 1
  ? msg('construction.name', { name: { ref: 'item', id: group.averageInputs[0].itemId } }) : group.name;

/** Every physical machine of the model by building type. `built` counts marks only, as the instruction does: `ConstructionGroup.existing` is not a mark. */
export function buildingSummary(model: ConstructionModel, built: BuiltRanges): BuildingSummaryRow[] {
  return [model.production, model.extraction, model.sinks].flatMap(section => {
    const rows = new Map<string, BuildingSummaryRow>();
    for (const group of section) {
      const row = rows.get(group.buildingId) ?? { buildingId: group.buildingId, kind: group.kind, count: 0, built: 0, groups: [] };
      const done = builtCount(built, [{ id: group.id, first: 0, count: group.count }]);
      row.count += group.count;
      row.built += done;
      row.groups.push({ id: group.id, name: groupName(group), count: group.count, built: done, clock: group.clock, somersloops: group.somersloops ?? 0 });
      rows.set(group.buildingId, row);
    }
    for (const row of rows.values()) row.groups.sort((a, b) => b.count - a.count);
    return [...rows.values()].sort((a, b) => b.count - a.count || a.buildingId.localeCompare(b.buildingId));
  });
}
