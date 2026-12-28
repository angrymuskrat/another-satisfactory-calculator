import { useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Boxes, Factory, Info, Layers, TriangleAlert } from 'lucide-react';
import type { Catalog, Plan, Result } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import { residueCandidates } from '../../../packages/solver/residues';
import { residueHref } from './ResidueHelp';
import { buildConstruction, type ConstructionModel } from '../../../packages/domain/construction';
import { buildSchematic } from '../../../packages/domain/schematic';
import { builtCount, constructionDependencies, nextBuildStep } from '../../../packages/domain/constructionProgress';
import { mapResourceLimits } from '../../../packages/domain/mapResources';
import { buildComplexity } from '../../../packages/domain/complexity';
import { parallelLines } from '../../../packages/domain/transport';
import { sourceLabel } from '../../../packages/domain/sourceLabel';
import { CatalogStatus, Construction, type ConstructionView } from './Construction';
import { CopyNumber } from './CopyNumber';
import { editedModel, markChanges, multipleField, MultipleNotice, type EditedModel, type MultipleEdit, type Reclocked } from './MachineMultiple';
import { withMultiple, type MachineMultiples } from '../../../packages/solver/machineMultiples';
import { ItemLink } from './ItemLink';
import { buildOrder, ResultBoard } from './ResultBoard';
import { defaultScope, useConstructionMarks } from './useConstructionMarks';
import { defaultResultView, readResultView, writeResultView, type ResultView } from './resultView';
import { ConstructionViewContext } from './screenUrl';
import { Section, ResultSectionsContext } from './ResultSection';
import { useOpenSections, type ResultSectionId } from './resultSections';
import { browserStorage } from './scopedStorage';
import { FieldHelp } from './FieldHelp';
import { usedResources } from './resultResources';
import { BatchResult } from './Batch';
import { AmplifierReport } from './AmplifierReport';
import { AlternatesRanking } from './AlternatesRanking';
import { PowerCoverage } from './PowerCoverage';
import { format, ItemIcon, unit } from './controls';
import { displayClock, displayNumber } from './displayNumber';
import { useT } from './i18n';
import { statusText } from './statusText';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { errorText } from './i18n/errorText';

export { usedResources };
const enteredMultiple = multipleField('4');
const scrollBehavior = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' as const : 'smooth' as const;
/** `base` and `baseResult` are the solver's; the player's machine count edit is applied on top of them. */
function ResultBody({ catalog, plan, baseResult, base, scope, variantTitle, viewSlot, residueItemIds, children }: { viewSlot: HTMLElement | null; catalog: Catalog; plan: Plan; baseResult: Result; base: ConstructionModel; scope?: string; variantTitle?: string; residueItemIds: readonly string[]; children: (shown: EditedModel) => ReactNode }) {
  const t = useT();
  const text = t.results;
  const marks = useConstructionMarks(base, scope);
  const { multiples, setMultiples, built } = marks;
  const shown = useMemo(() => editedModel(catalog, plan, base, baseResult, multiples), [catalog, plan, base, baseResult, multiples]);
  const { model, result } = shown;
  const changeMultiples = useCallback((change: (current: MachineMultiples) => MachineMultiples) =>
    setMultiples(change, next => !editedModel(catalog, plan, base, baseResult, next).errors.length), [catalog, plan, base, baseResult, setMultiples]);
  const [seen, setSeen] = useState({ model, reclocked: [] as string[] });
  if (seen.model !== model) setSeen({ model, reclocked: [...seen.reclocked, ...markChanges(seen.model, model, built).kept.map(entry => entry.group.id)] });
  // A block back at the calculated clock is listed only if its machines were built before that.
  const reclocked = model.production.flatMap((group): Reclocked[] => {
    const count = builtCount(built, [{ id: group.id, first: 0, count: group.count }]);
    if (!count || group.clock === base.production.find(g => g.id === group.id)!.clock && !seen.reclocked.includes(group.id)) return [];
    return [{ id: group.id, name: renderMessage(group.name, t) + (group.somersloops ? t.quickOrder.amplifiersPerMachine(group.somersloops) : ''), count, clock: displayClock(group.clock, plan.settings.clock) }];
  });
  const edit = useMemo<MultipleEdit>(() => ({ catalog, plan, base, result: baseResult, shown: model, current: multiples, field: enteredMultiple,
    onApply: (target, multiple) => changeMultiples(current => withMultiple(plan, base, current, target, multiple)) }),
  [catalog, plan, base, baseResult, model, multiples, changeMultiples]);
  const viewScope = scope ?? defaultScope;
  const [resultView, setResultView] = useState<ResultView>(() => readResultView(browserStorage(), viewScope) ?? defaultResultView(Object.values(marks.built).some(ranges => ranges.length > 0)));
  const chooseResultView = (next: ResultView) => { setResultView(next); writeResultView(browserStorage(), viewScope, next); };
  const shared = useContext(ConstructionViewContext);
  const [ownView, setOwnView] = useState<ConstructionView>('instruction');
  const view = shared?.view ?? ownView, setView = shared?.onView ?? setOwnView;
  const [focus, setFocus] = useState<string | null>(null);
  const clearFocus = useCallback(() => setFocus(null), []);
  const sections = useContext(ResultSectionsContext);
  const build = useRef<HTMLDetailsElement>(null);
  const sectionList = useRef<HTMLDivElement>(null);
  // A new object on every render would restart the schematic layout worker.
  const destinationsKey = JSON.stringify([result.products, result.exports, plan.exports]);
  const destinations = useMemo(() => ({ products: result.products, exports: result.exports?.map(e => ({ ...e, name: plan.exports?.find(x => x.itemId === e.itemId)?.name })) }), [destinationsKey]);
  const graph = useMemo(() => {
    try { return buildSchematic(catalog, model, destinations, 'configurations'); }
    catch { return null; }
  }, [catalog, model, destinations]);
  const order = useMemo(() => buildOrder(model, graph), [model, graph]);
  const progress = useMemo(() => graph && constructionDependencies(graph), [graph]);
  const step = progress && nextBuildStep(order, progress, marks.built);
  const show = (id: string) => {
    sections.setOpen('build', true);
    setView('types'); setFocus(id);
    build.current?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  };
  const openSection = (id: ResultSectionId) => {
    sections.setOpen(id, true);
    sectionList.current?.querySelector(`[data-section="${id}"]`)?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  };
  return <>
    {viewSlot && createPortal(<div className="segmented" role="group" aria-label={text.viewLabel}>
      {([['review', text.viewReview], ['build', text.viewBuild]] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={resultView === value} onClick={() => chooseResultView(value)}>{label}</button>)}
    </div>, viewSlot)}
    <MultipleNotice base={base} shown={model} current={multiples} errors={shown.errors} reclocked={reclocked} removed={markChanges(model, base, built).removed} onReset={() => changeMultiples(() => ({}))} />
    <ResultBoard view={resultView} variantTitle={variantTitle} catalog={catalog} plan={plan} result={result} model={model} order={order} built={marks.built} progress={progress} step={step} onMark={marks.markParts} onShow={show} onOpenSection={openSection} />
    <div className="result-sections" ref={sectionList}>
      <Section id="build" title={text.build} sectionRef={build}>
        <Construction clockLimit={plan.settings.clock} residueItemIds={residueItemIds} scope={scope} catalog={catalog} model={model} destinations={destinations} marks={marks} edit={edit} progress={progress} view={view} onView={setView}
          nextId={step?.kind === 'ready' ? step.id : undefined} focus={focus} onFocused={clearFocus} />
      </Section>
      {children(shown)}
    </div>
  </>;
}
export function ModelNotes({ notes }: { notes: string[] }) {
  const text = useT().results;
  return <details className="panel model-notes"><summary>{text.aboutModel}</summary><ul>{notes.map(note => <li key={note}>{note}</li>)}</ul></details>;
}
function DiagnosticsBlock({ stale, result, notes }: { stale: boolean; result: Result; notes: string[] | null }) {
  const t = useT();
  const text = t.results;
  const sections = useContext(ResultSectionsContext);
  return <details className="diagnostics" data-section="diagnostics" open={sections.isOpen('diagnostics')} onToggle={event => sections.setOpen('diagnostics', event.currentTarget.open)}><summary>{text.diagnostics(stale)}</summary><p>{text.solverStatus(statusText(result, t).title)}</p><p>{renderMessage(result.message, t)}</p><p>{text.maxBalanceError(result.maxBalanceError.toExponential(3))}</p>{result.diagnostics.map((d, i) => <p key={i}>{renderMessage(d, t)}</p>)}{notes && <div className="diagnostics-notes"><h4>{text.aboutModel}</h4><ul>{notes.map(note => <li key={note}>{note}</li>)}</ul></div>}</details>;
}
const SHOWN_CHANGES = 3;
/** Без role="status": о пересчёте объявляет постоянно смонтированная область экрана. */
export function StaleNotice({ solved, changes, onRecalculate }: { solved: boolean; changes: readonly string[]; onRecalculate?: () => void }) {
  const text = useT().results;
  return <div className="alert warning stale-notice">
    <p><strong>{text.staleTitle(solved)}</strong>{' '}{!!changes.length && <>{text.staleChanges(changes.slice(0, SHOWN_CHANGES).join(', '), Math.max(0, changes.length - SHOWN_CHANGES))}{' '}</>}{text.staleNumbers(solved)}</p>
    {onRecalculate && <button type="button" className="primary-button" onClick={onRecalculate}>{text.recalculate}</button>}
  </div>;
}
const noResidues: string[] = [];
/** `plan` — план, по которому получен `result`; при `stale` текущий план от него уже отличается на `changes`. */
export function Results({ catalog, plan, result, stale, changes = [], running, error, allowedRecipeIds, onEnableRecipe, onRecalculate, constructionScope, variantTitle }: { constructionScope?: string; variantTitle?: string; catalog: Catalog; plan: Plan; result: Result | null; stale: boolean; changes?: readonly string[]; onRecalculate?: () => void; running: boolean; error: string | null; allowedRecipeIds?: readonly string[]; onEnableRecipe?: (recipeId: string) => void }) {
  const t = useT();
  const text = t.results;
  const [viewSlot, setViewSlot] = useState<HTMLElement | null>(null);
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const itemName = (id: string) => gameName('item', id, item(id)?.name ?? id);
  const resourceNotes = [text.noteStationary, text.noteMegawatts, text.noteImport];
  const calculated = useMemo(() => {
    if (!hasSolution(result)) return { model: null };
    try { return { model: buildConstruction(catalog, plan, result) }; }
    catch (e) { return { model: null, error: e }; }
  }, [catalog, plan, result]);
  const model = calculated.model;
  const residueItemIds = useMemo(() => model && !stale ? residueCandidates(catalog, plan, result) : noResidues, [catalog, plan, result, model, stale]);
  const residueLink = (id: string) => residueItemIds.includes(id) && <a href={residueHref(id)}>{text.pickProcessing}</a>;
  const mapLimits = useMemo(() => mapResourceLimits(catalog), [catalog]);
  const empty = !plan.batch?.items.every(i => i.stock >= i.required) && hasSolution(result) && !result.products.some(p => p.rate > 0);
  const settings = plan.settings;
  const peakLimit = settings.peakPowerLimit ?? null, reserve = settings.powerReserve ?? 0;
  const shownResources = result ? usedResources(plan, result.resources) : [];
  const lines = (id: string, rate: number) => {
    const fluid = item(id)?.fluid;
    const capacity = (fluid ? model?.transport.pipe : model?.transport.belt)?.rate;
    if (!capacity) return null;
    const count = parallelLines(rate, capacity);
    return text.lineCount(count, !!fluid);
  };
  const exportName = (id: string) => plan.exports?.find(x => x.itemId === id)?.name?.trim();
  const openSections = useOpenSections(constructionScope ?? defaultScope);
  const complexity = result && hasSolution(result) ? buildComplexity(plan, result) : null;
  return <ResultSectionsContext.Provider value={openSections}><div className="results-column">
    <p className="sr-only" role="status">{running || error ? '' : result ? stale ? text.settingsChanged : empty ? text.zeroOutput : statusText(result, t).title : text.notCalculated}</p>
    {result && <div className="results-heading"><span className={'status-badge ' + (stale ? 'stale' : result.status)}><span />{stale ? text.recalcNeeded : empty ? text.zeroOutput : statusText(result, t).title}</span><div className="result-view-slot" ref={setViewSlot} /></div>}
    {result && stale && <StaleNotice solved={hasSolution(result) && !empty} changes={changes} onRecalculate={onRecalculate} />}
    {error && <div role="alert" className="alert error"><TriangleAlert size={18} />{error}</div>}
    {!result ? running ? null : <div className="empty-result"><div className="factory-illustration"><span className="orbit one" /><span className="orbit two" /><Factory size={72} strokeWidth={1.2} /><span className="factory-dot" /></div><h3>{text.emptyTitle}</h3><p>{text.emptyBody()}</p><div className="empty-steps"><span><Boxes size={16} />{text.stepResources}</span><ArrowRight size={14} /><span><Factory size={16} />{text.stepProduction}</span><ArrowRight size={14} /><span><Layers size={16} />{text.stepProducts}</span></div></div>
      : <div className="result-content">
        {!!result.warnings.length && <div className="alert warning"><Info size={18} /><div>{result.warnings.map(w => renderMessage(w, t)).map(w => <p key={w}>{w}</p>)}</div></div>}
        {!hasSolution(result) ? <div className="panel result-problem"><TriangleAlert size={32} /><h3>{statusText(result, t).title}</h3><p>{renderMessage(result.message, t)}</p>{result.status === 'infeasible' && <p className="hint">{text.infeasibleHint}</p>}{result.status === 'unbounded' && <p className="hint">{text.unboundedHint}</p>}</div>
            : empty ? <section className="panel result-problem"><Factory size={32} /><h3>{result.status === 'approximate' ? text.emptyApproxTitle : text.emptyNoPathTitle}</h3><p>{result.status === 'approximate' ? text.emptyApproxBody : text.emptyNoPathBody}</p><p>{text.emptyCheck}</p></section>
              : 'error' in calculated ? <section className="panel" role="alert"><h3>{text.recheckFailed}</h3><p>{errorText(calculated.error, t, text.checkFailed)}</p></section>
: model && <ResultBody key={JSON.stringify([constructionScope, model.fingerprint])} catalog={catalog} plan={plan} baseResult={result} base={model} scope={constructionScope} variantTitle={variantTitle} viewSlot={viewSlot} residueItemIds={residueItemIds}>{({ model, result: shownResult }) => {
                  const margin = peakLimit === null ? null : peakLimit - reserve - model.peakPower;
                  return <>
                  <Section id="summary" title={text.summary} className="result-summary"><dl><div><dt>{text.productionMachines}</dt><dd>{model.production.reduce((sum, group) => sum + group.count, 0)}<small>{text.buildings}</small></dd></div><div><dt>{text.distinctRecipes}</dt><dd>{complexity?.distinctRecipes ?? 0}</dd></div><div><dt>{text.intermediateItems}</dt><dd>{complexity?.intermediateItems ?? 0}<small>{text.insideFactory}</small></dd></div></dl></Section>
                  <Section id="products" title={text.products} className="output-panel">{result.products.map(product => <div className="output-row" key={product.itemId}><ItemIcon item={item(product.itemId)} size={42} /><div><strong><ItemLink catalog={catalog} itemId={product.itemId} /></strong><small>{lines(product.itemId, product.rate) && text.parallel(lines(product.itemId, product.rate)!) + ' · '}{text.averageFlow}</small></div><CopyNumber value={product.rate} label={text.outputLabel(itemName(product.itemId))} suffix={unit(item(product.itemId))} /></div>)}</Section>
                  {!!result.exports?.length && <Section id="exports" title={text.exports} className="output-panel">{result.exports.map(e => <div className="output-row" key={e.itemId}><ItemIcon item={item(e.itemId)} size={42} /><div><strong><ItemLink catalog={catalog} itemId={e.itemId} /></strong><small>{[lines(e.itemId, e.rate) && text.parallel(lines(e.itemId, e.rate)!), exportName(e.itemId)].filter(Boolean).join(' · ')}</small>{residueLink(e.itemId)}</div><CopyNumber value={e.rate} label={text.exportLabel(itemName(e.itemId))} suffix={unit(item(e.itemId))} /></div>)}</Section>}
                  <Section id="sources" title={text.sourceLoad} count={shownResources.length}>{shownResources.map(source => {
                    const configured = plan.sources.find(s => s.id === source.sourceId);
                    return <div className="utilization" key={source.sourceId}><div><span><ItemIcon item={item(source.itemId)} size={24} />{renderMessage(sourceLabel(catalog, plan, source.sourceId, source.itemId), t)}</span><strong>{displayNumber(source.rate)} <small>/ {source.limit === null ? '∞' : format(source.limit)} {unit(item(source.itemId))}</small></strong></div><small>{configured?.kind === 'node' ? text.nodeSource(gameName('miner', configured.minerId, catalog.miners.find(m => m.id === configured.minerId)?.name ?? configured.minerId), format(configured.clock), configured.count) : configured?.kind === 'well' ? text.wellSource(format(configured.clock), format(source.power)) : configured?.importPower != null ? text.importKnown(format(source.power)) : text.importUnknown}{mapLimits[source.itemId] != null && source.rate > 0 && text.mapReserve(format(source.rate / mapLimits[source.itemId]! * 100, 3))}{source.rate > 0 && lines(source.itemId, source.rate) && text.acrossBorder(lines(source.itemId, source.rate)!)}</small><div className="progress-track"><span className={source.limit !== null && source.limit > 0 && source.rate / source.limit > .98 ? 'full' : ''} style={{ width: source.limit === null ? '20%' : Math.min(100, source.limit > 0 ? source.rate / source.limit * 100 : 0) + '%' }} /></div></div>;
                  })}{!shownResources.length && <p className="hint">{text.noExternal}</p>}{!!shownResources.length && <FieldHelp label={text.sourceLoad}><p>{text.linesHint}</p></FieldHelp>}{shownResources.length < result.resources.length && <p className="hint">{text.hiddenResources}</p>}</Section>
                  <Section id="energy" title={text.energy} className="energy-panel"><dl>
                    {shownResult.generation && <><div><dt>{text.generation}</dt><dd>{text.mw(format(shownResult.generation.power))}</dd></div><div><dt>{text.localAveragePeak}</dt><dd>{text.mwPair(format(shownResult.generation.localPower), format(shownResult.generation.localPeak))}</dd></div><div><dt>{text.generationReserve}</dt><dd>{text.mw(format(shownResult.generation.reserve))}</dd></div><div><dt>{text.knownImportPower}</dt><dd>{text.mw(format(shownResult.generation.importPower))}</dd></div></>}<div><dt>{text.productionAverage}</dt><dd>{text.mw(format(model.productionPower))}</dd></div><div><dt>{text.extractionAverage}</dt><dd>{text.mw(format(model.extractionPower))}</dd></div>{model.sinkPower > 0 && <div><dt>{text.sinkAverage}</dt><dd>{text.mw(format(model.sinkPower))}</dd></div>}
                    <div><dt>{text.idlePower}</dt><dd>{text.mw(format(model.productionIdlePower))}</dd></div>
                    {plan.settings.powerLimit !== null && <><div><dt>{text.averageBudget}</dt><dd>{text.mw(format(plan.settings.powerLimit))}</dd></div><div><dt>{text.budgetRemainder}</dt><dd>{text.mw(format(plan.settings.powerLimit - model.averagePower))}</dd></div></>}
                    <div className="total"><dt>{text.conservativePeak}</dt><dd>{text.mw(format(model.peakPower))}</dd></div>
                    {peakLimit !== null && <div><dt>{text.gridMaxLoad}</dt><dd>{text.mw(format(peakLimit))}</dd></div>}{reserve > 0 && <div><dt>{text.userReserve}</dt><dd>{text.mw(format(reserve))}</dd></div>}
                    {margin !== null && <div className="total"><dt>{text.gridMargin}</dt><dd>{text.mw(format(margin))}</dd></div>}
                  </dl>{margin !== null && <p className={margin < -1e-6 ? 'alert error' : 'hint'} role={margin < -1e-6 ? 'alert' : undefined}>{text.marginLine(format(peakLimit!), format(reserve), format(model.peakPower), format(margin), margin < -1e-6)}</p>}
                    {model.externalSources.map(source => <p key={source.sourceId}>{text.externalSource(source.power === null, renderMessage(source.name, t), displayNumber(source.rate), unit(item(source.itemId)), source.power === null ? null : format(source.power))}</p>)}
                    <PowerCoverage catalog={catalog} average={model.averagePower} peak={model.peakPower} reserve={reserve} />
                  </Section>
                  <AlternatesRanking catalog={catalog} plan={plan} result={result} stale={stale} allowedRecipeIds={allowedRecipeIds} onEnable={onEnableRecipe} />
                  {hasSolution(shownResult) && <AmplifierReport catalog={catalog} plan={plan} result={shownResult} production={model.production} stale={stale} edited={shownResult !== result} />}
                </>; }}</ResultBody>}
        {result.status === 'infeasible' && result.feasibleAlternative && <section className="panel feasible-alternative" aria-labelledby="alternative-title"><div className="section-heading"><div><h3 id="alternative-title">{text.reachableOutput}</h3></div><span className="status-badge stale">{text.orderShare(displayNumber(result.feasibleAlternative.fraction * 100))}</span></div><p className="hint">{text.alternativeHint}</p>{result.feasibleAlternative.products.map(product => <div className="output-row" key={product.itemId}><ItemIcon item={item(product.itemId)} size={36} /><div><strong>{itemName(product.itemId)}</strong></div><strong className="output-rate">{displayNumber(product.rate)}<small>{unit(item(product.itemId))}</small></strong></div>)}<div className="simple-row"><span>{text.alternativePower}</span><strong>{text.mw(format(result.feasibleAlternative.power))}</strong></div>{!!result.feasibleAlternative.bottlenecks.length && <div className="alternative-bottlenecks"><h4>{text.bottlenecks}</h4><ul>{result.feasibleAlternative.bottlenecks.map((bottleneck, index) => <li key={index}>{renderMessage(bottleneck, t)}</li>)}</ul></div>}</section>}
        <DiagnosticsBlock stale={stale} result={result} notes={hasSolution(result) ? [...resourceNotes, ...(result.modelNotes ?? []).map(note => renderMessage(note, t))] : null} />
      </div>}
    {hasSolution(result) && <><BatchResult catalog={catalog} plan={plan} result={result} />{(!model || empty) && <AmplifierReport catalog={catalog} plan={plan} result={result} production={null} stale={stale} />}</>}<CatalogStatus catalog={catalog} />
  </div></ResultSectionsContext.Provider>;
}
