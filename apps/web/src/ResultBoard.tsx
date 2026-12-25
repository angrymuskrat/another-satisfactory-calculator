import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import type { Catalog, Plan, Result } from '../../../packages/domain/types';
import type { ConstructionGroup, ConstructionModel } from '../../../packages/domain/construction';
import { orderDependencies } from '../../../packages/domain/dependencies';
import { batchEstimate } from '../../../packages/domain/batch';
import { sourceLabel } from '../../../packages/domain/sourceLabel';
import { buildingName, type MachineSpan, type SchematicModel, type SchematicNode } from '../../../packages/domain/schematic';
import { builtCount, type BuiltRanges, type constructionDependencies, type NextBuildStep } from '../../../packages/domain/constructionProgress';
import { format, ItemIcon, unit } from './controls';
import { ItemLink } from './ItemLink';
import { displayNumber } from './displayNumber';
import { BuildingSummary } from './BuildingSummary';
import { PlanStatusLine } from './PlanStatusLine';
import { outputState, planStatus } from './planStatus';
import type { ResultView } from './resultView';
import type { ResultSectionId } from './resultSections';
import { CopyNumber, ManualCopyField, type CopyNotice } from './CopyNumber';
import { usedResources } from './resultResources';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

export type BuildEntry = { id: string; parts: MachineSpan[]; group?: ConstructionGroup; node?: SchematicNode };
/** Order of the construction instruction: suppliers first, so readiness can advance from the top.
 * External supplies and belt splitters/mergers carry marks that machines wait for, so they are steps without counting as machines. */
export function buildOrder(model: ConstructionModel, graph: SchematicModel | null): BuildEntry[] {
  const production = orderDependencies(model.production.map(g => ({ recipeId: g.id, inputs: g.averageInputs, outputs: g.averageOutputs })))
    .flatMap(group => group.recipeIds.map(id => model.production.find(g => g.id === id)!));
  const marked = (...kinds: SchematicNode['kind'][]) => graph?.nodes.filter(n => kinds.includes(n.kind) && n.parts?.length).map(node => ({ id: node.parts![0].id, parts: node.parts!, node })) ?? [];
  const machines = (groups: ConstructionGroup[]) => groups.map(group => ({ id: group.id, parts: [{ id: group.id, first: 0, count: group.count }], group }));
  return [...marked('source'), ...machines(model.extraction), ...marked('split', 'merge'), ...machines([...production, ...model.sinks])];
}

/** Above this many machines a cell per machine stops being readable; one segment per group is drawn instead. */
export const BOARD_CELL_LIMIT = 120;
const SHOWN_ROWS = 5;
const NOTICE_MS = 3000;

type BuiltCell = { id: string; name: string; count: number; built: number; ready: number };

function BuiltGroups({ cells, segments, labelledBy, label, onShow }: { cells: BuiltCell[]; segments: boolean; labelledBy: string; label: (cell: BuiltCell) => string; onShow: (id: string) => void }) {
  const [active, setActive] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.min(active, cells.length - 1);
  const move = (event: KeyboardEvent) => {
    const target = event.key === 'ArrowRight' ? current + 1 : event.key === 'ArrowLeft' ? current - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? cells.length - 1 : null;
    if (target === null) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(cells.length - 1, target));
    setActive(next);
    buttons.current[next]?.focus();
  };
  if (!cells.length) return null;
  return <div className={segments ? 'board-segments' : 'board-cells'} role="group" aria-labelledby={labelledBy} onKeyDown={move}>
    {cells.map((c, index) => <button key={c.id} type="button" ref={el => { buttons.current[index] = el; }} tabIndex={index === current ? 0 : -1} aria-label={label(c)}
      style={segments ? { flexGrow: c.count } : undefined} onFocus={() => setActive(index)} onClick={() => onShow(c.id)}>
      {segments
        ? <span><span style={{ '--built-share': c.built / c.count } as CSSProperties} /></span>
        : Array.from({ length: c.count }, (_, i) => <i key={i} className={i < c.built ? 'is-built' : i < c.built + c.ready ? 'is-ready' : undefined} />)}
    </button>)}
  </div>;
}

function Meter({ value, limit, label }: { value: number; limit: number; label: string }) {
  const share = limit > 0 ? Math.min(1, value / limit) : 0;
  return <div className={'board-meter' + (share > .98 ? ' is-full' : '')} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(value, limit)}><span style={{ width: share * 100 + '%' }} /></div>;
}

export function ResultBoard({ catalog, plan, result, model, order, built, progress, step, view, variantTitle, onMark, onShow, onOpenSection }: {
  view: ResultView; variantTitle?: string; catalog: Catalog; plan: Plan; result: Result; model: ConstructionModel; order: BuildEntry[]; built: BuiltRanges;
  progress: ReturnType<typeof constructionDependencies> | null; step: NextBuildStep | null;
  onMark: (parts: MachineSpan[]) => void; onShow: (id: string) => void; onOpenSection: (id: ResultSectionId) => void;
}) {
  const t = useT();
  const text = t.resultBoard;
  const [notice, setNotice] = useState<CopyNotice | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);
  const noticeCount = useRef(0);
  const showNotice = (next: CopyNotice) => {
    window.clearTimeout(noticeTimer.current);
    noticeCount.current += 1;
    setNotice(next);
    if (!next.error) noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const stepKey = step ? `${step.kind}:${'id' in step ? step.id : ''}` : '';
  useEffect(() => { setNotice(null); return () => window.clearTimeout(noticeTimer.current); }, [stepKey]);
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const name = (id: string) => gameName('item', id, item(id)?.name ?? id);
  const batch = batchEstimate(plan, result);
  const goal = (itemId: string, value: number) => {
    const row = batch?.items.find(i => i.itemId === itemId);
    const amount = item(itemId)?.fluid ? text.amountFluid : text.amountSolid;
    if (row) return <>{text.batchGoal(format(row.required, 6), format(row.stock, 6), amount, row.remaining === 0 ? text.nothingToProduce : Number.isFinite(row.minutes) ? text.minutes(format(row.minutes, 2)) : text.noFlow)}</>;
    const index = plan.targets.findIndex(t => t.itemId === itemId), target = plan.targets[index];
    if (!target) return null;
    const against = (wanted: number, label: string) => { const state = outputState(value, wanted); return <>{label} {displayNumber(wanted)} · {state === 'short'
      ? <span className="is-short">{text.shortage(displayNumber(wanted - value))}</span>
      : state === 'over' ? <span className="is-met">{text.surplus(displayNumber(value - wanted))}</span> : <span className="is-met">{text.met}</span>}</>; };
    if (plan.mode === 'target') return against(target.rate, text.orderLabel);
    if (target.minRate) return against(target.minRate, text.atLeast);
    if (plan.targets.length < 2) return <>{text.maximumFromRaw}</>;
    return plan.policy === 'priority' ? <>{text.priority(index + 1)}</> : plan.policy === 'weighted' ? <>{text.weight(format(target.weight, 6))}</> : <>{text.share(format(target.scale, 6))}</>;
  };
  const machines = order.filter(e => e.group);
  const total = machines.reduce((sum, e) => sum + e.group!.count, 0);
  const done = machines.reduce((sum, e) => sum + builtCount(built, e.parts), 0);
  const builtHeading = useId();
  const groupName = (group: ConstructionGroup) => renderMessage(buildingName(catalog, group.buildingId) ?? group.name, t);
  const cells = machines.map(e => ({ id: e.id, name: groupName(e.group!), count: e.group!.count, built: builtCount(built, e.parts), ready: progress?.(e.parts, built).ready ?? 0 }));
  const resources = usedResources(plan, result.resources);
  const settings = plan.settings;
  const entry = step && step.kind !== 'done' ? order.find(e => e.id === step.id) : undefined;
  const current = entry?.group, node = entry?.node, supply = node?.kind === 'source';
  const stepName = node ? renderMessage(node.label, t) : current ? groupName(current) : '';
  const flows = (title: string, list: ConstructionGroup['averageInputs']) => <div><h4>{title}</h4>{list.length ? <ul>{list.map(f => <li key={f.itemId}><span><ItemIcon item={item(f.itemId)} size={18} /><ItemLink catalog={catalog} itemId={f.itemId} /></span><span className="board-number"><CopyNumber value={f.rate} label={text.flowLabel(stepName, title, name(f.itemId))} suffix={unit(item(f.itemId))} onNotice={showNotice} /></span></li>)}</ul> : <p>{text.none}</p>}</div>;
  const sectionHeading = (id: ResultSectionId, title: string) => <h3><button type="button" aria-label={text.openSection(title)} onClick={() => onOpenSection(id)}>{title}</button></h3>;
  const goalPanel = <div className="board-panel board-goal">{sectionHeading('products', text.goal)}
        {result.products.slice(0, SHOWN_ROWS).map(product => <div className={'board-goal-row' + (result.products.length > 2 ? ' is-compact' : '')} key={product.itemId}>
          <span className="board-goal-name"><ItemIcon item={item(product.itemId)} size={22} /><ItemLink catalog={catalog} itemId={product.itemId} /></span>
          <strong className="board-number">{displayNumber(product.rate)}<small>{unit(item(product.itemId))}</small></strong>
          <span className="board-versus">{goal(product.itemId, product.rate)}</span>
        </div>)}
        {result.products.length > SHOWN_ROWS && <p className="board-more">{text.moreProducts(result.products.length - SHOWN_ROWS)}</p>}
      </div>;
  const builtPanel = <div className="board-panel board-built"><h3 id={builtHeading}>{text.built}</h3>
        <p className="board-built-count"><strong className="board-number">{done}<small>/ {total}</small></strong><span>{text.machines}</span></p>
        <BuiltGroups cells={cells} segments={total > BOARD_CELL_LIMIT} labelledBy={builtHeading} label={c => text.builtGroup(c.name, c.built, c.count)} onShow={onShow} />
      </div>;
  const nextPanel = <div className={'board-panel board-next' + (step?.kind === 'ready' ? ' is-ready' : '')}><h3>{text.nextTitle}</h3>
      <small className="board-notice" role="status">{notice && !notice.error && <span key={noticeCount.current}>{notice.text.render(t)}</span>}</small>
      {notice?.error && <small className="board-notice is-error" role="alert">{notice.text.render(t)}<ManualCopyField value={notice.value} label={notice.label} clockLimit={notice.clockLimit} onClose={reason => { setNotice(null); if (reason === 'escape') notice.button.focus(); }} /></small>}
      {!step ? <p className="board-next-note">{text.orderUnverified}</p>
        : step.kind === 'done' ? <><p className="board-next-name">{text.factoryBuilt}</p><p className="board-next-note">{text.allMarked}</p></>
          : !entry ? null : <>
            <div className="board-next-step" key={step.id}>
              <p className="board-next-name">{stepName}{current && step.kind === 'ready' && <span className="board-number"> ×{step.ready}</span>}</p>
              <p className="board-next-recipe">{supply ? text.supplyInstruction : node ? text.logisticsInstruction : renderMessage(current!.name, t)}</p>
              {step.kind === 'waiting' ? <><p className="board-next-note">{text.waitingSuppliers(!!step.missing.length)}</p>
                {!!step.missing.length && <ul className="board-missing">{step.missing.slice(0, SHOWN_ROWS).map(m => <li key={JSON.stringify([m.id, m.index, m.itemId])}>{m.itemId ? name(m.itemId) : text.wellLink} — {renderMessage(m.label, t)}</li>)}</ul>}</>
                : <>
                  {current ? <><dl className="board-specs">
                    <div><dt>{text.readyToBuild}</dt><dd className="board-number"><CopyNumber value={step.ready} label={text.readyLabel(stepName)} onNotice={showNotice} /><small>{text.ofRemaining(step.remaining)}</small></dd></div>
                    <div><dt>{text.clock}</dt><dd className="board-number"><CopyNumber value={current.clock} label={text.clockLabel(stepName)} suffix="%" clockLimit={plan.settings.clock} tight onNotice={showNotice} /></dd></div>
                    <div><dt>{text.mwAverage}</dt><dd className="board-number">{format(current.averagePower)}</dd></div>
                  </dl>
                  <div className="board-flows">{flows(text.input, current.averageInputs)}{flows(text.output, current.averageOutputs)}</div></>
                    : <div className="board-flows">{supply ? flows(text.supply, node!.outputs) : flows(text.flow, node!.inputs)}</div>}
                  {step.together && <p className="board-next-note">{text.closedLoop}</p>}
                </>}
            </div>
            {step.kind === 'ready' && <div className="board-actions">
              <button type="button" className="secondary-button" onClick={() => onMark(step.readyParts)}><Check size={16} />{supply ? text.markReady : node ? text.markBuiltSingle : text.markBuiltPlural}</button>
              <button type="button" className="text-button" onClick={() => onShow(step.id)}>{text.showOnScheme}</button>
            </div>}
          </>}
    </div>;
  const summary = <BuildingSummary catalog={catalog} model={model} built={built} clockLimit={plan.settings.clock} />;
  const energyPanel = <div className="board-panel board-energy">{sectionHeading('energy', text.energy)}
        <div className="board-energy-values">
          <p><strong className="board-number">{format(model.averagePower)}<small>{text.mwUnit}</small></strong><span>{text.average}</span></p>
          <p><strong className="board-number">{format(model.peakPower)}<small>{text.mwUnit}</small></strong><span>{text.peak}</span></p>
        </div>
        {settings.powerLimit !== null && <><Meter value={model.averagePower} limit={settings.powerLimit} label={text.budgetMeter} /><p className="board-versus">{text.averageBudget(format(settings.powerLimit))}</p></>}
        {settings.peakPowerLimit != null && <p className="board-versus">{text.peakLimit(format(settings.peakPowerLimit))}</p>}
        <p className="board-more">{text.energyBoundary(model.externalSources.some(s => s.power === null))}</p>
      </div>;
  const rawPanel = <div className="board-panel board-raw">{sectionHeading('sources', text.raw)}
        {resources.slice(0, SHOWN_ROWS).map(source => <div className="board-raw-row" key={source.sourceId}>
          <div><span><ItemIcon item={item(source.itemId)} size={18} />{renderMessage(sourceLabel(catalog, plan, source.sourceId, source.itemId), t)}</span>
            <span className="board-number">{displayNumber(source.rate)}{source.limit !== null && ` / ${format(source.limit)}`} {unit(item(source.itemId))}</span></div>
          {source.limit === null ? <p className="board-versus">{text.noLimit}</p> : <Meter value={source.rate} limit={source.limit} label={text.rateMeter(renderMessage(sourceLabel(catalog, plan, source.sourceId, source.itemId), t))} />}
        </div>)}
        {!resources.length && <p className="board-more">{text.noExternal}</p>}
        {resources.length > SHOWN_ROWS && <p className="board-more">{text.moreSources(resources.length - SHOWN_ROWS)}</p>}
      </div>;
  if (view === 'build') return <section className="result-board is-build" aria-label={text.label}>
    <PlanStatusLine catalog={catalog} status={planStatus(plan, result, model)} result={result} variantTitle={variantTitle}>{goalPanel}{energyPanel}{rawPanel}</PlanStatusLine>
    {builtPanel}{nextPanel}{summary}
  </section>;
  return <section className="result-board" aria-label={text.label}>
    <div className="board-stack">{goalPanel}{builtPanel}</div>
    {nextPanel}
    {summary}
    <div className="board-stack">{energyPanel}{rawPanel}</div>
  </section>;
}
