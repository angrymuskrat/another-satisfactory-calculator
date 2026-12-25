import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { buildConstruction, type ConstructionModel } from '../../../packages/domain/construction';
import { builtCount } from '../../../packages/domain/constructionProgress';
import { buildingName } from '../../../packages/domain/schematic';
import type { Catalog, ProductionVariant } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import { unit } from './controls';
import { displayMetric, displayNumber } from './displayNumber';
import { FieldHelp } from './FieldHelp';
import { gameName } from './i18n/gameNames';
import { useT } from './i18n';
import { renderMessage } from './i18n/renderMessage';
import { useConstructionMarks } from './useConstructionMarks';
import { editedModel } from './MachineMultiple';
import { compareVariants, rowPrecision, type BuiltMachines, type ComparisonCell, type ComparisonGroup, type ComparisonRow } from './variantComparison';

interface Props {
  catalog: Catalog;
  variants: ProductionVariant[];
  selectedId?: string;
  stale: boolean;
  scope?: string;
  head: (variant: ProductionVariant) => ReactNode;
  onChoose: (variant: ProductionVariant) => void;
}

const COLLAPSIBLE: ComparisonGroup[] = ['outputs', 'cost', 'logistics', 'rebuild'];
const EQUAL_GROUP = 'equal';
const OPEN_BY_DEFAULT: readonly string[] = ['outputs'];

function selectedModel(catalog: Catalog, variant: ProductionVariant | undefined) {
  if (!variant || !hasSolution(variant.result)) return null;
  try { return buildConstruction(catalog, variant.plan, variant.result); } catch { return null; }
}

function MarkedTable({ catalog, variant, model, scope, children }: { catalog: Catalog; variant: ProductionVariant; model: ConstructionModel; scope?: string; children: (built: BuiltMachines[] | undefined) => ReactNode }) {
  const marks = useConstructionMarks(model, scope);
  const built = useMemo(() => {
    const folded = new Map<string, BuiltMachines>();
    const { model: shown } = editedModel(catalog, variant.plan, model, variant.result, marks.multiples);
    for (const group of [...shown.production, ...shown.extraction, ...shown.sinks]) {
      const count = builtCount(marks.built, [{ id: group.id, first: 0, count: group.count }]);
      if (!count) continue;
      const key = JSON.stringify([group.buildingId, group.recipeId ?? null]);
      const entry = folded.get(key) ?? { buildingId: group.buildingId, recipeId: group.recipeId, count: 0 };
      entry.count += count;
      folded.set(key, entry);
    }
    return folded.size ? [...folded.values()] : undefined;
  }, [catalog, variant, model, marks.built, marks.multiples]);
  return <>{children(built)}</>;
}

export function VariantTable(props: Props) {
  const { catalog, variants, selectedId, scope } = props;
  const base = variants.find(v => v.id === selectedId && hasSolution(v.result)) ?? variants.find(v => hasSolution(v.result));
  const model = useMemo(() => selectedModel(catalog, base), [catalog, base]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(OPEN_BY_DEFAULT));
  const toggle = (key: string) => setOpen(current => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });
  if (!base) return null;
  const baseId = base.id;
  return model
    ? <MarkedTable key={`${model.fingerprint}${scope ?? ''}`} catalog={catalog} variant={base} model={model} scope={scope}>{built => <Table {...props} baseId={baseId} built={built} open={open} toggle={toggle} />}</MarkedTable>
    : <Table {...props} baseId={baseId} built={undefined} open={open} toggle={toggle} />;
}

function Table({ catalog, variants, stale, head, onChoose, baseId, built, open, toggle }: Props & { baseId: string; built: BuiltMachines[] | undefined; open: ReadonlySet<string>; toggle: (key: string) => void }) {
  const t = useT();
  const text = t.productionVariants;
  const comparison = useMemo(() => compareVariants(catalog, variants, baseId, built), [catalog, variants, baseId, built]);
  const item = (itemId: string) => gameName('item', itemId, catalog.items.find(i => i.id === itemId)?.name ?? itemId);
  const itemOf = (itemId?: string) => catalog.items.find(i => i.id === itemId);
  const label = (row: ComparisonRow) => {
    if (row.key === 'buildings') return text.tableBuildings;
    if (row.buildingId) { const name = buildingName(catalog, row.buildingId); return name ? renderMessage(name, t) : row.buildingId; }
    if (row.key.startsWith('raw:')) return text.tableRaw(item(row.itemId!));
    if (row.itemId) return item(row.itemId);
    const labels: Record<string, string> = { recipes: text.rows.recipes, power: text.rows.power, peak: text.rows.peak, weighted: text.rows.weighted,
      belts: text.tableBelts, splitters: text.tableSplitters, mergers: text.tableMergers, rebuild: text.tableRebuild };
    return labels[row.key] ?? row.key;
  };
  const formatted = (row: ComparisonRow, value: number) => {
    if (rowPrecision(row.key) === 'metric') return text.mwValue(displayMetric(value));
    const number = displayNumber(value);
    if (row.key === 'weighted') return `${number}${text.weightedSuffix}`;
    if (row.key.startsWith('raw:') || row.key.startsWith('output:')) return `${number} ${unit(itemOf(row.itemId))}`;
    if (row.group === 'cost') return number;
    return `${number}${text.piecesSuffix}`;
  };
  const signed = (row: ComparisonRow, delta: number) => `${delta > 0 ? '+' : '−'}${(rowPrecision(row.key) === 'metric' ? displayMetric : displayNumber)(Math.abs(delta))}`;
  const cell = (row: ComparisonRow, c: ComparisonCell, index: number) => {
    if (c.value === null) return <td key={index} className="variant-no-data">{text.tableNoData}</td>;
    const share = row.limitShare?.[index];
    return <td key={index} className={c.best ? 'is-best' : undefined}>
      <span className="variant-value">{formatted(row, c.value)}</span>
      {c.best && <small className="variant-best">{text.tableBest}</small>}
      {c.partial && <small>{text.tablePartial}</small>}
      {share != null && <small>{text.tableLimitShare(`${displayNumber(share * 100)}%`)}</small>}
      {!!c.delta && <small>{text.tableVersus(signed(row, c.delta))}</small>}
    </td>;
  };
  const columns = variants.length + 1;
  const names = (ids: string[]) => ids.map(recipeId => gameName('recipe', recipeId, catalog.recipes.find(r => r.id === recipeId)?.name ?? recipeId)).join(', ');
  const expander = (row: ComparisonRow, expandable: boolean, shown: boolean) => {
    return <th scope="row">{expandable
      ? <button type="button" className="variant-toggle" aria-expanded={shown} onClick={() => toggle(row.key)}>{shown ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}{label(row)}</button>
      : <>{label(row)}{row.key === 'weighted' && <FieldHelp label={text.rows.weighted}><p>{text.tableWeightedHelp}</p></FieldHelp>}</>}</th>;
  };
  const renderRow = (row: ComparisonRow): ReactNode => {
    const hasChildren = !!row.children?.length, hasRecipes = row.key === 'recipes' && (row.added?.some(l => l.length) || row.removed?.some(l => l.length));
    const shown = open.has(row.key);
    return <Fragment key={row.key}>
      <tr>{expander(row, hasChildren || !!hasRecipes, shown)}{row.cells.map((c, index) => cell(row, c, index))}</tr>
      {shown && hasChildren && row.children!.map(child => <tr key={child.key} className="variant-child"><th scope="row">{label(child)}</th>{child.cells.map((c, index) => cell(child, c, index))}</tr>)}
      {shown && hasRecipes && <tr className="variant-child"><th scope="row">{text.tableAdded} / {text.tableRemoved}</th>{variants.map((v, index) => <td key={v.id}>
        {v.id === baseId || !row.added![index] ? '' : <>{row.added![index].length > 0 && <small>+ {names(row.added![index])}</small>}{row.removed![index].length > 0 && <small>− {names(row.removed![index])}</small>}{!row.added![index].length && !row.removed![index].length && <small>{text.tableNoRecipeChange}</small>}</>}
      </td>)}</tr>}
    </Fragment>;
  };
  const section = (key: string, title: string, rows: ComparisonRow[]) => {
    if (!rows.length) return null;
    const shown = open.has(key);
    return <Fragment key={key}>
      <tr className="variant-group"><th scope="row" colSpan={columns}><button type="button" className="variant-toggle" aria-expanded={shown} onClick={() => toggle(key)}>{shown ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}{title}</button></th></tr>
      {shown && rows.map(renderRow)}
    </Fragment>;
  };
  const equalRows = comparison.rows.filter(row => row.equal);
  const different = comparison.rows.filter(row => !row.equal);
  const groupTitle: Record<string, string> = { outputs: text.tableGroupOutputs, cost: text.tableGroupCost, logistics: text.tableGroupLogistics, rebuild: text.tableGroupRebuild };
  return <div className="variant-table-scroll" tabIndex={0} role="region" aria-label={text.tableLabel}>
    <table className="variant-table">
      <thead><tr>
        <th scope="col">{text.tableMetric}</th>
        {variants.map(v => <th scope="col" key={v.id} className="variant-head">
          {head(v)}
          {v.id === baseId && <small className="variant-base">{text.tableSelected}</small>}
          {hasSolution(v.result) && <button type="button" className="secondary-button variant-choose" disabled={stale} onClick={() => onChoose(v)}>{text.useVariant}</button>}
        </th>)}
      </tr></thead>
      <tbody>
        {different.filter(row => row.group === 'key').map(renderRow)}
        {COLLAPSIBLE.map(group => section(group, groupTitle[group], different.filter(row => row.group === group)))}
        {section(EQUAL_GROUP, text.tableEqual(equalRows.length), equalRows)}
      </tbody>
    </table>
  </div>;
}
