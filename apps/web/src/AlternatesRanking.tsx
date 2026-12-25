import { useContext } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import { type AnalysisVariant, type Benefit, type Delta } from '../../../packages/solver/analysis';
import { format } from './controls';
import { AlternatesContext } from './useAlternates';
import { useT } from './i18n';
import { FieldHelp } from './FieldHelp';
import { Section } from './ResultSection';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

const signed = (value: number, digits = 2) => Math.abs(value) < 1e-6 ? '0' : `${value > 0 ? '+' : '−'}${format(Math.abs(value), digits)}`;

/** Ranks disabled alternates for the solved chain; enabling one only changes the plan's recipe list. */
export function AlternatesRanking({ catalog, plan, stale, allowedRecipeIds = plan.settings.enabledRecipeIds, onEnable }: { catalog: Catalog; plan: Plan; stale: boolean; allowedRecipeIds?: readonly string[]; onEnable?: (recipeId: string) => void }) {
  const t = useT();
  const text = t.alternatesRanking;
  const alternates = useContext(AlternatesContext);
  const count = alternates?.candidates.ids.length ?? 0;
  const report = alternates?.kind === 'ready' ? alternates.report : null;
  const running = alternates?.kind === 'running';
  const failure = alternates?.kind === 'failed' ? alternates.message : null;
  const unchecked = !!report && !report.complete && !report.variants.length;
  const notes = report?.notes.map(note => renderMessage(note, t)) ?? [];
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const outputGain = (v: AnalysisVariant) => v.comparison?.outputs.filter(o => plan.targets.some(t => t.itemId === o.itemId)) ?? [];
  const newResources = (v: AnalysisVariant) => v.comparison?.sources.filter(s => s.before < 1e-9 && s.after > 1e-9).map(s => gameName('item', s.itemId, item(s.itemId)?.name ?? s.itemId)) ?? [];
  const cell = (value: Delta | undefined, digits = 2) => value ? signed(value.delta, digits) : '—';
  return <Section id="alternates" title={text.title} count={count}>
    <FieldHelp label={text.title}><p>{text.hint}</p></FieldHelp>
    {stale && <p className="hint">{text.afterRecalculation}</p>}
    {!count ? <p className="hint">{text.nothingToCheck}</p> : !stale && !report && !running && failure === null && <p className="hint">{text.waiting}</p>}
    <p className="sr-only" aria-live="polite">{running ? text.checking : unchecked ? notes.join(' ') : report ? report.complete ? text.ready : text.readyPartly : ''}</p>
    {running && <p><span className="spinner" />{text.checking}</p>}
    {failure !== null && <p role="alert">{failure}</p>}
    {unchecked && <div className="alert warning"><div>{notes.map((note, i) => <p key={i}>{note}</p>)}</div></div>}
    {report && !unchecked && !report.complete && <p className="alert warning">{text.incomplete}</p>}
    {alternates && (running || failure !== null || report?.complete === false) && <button type="button" className="secondary-button" disabled={!running && stale} onClick={running ? alternates.cancel : alternates.retry}>{running ? text.cancel : text.retry}</button>}
    {report && !unchecked && <>
      <p className="hint">{text.baseline}</p>
      <div className="table-scroll"><table><caption className="sr-only">{text.caption}</caption>
        <thead><tr><th scope="col">{text.colAlternative}</th><th scope="col">{text.colResult}</th><th scope="col">{text.colOutput}</th><th scope="col">{text.colMachines}</th><th scope="col">{text.colPower}</th><th scope="col">{text.colWeighted}</th>{onEnable && <th scope="col"><span className="sr-only">{text.colAction}</span></th>}</tr></thead>
        <tbody>{report.variants.map(v => {
          const c = v.comparison, fresh = newResources(v);
          const enabled = allowedRecipeIds.includes(v.id);
          const unused = v.benefit === 'none' && hasSolution(v.result) && !v.result.steps.some(s => s.recipeId === v.id);
          return <tr key={v.id}>
            <th scope="row">{renderMessage(v.label, t)}{!!fresh.length && <small className="hint">{text.newResources(fresh.join(', '))}</small>}</th>
            <td>{unused ? text.unused : hasSolution(v.result) || v.result.status === 'infeasible' ? text.verdicts[v.benefit] : v.result.status === 'timeout' ? text.timeout : text.error}{c && c.resourceCost.delta > 1e-6 && (v.benefit === 'output' || v.benefit === 'cost') && <small className="hint">{text.moreWeighted}</small>}</td>
            <td>{outputGain(v).map(o => <span key={o.id}>{signed(o.delta, 3)}</span>)}{!c && '—'}</td>
            <td>{c ? signed(c.physical.total.delta, 0) : '—'}</td>
            <td>{cell(c?.power)}</td>
            <td>{cell(c?.resourceCost)}</td>
            {onEnable && <td>{!unused && <button type="button" className="secondary-button" disabled={stale || enabled} onClick={() => onEnable(v.id)}>{enabled ? text.allowed : text.allowInPlan}</button>}</td>}
          </tr>;
        })}</tbody>
      </table></div>
      <ul className="hint">{notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
      {onEnable && <p className="hint">{text.allowHint}</p>}
    </>}
  </Section>;
}
