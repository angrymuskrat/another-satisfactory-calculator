import { useCallback, useContext, useMemo } from 'react';
import type { Catalog, Plan, Result } from '../../../packages/domain/types';
import type { AnalysisVariant } from '../../../packages/solver/analysis';
import { ItemIcon } from './controls';
import { alternateGroups, alternateOutcome, signed } from './alternateGroups';
import { ItemLink } from './ItemLink';
import { AlternatesContext } from './useAlternates';
import { useT } from './i18n';
import { FieldHelp } from './FieldHelp';
import { Section } from './ResultSection';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

/** Ranks disabled alternates for the solved chain; enabling one only changes the plan's recipe list. */
export function AlternatesRanking({ catalog, plan, result, stale, allowedRecipeIds = plan.settings.enabledRecipeIds, onEnable }: { catalog: Catalog; plan: Plan; result: Result; stale: boolean; allowedRecipeIds?: readonly string[]; onEnable?: (recipeId: string) => void }) {
  const t = useT();
  const text = t.alternatesRanking;
  const alternates = useContext(AlternatesContext);
  const count = alternates?.candidates.ids.length ?? 0;
  const report = alternates?.kind === 'ready' ? alternates.report : null;
  const running = alternates?.kind === 'running';
  const failure = alternates?.kind === 'failed' ? alternates.message : alternates?.kind === 'ready' ? alternates.retryFailure ?? null : null;
  const unlisted = alternates?.kind === 'failed' && !count;
  const unchecked = !!report && !report.complete && !report.variants.length;
  const notes = report?.notes.map(note => renderMessage(note, t)) ?? [];
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const outputGain = (v: AnalysisVariant) => v.comparison?.outputs.filter(o => plan.targets.some(t => t.itemId === o.itemId)) ?? [];
  const newResources = (v: AnalysisVariant) => v.comparison?.sources.filter(s => s.before < 1e-9 && s.after > 1e-9).map(s => gameName('item', s.itemId, item(s.itemId)?.name ?? s.itemId)) ?? [];
  const groups = useMemo(() => report ? alternateGroups(catalog, report, result) : [], [catalog, report, result]);
  const keepFocusOnRemoval = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement !== button) return;
      const summary = button.closest('details')?.querySelector('summary');
      queueMicrotask(() => summary?.focus({ preventScroll: true }));
    };
  }, []);
  return <Section id="alternates" title={text.title} count={unlisted ? undefined : count}>
    <FieldHelp label={text.title}><p>{text.hint}</p></FieldHelp>
    {stale && <p className="hint">{text.afterRecalculation}{onEnable && text.enableAfterRecalculation}</p>}
    {unlisted ? null : !count ? <p className="hint">{text.nothingToCheck}</p> : !stale && !report && !running && failure === null && <p className="hint">{text.waiting}</p>}
    <p className="sr-only" aria-live="polite">{running ? text.checking : unchecked ? notes.join(' ') : report ? report.complete ? text.ready : text.readyPartly : ''}</p>
    {running && <p><span className="spinner" />{text.checking}</p>}
    {failure !== null && <p role="alert">{failure}</p>}
    {unchecked && <div className="alert warning"><div>{notes.map((note, i) => <p key={i}>{note}</p>)}</div></div>}
    {report && !unchecked && !report.complete && <p className="alert warning">{text.incomplete}</p>}
    {alternates && !unlisted && (running || failure !== null || report?.complete === false) && <button ref={keepFocusOnRemoval} type="button" className="secondary-button" disabled={!running && !alternates.canRetry} onClick={running ? alternates.cancel : alternates.retry}>{running ? text.cancel : text.retry}</button>}
    {report && !unchecked && <>
      <p className="hint">{text.baseline}</p>
      <div className="table-scroll"><table className="alternates-table"><caption className="sr-only">{text.caption}</caption>
        <thead><tr><th scope="col">{text.colAlternative}</th><th scope="col">{text.colResult}</th><th scope="col">{text.colOutput}</th><th scope="col">{text.colMachines}</th><th scope="col">{text.colPower}</th><th scope="col">{text.colWeighted}</th>{onEnable && <th scope="col"><span className="sr-only">{text.colAction}</span></th>}</tr></thead>
        {groups.map(group => <tbody key={group.itemId}>
          <tr><th scope="rowgroup" colSpan={onEnable ? 7 : 6}><span className="alternates-product"><ItemIcon item={item(group.itemId)} size={24} /><ItemLink catalog={catalog} itemId={group.itemId} /></span></th></tr>
          {group.variants.map(v => {
            const { unused, verdict, machines, power, weighted } = alternateOutcome(t, v), c = v.comparison, fresh = newResources(v);
            const enabled = allowedRecipeIds.includes(v.id);
            return <tr key={v.id}>
              <th scope="row">{renderMessage(v.label, t)}{!!fresh.length && <small className="hint">{text.newResources(fresh.join(', '))}</small>}</th>
              <td>{verdict}{c && c.resourceCost.delta > 1e-6 && (v.benefit === 'output' || v.benefit === 'cost') && <small className="hint">{text.moreWeighted}</small>}</td>
              <td>{outputGain(v).map(o => <span key={o.id}>{signed(o.delta, 3)}</span>)}{!c && '—'}</td>
              <td>{machines}</td>
              <td>{power}</td>
              <td>{weighted}</td>
              {onEnable && <td>{!unused && <button type="button" className="secondary-button" disabled={stale || enabled} onClick={() => onEnable(v.id)}>{enabled ? text.allowed : text.allowInPlan}</button>}</td>}
            </tr>;
          })}
        </tbody>)}
      </table></div>
      <ul className="hint">{notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
      {onEnable && <p className="hint">{text.allowHint}</p>}
    </>}
  </Section>;
}
