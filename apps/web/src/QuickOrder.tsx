import { useEffect, useEffectEvent, useId, useMemo, useState } from 'react';
import { Calculator, ChevronDown, Play, SlidersHorizontal, Square } from 'lucide-react';
import { buildConstruction, type ConstructionGroup } from '../../../packages/domain/construction';
import { sourceLabel } from '../../../packages/domain/sourceLabel';
import { hasSolution, type Catalog, type Plan, type ProductResult, type Result } from '../../../packages/domain/types';
import { ItemIcon, ItemSelect, format, unit } from './controls';
import { displayClock, displayNumber } from './displayNumber';
import { productionBlocks, quickOrderPlan } from './quickOrderPlan';
import { ShareOrder } from './ShareOrder';
import { useSolver } from './useSolver';
import { SolveProgress } from './SolveProgress';
import { useT } from './i18n';
import { statusText } from './statusText';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { errorText } from './i18n/errorText';
import './quickOrder.css';

interface QuickOrderProps {
  catalog: Catalog;
  open: boolean;
  onToggle: (open: boolean) => void;
  onAdvanced: (plan: Plan) => void;
}
export function QuickOrder({ catalog, open, onToggle, onAdvanced }: QuickOrderProps) {
  const t = useT();
  const [productId, setProductId] = useState('iron-plate');
  const [text, setText] = useState('20');
  const [submitted, setSubmitted] = useState<Plan | null>(null);
  const id = useId();
  const product = catalog.items.find(item => item.id === productId) ?? catalog.items[0];
  const rate = Number(text.trim().replace(',', '.'));
  const valid = /^[\d.,]+$/.test(text.trim()) && Number.isFinite(rate) && rate >= 1e-6 && rate <= 1e9;
  const productName = gameName('item', product.id, product.name);
  const plan = useMemo(() => valid ? quickOrderPlan(catalog, product, rate, productName) : null, [catalog, product, rate, valid, productName]);

  return <section className="panel quick-order" aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'}><button type="button" className="quick-order-toggle" aria-expanded={open} aria-controls={id}
      onClick={() => { onToggle(!open); setSubmitted(null); }}>
      <Calculator size={19} aria-hidden="true" />{t.quickOrder.title}<ChevronDown size={18} aria-hidden="true" />
    </button></h2>
    <div id={id} hidden={!open} className="quick-order-content">
      <div className="quick-order-fields">
        <div><span className="field-label">{t.quickOrder.product}</span>
          <ItemSelect label={t.quickOrder.productLabel} items={catalog.items} value={product.id}
            onChange={value => { setProductId(value); setSubmitted(null); }} />
        </div>
        <form onSubmit={event => { event.preventDefault(); if (plan) setSubmitted(plan); }}>
          <label><span className="field-label">{t.quickOrder.ratePerMinute}</span>
            <span className="number-field"><input type="text" inputMode="decimal" aria-label={t.quickOrder.ratePerMinute}
              aria-invalid={!valid} aria-describedby={!valid ? id + '-error' : undefined} value={text}
              onChange={event => { setText(event.target.value); setSubmitted(null); }} /><span>{unit(product)}</span></span>
          </label>
          <button type="submit" className="primary-button" disabled={!plan || !!submitted}>
            <Play size={15} aria-hidden="true" />{t.quickOrder.calculateOrder}
          </button>
          {!valid && <p id={id + '-error'} className="form-error" role="status">{t.quickOrder.rateRange}</p>}
        </form>
      </div>
      <p className="quick-order-assumptions">{t.quickOrder.assumptionsRaw}
        {' '}{t.quickOrder.assumptionsRest}</p>
      <small>{t.quickOrder.catalogVersion(catalog.version)}</small>
      {submitted && <OrderCalculation catalog={catalog} plan={submitted} />}
      {plan && <div className="quick-order-actions"><ShareOrder plan={plan} />
        <button type="button" className="secondary-button" onClick={() => { onToggle(false); setSubmitted(null); onAdvanced(plan); }}>
          <SlidersHorizontal size={16} aria-hidden="true" />{t.quickOrder.advanced}
        </button>
      </div>}
    </div>
  </section>;
}

export function OrderCalculation({ catalog, plan }: { catalog: Catalog; plan: Plan }) {
  return <SnapshotCalculation key={JSON.stringify(plan)} catalog={catalog} plan={plan} />;
}

function SnapshotCalculation({ catalog, plan }: { catalog: Catalog; plan: Plan }) {
  const t = useT();
  const { report, error, calculate, running, cancel, startedAt } = useSolver(catalog, plan, 'order');
  const start = useEffectEvent(() => calculate());
  useEffect(() => { start(); }, [catalog]);
  const variant = report?.variants.find(candidate => hasSolution(candidate.result)) ?? report?.variants[0];
  const paretoFailure = report?.pareto?.failures[0];
  const failure = variant ? (!hasSolution(variant.result) ? variant.result : null) : paretoFailure;
  return <section className="quick-order-result" aria-label={t.quickOrder.resultLabel}>
    <p className="sr-only" role="status">{running ? t.quickOrder.calculating : ''}</p>
    {running && <div className="quick-order-progress"><SolveProgress startedAt={startedAt} variant={null} text={t.quickOrder.calculating} />
      <button type="button" className="secondary-button" onClick={cancel}><Square size={14} aria-hidden="true" />{t.app.cancelCalculation}</button>
    </div>}
    {error && <p className="alert warning" role="status">{error}</p>}
    {variant && <>
      <p role="status" className={'status-badge ' + variant.result.status}>{statusText(variant.result, t).title}</p>
      {variant.result.searchProgress && <p>{renderMessage(variant.result.message, t)}</p>}
      {report?.pareto && <p className="hint">{t.quickOrder.paretoVariant(renderMessage(variant.label, t))}</p>}
      {hasSolution(variant.result) && <OrderSummary catalog={catalog} plan={variant.plan} result={variant.result} />}
    </>}
    {failure && <div className="alert warning"><div>
      {!variant && paretoFailure && <strong>{renderMessage(paretoFailure.label, t)} · {statusText(failure, t).title}</strong>}
      <p>{statusText(failure, t).text}</p>
      <p>{renderMessage(failure.message, t)}</p>
      {failure.status === 'infeasible' && <p>{t.quickOrder.infeasibleHint}</p>}
      {failure.status === 'unbounded' && <p>{t.quickOrder.unboundedHint}</p>}
    </div></div>}
    {!running && (error || failure) &&
      <button type="button" className="secondary-button" onClick={() => calculate()}>{t.quickOrder.retry}</button>}
  </section>;
}

function OrderSummary({ catalog, plan, result }: { catalog: Catalog; plan: Plan; result: Result }) {
  const t = useT();
  const construction = useMemo(() => {
    try {
      const model = buildConstruction(catalog, plan, result);
      return { blocks: productionBlocks(model.production), extraction: model.extraction.length > 0 };
    } catch (cause) {
      return { error: cause };
    }
  }, [catalog, plan, result]);
  const item = (id: string) => catalog.items.find(value => value.id === id);
  const itemName = (id: string) => { const entry = item(id); return entry ? gameName('item', entry.id, entry.name) : undefined; };
  const flows = (rows: ProductResult[]) => rows.map(row => {
    const product = item(row.itemId);
    return `${itemName(row.itemId) ?? row.itemId} · ${displayNumber(row.rate)} ${unit(product)}`;
  }).join(', ');
  const first = 'error' in construction ? null : construction.blocks[0];
  const machine = { catalog, flows, clockLimit: plan.settings.clock };
  const used = result.resources.filter(source => source.rate > 0);
  return <>
    <div className="quick-order-totals">
      <section><h3>{t.quickOrder.output}</h3><ul>{result.products.map(row => <li key={row.itemId}>
        <ItemIcon item={item(row.itemId)} size={25} /><span>{itemName(row.itemId)}</span>
        <strong>{displayNumber(row.rate)} {unit(item(row.itemId))}</strong>
      </li>)}</ul></section>
      <section><h3>{t.quickOrder.rawUse}</h3>{used.length ? <ul>{used.map(source => <li key={source.sourceId}>
        <ItemIcon item={item(source.itemId)} size={25} /><span>{renderMessage(sourceLabel(catalog, plan, source.sourceId, source.itemId), t)}</span>
        <strong>{displayNumber(source.rate)} {unit(item(source.itemId))}</strong>
      </li>)}</ul> : <p>{t.quickOrder.noRawNeeded}</p>}</section>
    </div>
    <section className="quick-order-block"><h3>{t.quickOrder.firstBlock}</h3>
      {'error' in construction ? <p role="alert">{errorText(construction.error, t, t.quickOrder.blockCheckFailed)}</p> : first ? <>
        {first.cyclic && <p>{t.quickOrder.cyclic}</p>}
        {first.groups.map(group => <QuickOrderMachine key={group.id} group={group} {...machine} />)}
        {construction.blocks.length > 1 && <details className="quick-order-chain">
          <summary>{t.quickOrder.fullChain(construction.blocks.length)}</summary>
          <ol>{construction.blocks.map((block, index) => <li key={index}>
            {block.cyclic && <p>{t.quickOrder.cyclic}</p>}
            {block.groups.map(group => <QuickOrderMachine key={group.id} group={group} {...machine} />)}
          </li>)}</ol>
        </details>}
      </> : <p>{plan.batch?.items.every(row => row.stock >= row.required)
        ? t.quickOrder.batchInStock
        : construction.extraction ? t.quickOrder.fromExtraction
        : used.length ? t.quickOrder.fromExternal
        : t.quickOrder.noMachines}</p>}
    </section>
  </>;
}

export function QuickOrderMachine({ group, catalog, flows, clockLimit }: { group: ConstructionGroup; catalog: Catalog; flows: (rows: ProductResult[]) => string; clockLimit: number }) {
  const t = useT();
  const building = catalog.buildings.find(entry => entry.id === group.buildingId);
  const recipe = catalog.recipes.find(entry => entry.id === group.recipeId);
  return <div className="quick-order-machine">
    <strong>{building ? gameName('building', building.id, building.name) : undefined} × {format(group.count)}</strong>
    <span>{t.quickOrder.recipeClock(recipe ? gameName('recipe', recipe.id, recipe.name) : renderMessage(group.name, t), displayClock(group.clock, clockLimit))}
      {group.activeDuty < 1 - 1e-8 && t.quickOrder.dutyShare(displayNumber(group.activeDuty * 100))}
      {!!group.somersloops && t.quickOrder.amplifiersPerMachine(group.somersloops)}
    </span>
    {group.averageInputs.length > 0 && <p>{t.quickOrder.inputs(flows(group.averageInputs))}</p>}
    {group.averageOutputs.length > 0 && <p>{t.quickOrder.outputs(flows(group.averageOutputs))}</p>}
    {group.generatedPower !== undefined && <p>{t.quickOrder.generation(format(group.generatedPower))}</p>}
  </div>;
}
