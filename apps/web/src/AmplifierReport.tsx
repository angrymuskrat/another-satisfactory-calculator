import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Messages } from './i18n';
import type { Catalog, Plan, Result } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import { usesPareto } from '../../../packages/domain/searchDuration';
import type { ConstructionGroup } from '../../../packages/domain/construction';
import { amplifierPlacement, amplifierRemainder, type AmplifierRemainder } from '../../../packages/domain/amplifierPlacement';
import { amplifierComparisonRows, amplifierDifference, type AmplifierDeltaRow } from './amplifierComparison';
import { format, unit } from './controls';
import { useAnalysis } from './useAnalysis';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { statusText } from './statusText';

type Solved = Result & { status: 'optimal' | 'approximate' };
type Props = { catalog: Catalog; plan: Plan; result: Solved; production: readonly ConstructionGroup[] | null; stale: boolean; edited?: boolean };

const remainderText = (remainder: Exclude<AmplifierRemainder, { kind: 'none' }>, used: number, text: Messages['results']['amplifiers']) =>
  (used ? text.left(remainder.left) : text.nonePlaced) + (remainder.kind === 'variant' ? '' : ' ' + text.reasons[remainder.kind]);

/**
 * `production === null` — отчёт без модели строительства или с нулевым выпуском: остаётся только итог.
 * Сравнение пересчитывает `plan` заново, поэтому не предлагается, когда показанные числа уже не его расчёт:
 * отчёт устарел, число машин изменено вручную или план решается поиском Парето.
 */
export function AmplifierReport({ catalog, plan, result, production, stale, edited = false }: Props) {
  const t = useT();
  const text = t.results.amplifiers;
  const heading = useId();
  const used = result.somersloops ?? 0, budget = plan.somersloopBudget ?? 0;
  if (!budget && !used) return null;
  const rows = production ? amplifierPlacement(production) : [];
  const remainder = amplifierRemainder(plan, result, edited);
  const building = (id: string) => gameName('building', id, catalog.buildings.find(b => b.id === id)?.name ?? id);
  return <section className="panel amplifier-report" aria-labelledby={heading}>
    <div className="section-heading"><h3 id={heading}>{text.title}</h3><span className={'status-badge ' + result.status}><span />{statusText(result, t).title}</span></div>
    <p className="amp-total"><span className="board-number">{used} <small>{text.inUse(budget)}</small></span></p>
    {!!rows.length && <div className="table-scroll"><table className="amp-table">
      <thead><tr><th scope="col">{text.recipe}</th><th scope="col" className="num">{text.machines}</th><th scope="col" className="num">{text.perMachine}</th><th scope="col" className="num">{text.total}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><th scope="row"><span>{renderMessage(row.name, t)}</span><small>{building(row.buildingId)}</small></th><td className="num">{row.count}</td><td className="num">{row.perMachine}</td><td className="num">{row.total}</td></tr>)}</tbody>
    </table></div>}
    {production && remainder.kind !== 'none' && <p className="amp-rest">{remainderText(remainder, used, text)}</p>}
    {production && !stale && !edited && !usesPareto(plan) && used > 0 && <AmplifierComparison catalog={catalog} plan={plan} />}
  </section>;
}

function AmplifierComparison({ catalog, plan }: { catalog: Catalog; plan: Plan }) {
  const t = useT();
  const text = t.results.amplifiers;
  const analysis = useAnalysis(catalog, plan, 'amplifiers');
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // The run can end by itself while the focus is on "Cancel"; removing that button drops the focus to the page.
  const cancelHadFocus = cancel.current !== null && document.activeElement === cancel.current;
  useLayoutEffect(() => { if (cancelHadFocus && document.activeElement === document.body) toggle.current?.focus({ preventScroll: true }); });
  const active = open && !analysis.error;
  const report = active ? analysis.report : null;
  const variant = report?.variants[0];
  const table = report ? amplifierComparisonRows(report) : null;
  const close = () => { if (analysis.running) analysis.cancel(); setOpen(false); toggle.current?.focus(); };
  const start = () => { setOpen(true); analysis.calculate({ kind: 'amplifiers' }); };
  const unsolved = report && (!hasSolution(report.baseline) ? report.baseline : variant && !hasSolution(variant.result) ? variant.result : null);
  const failure = unsolved && (unsolved === report.baseline ? text.baselineUnsolved(statusText(unsolved, t).title)
    : unsolved.status === 'infeasible' ? text.infeasibleWithout : text.variantUnsolved(statusText(unsolved, t).title));
  const dismiss = () => { setOpen(false); toggle.current?.focus(); };
  const sameOrder = !!plan.batch || plan.mode === 'target';
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const label = (row: AmplifierDeltaRow) => {
    if (row.id === 'machines') return text.rowMachines;
    if (row.id === 'extraction') return text.rowExtraction;
    if (row.id === 'sinks') return text.rowSinks;
    if (row.id === 'power') return text.rowPower;
    if (row.id === 'peak') return text.rowPeak;
    const name = gameName('item', row.itemId!, item(row.itemId!)?.name ?? row.itemId!);
    return row.id.startsWith('out:') ? text.rowOutput(name, unit(item(row.itemId!))) : text.rowItem(name, unit(item(row.itemId!)));
  };
  const difference = (row: AmplifierDeltaRow) => {
    const change = amplifierDifference(row, format);
    return change.kind === 'same' ? text.same : text[change.kind](change.amount);
  };
  return <>
    <div className="amp-actions"><button type="button" ref={toggle} className={active ? 'text-button' : 'secondary-button'}
      onClick={active ? close : start}>{active ? text.hide : text.compare}</button></div>
    <p className="sr-only" role="status">{!active ? '' : analysis.running ? text.running : failure ?? (table ? text.done : '')}</p>
    {active && analysis.running && <p className="amp-rest">{text.running}{' '}<button type="button" ref={cancel} className="text-button" onClick={close}>{text.cancel}</button></p>}
    {open && analysis.error && <p role="alert">{analysis.error}{' '}<button type="button" className="text-button" onClick={dismiss}>{text.dismiss}</button></p>}
    {report && variant && (failure ? <p>{failure}</p> : table && <>
      <p>{text.verdict(sameOrder, report.baseline.status === 'approximate', variant.result.status === 'approximate')}{' '}{text.differenceHint}</p>
      <div className="table-scroll"><table className="amp-table">
        <thead><tr><th scope="col">{text.measure}</th><th scope="col" className="num">{text.withAmplifiers}</th><th scope="col" className="num">{text.without}</th><th scope="col" className="num">{text.difference}</th></tr></thead>
        <tbody>{table.map(row => <tr key={row.id}><th scope="row">{label(row)}</th><td className="num">{format(row.withAmplifiers)}</td><td className="num">{format(row.without)}</td><td className="num diff">{difference(row)}</td></tr>)}</tbody>
      </table></div>
    </>)}
  </>;
}
