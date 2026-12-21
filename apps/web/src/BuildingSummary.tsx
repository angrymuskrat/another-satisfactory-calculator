import { memo, useMemo } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import type { ConstructionModel } from '../../../packages/domain/construction';
import type { BuiltRanges } from '../../../packages/domain/constructionProgress';
import { buildingSummary, type BuildingSummaryRow } from '../../../packages/domain/buildingSummary';
import { buildingName } from '../../../packages/domain/schematic';
import { format, ItemIcon } from './controls';
import { displayNumber, roundClockUp } from './displayNumber';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

const SHOWN_TYPES = 5;

export const BuildingSummary = memo(function BuildingSummary({ catalog, model, built, clockLimit }: { catalog: Catalog; model: ConstructionModel; built: BuiltRanges; clockLimit: number }) {
  const t = useT();
  const text = t.buildingSummary;
  const rows = useMemo(() => buildingSummary(model, built), [model, built]);
  if (!rows.length) return null;
  const nameOf = (buildingId: string) => { const name = buildingName(catalog, buildingId); return name ? renderMessage(name, t) : buildingId; };
  const typeRow = (row: BuildingSummaryRow) => <details className="board-type" key={`${row.kind}:${row.buildingId}`}>
    <summary><ItemIcon item={catalog.buildings.find(b => b.id === row.buildingId)} size={22} /><span>{nameOf(row.buildingId)}</span>{' '}<span className="board-number">{row.built} / {row.count}</span></summary>
    <ul>{row.groups.map(group => <li key={group.id}><span>{renderMessage(group.name, t)}{!!group.somersloops && t.quickOrder.amplifiersPerMachine(group.somersloops)}</span>{' '}<span className="board-number">{text.group(group.count, displayNumber(roundClockUp(group.clock, clockLimit)))}</span></li>)}</ul>
  </details>;
  const hidden = rows.slice(SHOWN_TYPES);
  const { items, unknown, knownMachines, totalMachines } = model.materials;
  return <div className="board-panel board-types">
    <div className="board-types-head"><h3>{text.title}</h3><p className="board-more">{text.legend}</p></div>
    <div className="board-types-list">
      {rows.slice(0, SHOWN_TYPES).map(typeRow)}
      {!!hidden.length && <details className="board-types-rest"><summary>{text.moreTypes(hidden.length)}</summary><div className="board-types-list">{hidden.map(typeRow)}</div></details>}
    </div>
    <details className="board-cost"><summary><span>{text.cost}{knownMachines < totalMachines && <small>{text.costUnknown(totalMachines - knownMachines)}</small>}</span></summary>
      {!!items.length && <ul>{items.map(({ itemId, amount }) => {
        const item = catalog.items.find(i => i.id === itemId);
        return <li key={itemId}><span><ItemIcon item={item} size={18} />{gameName('item', itemId, item?.name ?? itemId)}</span>{' '}<span className="board-number">{format(amount)} {item?.fluid ? t.construction.fluidUnit : t.construction.solidUnit}</span></li>;
      })}</ul>}
      {unknown.map(entry => <p key={entry.buildingId}>{t.construction.unknownCost(nameOf(entry.buildingId), entry.count)}</p>)}
      <p>{text.costScope(knownMachines, totalMachines)} {t.construction.notIncluded}</p>
    </details>
  </div>;
});
