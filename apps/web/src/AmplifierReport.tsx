import { useId, useRef, useState } from 'react';
import type { Catalog, Plan, Result } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import type { ConstructionGroup } from '../../../packages/domain/construction';
import { amplifierPlacement, amplifierRemainder } from '../../../packages/domain/amplifierPlacement';
import { amplifierComparisonRows, type AmplifierDeltaRow } from './amplifierComparison';
import { format, unit } from './controls';
import { useAnalysis } from './useAnalysis';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { statusText } from './statusText';

type Solved = Result & { status: 'optimal' | 'approximate' };
type Props = { catalog: Catalog; plan: Plan; result: Solved; production: readonly ConstructionGroup[] | null; stale: boolean };

/** `plan` — план, по которому получен `result`; при `stale` сравнение не предлагается: второй расчёт шёл бы по другим числам. */
export function AmplifierReport({ catalog, plan, result, production, stale }: Props) {
  const t = useT();
  const text = t.results.amplifiers;
  const heading = useId();
  const used = result.somersloops ?? 0, budget = plan.somersloopBudget ?? 0;
  if (!budget && !used) return null;
  const rows = production ? amplifierPlacement(production) : [];
  const remainder = amplifierRemainder(result.status, used, budget);
  const goal = plan.mode === 'maximize' ? text.goalMaximize : text.goals[plan.settings.objective];
  const building = (id: string) => gameName('building', id, catalog.buildings.find(b => b.id === id)?.name ?? id);
  return <section className="panel amplifier-report" aria-labelledby={heading}>
    <div className="section-heading"><h3 id={heading}>{text.title}</h3><span className={'status-badge ' + result.status}><span />{statusText(result, t).title}</span></div>
    <p className="amp-total"><span className="board-number">{used} <small>{text.inUse(budget)}</small></span></p>
    {!!rows.length && <div className="table-scroll"><table className="amp-table">
      <thead><tr><th scope="col">{text.recipe}</th><th scope="col" className="num">{text.machines}</th><th scope="col" className="num">{text.perMachine}</th><th scope="col" className="num">{text.total}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><th scope="row"><span>{renderMessage(row.name, t)}</span><small>{building(row.buildingId)}</small></th><td className="num">{row.count}</td><td className="num">{row.perMachine}</td><td className="num">{row.total}</td></tr>)}</tbody>
    </table></div>}
    {remainder.kind !== 'none' && <p className="amp-rest">{remainder.kind === 'approximate' ? text.restApproximate(used, remainder.left)
      : used ? text.restOptimal(remainder.left, goal) : text.noneUseful(goal, plan.mode === 'target' && plan.settings.objective === 'power')}</p>}
    {!stale && used > 0 && <AmplifierComparison catalog={catalog} plan={plan} />}
  </section>;
}

function AmplifierComparison({ catalog, plan }: { catalog: Catalog; plan: Plan }) {
  const t = useT();
  const text = t.results.amplifiers;
  const analysis = useAnalysis(catalog, plan, 'amplifiers');
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const report = open ? analysis.report : null;
  const variant = report?.variants[0];
  const table = report ? amplifierComparisonRows(report) : null;
  const close = () => { if (analysis.running) analysis.cancel(); setOpen(false); toggle.current?.focus(); };
  const unsolved = report && (!hasSolution(report.baseline) ? report.baseline : variant && !hasSolution(variant.result) ? variant.result : null);
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const label = (row: AmplifierDeltaRow) => {
    if (row.id === 'machines') return text.rowMachines;
    if (row.id === 'power') return text.rowPower;
    if (row.id === 'peak') return text.rowPeak;
    const name = gameName('item', row.itemId!, item(row.itemId!)?.name ?? row.itemId!);
    return row.id.startsWith('out:') ? text.rowOutput(name, unit(item(row.itemId!))) : text.rowItem(name, unit(item(row.itemId!)));
  };
  const difference = (row: AmplifierDeltaRow) => {
    const amount = format(Math.abs(row.withAmplifiers - row.without));
    return amount === format(0) ? text.same : row.withAmplifiers < row.without ? text.less(amount) : text.more(amount);
  };
  return <>
    <div className="amp-actions"><button type="button" ref={toggle} className={open ? 'text-button' : 'secondary-button'} aria-expanded={open}
      onClick={() => { if (open) close(); else { setOpen(true); analysis.calculate({ kind: 'amplifiers' }); } }}>{open ? text.hide : text.compare}</button></div>
    <p className="sr-only" role="status">{!open ? '' : analysis.running ? text.running : report ? text.done : ''}</p>
    {open && analysis.running && <p className="amp-rest">{text.running}{' '}<button type="button" className="text-button" onClick={close}>{text.cancel}</button></p>}
    {open && analysis.error && <p role="alert">{analysis.error}</p>}
    {report && variant && (unsolved ? <p>{text.unsolved(unsolved === report.baseline, statusText(unsolved, t).title)}</p> : table && <>
      <p>{text.verdict(report.baseline.status === 'approximate', variant.result.status === 'approximate')}</p>
      <div className="table-scroll"><table className="amp-table">
        <thead><tr><th scope="col">{text.measure}</th><th scope="col" className="num">{text.withAmplifiers}</th><th scope="col" className="num">{text.without}</th><th scope="col" className="num">{text.difference}</th></tr></thead>
        <tbody>{table.map(row => <tr key={row.id}><th scope="row">{label(row)}</th><td className="num">{format(row.withAmplifiers)}</td><td className="num">{format(row.without)}</td><td className="num diff">{difference(row)}</td></tr>)}</tbody>
      </table></div>
    </>)}
  </>;
}
