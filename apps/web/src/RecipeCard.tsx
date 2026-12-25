import { Fragment, useState } from 'react';
import type { Catalog, Plan, Recipe } from '../../../packages/domain/types';
import type { RecipeProgress } from '../../../packages/domain/recipeProgress';
import { format, ItemIcon } from './controls';
import { recipeAvailability, recipeMetrics, type QuantityMode } from './recipeCatalog';
import { ItemLink } from './ItemLink';
import { AlternateEffectNote } from './AlternateEffectNote';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

function ItemName({ catalog, id, currentItemId }: { catalog: Catalog; id: string; currentItemId?: string }) {
  return id === currentItemId ? <>{gameName('item', id, id)}</> : <ItemLink catalog={catalog} itemId={id} />;
}

function ManufacturingRecipeCard({ catalog, plan, recipe, mode, clock, toggle, compare, running, selected, selectionFull, select, progress, showProgress, heading: Heading, currentItemId }: {
  progress: RecipeProgress; showProgress: boolean; heading: 'h3' | 'h4' | 'h5'; currentItemId?: string;
  catalog: Catalog; plan: Plan; recipe: Recipe; mode: QuantityMode; clock: number;
  toggle: (on: boolean) => void; compare: () => void; running: boolean; selected: boolean; selectionFull: boolean; select: (on: boolean) => void;
}) {
  const t = useT();
  const [outputId, setOutputId] = useState(recipe.outputs.find(output => output.itemId === currentItemId)?.itemId ?? recipe.outputs[0].itemId);
  const a = recipeAvailability(catalog, plan, recipe, t);
  const metrics = recipeMetrics(catalog, recipe, clock, mode, outputId);
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const itemName = (id: string) => { const entry = item(id); return entry ? gameName('item', entry.id, entry.name) : undefined; };
  const buildingName = (() => { const entry = catalog.buildings.find(b => b.id === recipe.buildingId); return entry ? gameName('building', entry.id, entry.name) : undefined; })();
  const quantityUnit = (id: string) => (item(id)?.fluid ? t.recipes.unitFluid : t.recipes.unitSolid) + (mode === 'minute' ? t.recipes.perMinute : '');
  const comparable = a.opened && a.buildingOpened && a.buildingEnabled;
  const flow = (list: typeof metrics.inputs) => list.map(i => <span key={i.itemId}><ItemIcon item={item(i.itemId)} size={20} />{format(i.amount, 3)} {quantityUnit(i.itemId)} <ItemName catalog={catalog} id={i.itemId} currentItemId={currentItemId} /></span>);
  return <article className={'recipe-card' + (a.enabled ? ' enabled' : '') + (a.opened ? '' : ' closed')}>
    <div className="recipe-row">
      <ItemIcon item={item(recipe.outputs[0].itemId)} size={36} />
      <div className="recipe-title"><Heading>{gameName('recipe', recipe.id, recipe.name)}</Heading><small>{t.recipes.cardSubtitle(buildingName ?? '', format(recipe.seconds * 100 / clock), format(clock))}</small>
        {(recipe.alternate || !a.opened || selected) && <span className="recipe-tags">{recipe.alternate && <span className="alt">{t.recipes.tagAlternate}</span>}{!a.opened && <span className="unavailable">{t.recipes.tagClosed}</span>}{selected && <span>{t.recipes.tagCompared}</span>}</span>}</div>
      <div className="recipe-flow"><span className="sr-only">{t.recipes.flowIn}</span><span className="recipe-flow-side">{flow(metrics.inputs)}</span><span className="recipe-flow-arrow" aria-hidden="true">→</span><span className="sr-only">{t.recipes.flowOut}</span><span className="recipe-flow-side">{flow(metrics.outputs)}</span></div>
      <span className="recipe-power">{t.recipes.power(format(metrics.power, 3))}{metrics.estimated ? '*' : ''}</span>
      <label className="switch"><input type="checkbox" aria-label={t.recipes.enableRecipe(gameName('recipe', recipe.id, recipe.name))} checked={a.enabled} disabled={!a.opened && !a.enabled} onChange={e => toggle(e.target.checked)} /><span /></label>
    </div>
    {currentItemId !== undefined && recipe.alternate && <AlternateEffectNote plan={plan} recipe={recipe} />}
    <details className="recipe-more"><summary>{t.recipes.moreAndCompare}</summary>
      <div className="recipe-tags"><span>{gameName('category', recipe.category, recipe.category)}</span>{plan.world && <span>{a.opened ? t.recipes.openedInWorld : t.recipes.tagClosed}</span>}<span>{a.enabled ? t.recipes.enabledInPlan : t.recipes.disabledInPlan}</span></div>
      {showProgress && <p className="hint">{renderMessage(progress.section, t)} · {renderMessage(progress.step, t)}</p>}
      {progress.unlockIds.length > 1 && <details><summary>{t.recipes.allUnlockPaths}</summary><ul>{progress.unlockIds.map(id => { const unlock = catalog.unlocks?.find(u => u.id === id); return <li key={id}>{unlock ? gameName('schematic', unlock.id, unlock.name) : id}</li>; })}</ul></details>}
      {a.reasons.length > 0 && <ul className="muted">{a.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {recipe.outputs.length > 1 && <label>{t.recipes.normalizeBy}<select aria-label={t.recipes.normalizeLabel(gameName('recipe', recipe.id, recipe.name))} value={outputId} onChange={e => setOutputId(e.target.value)}>{recipe.outputs.map(o => <option key={o.itemId} value={o.itemId}>{itemName(o.itemId) ?? o.itemId}</option>)}</select></label>}
      {mode === 'unit' && <p>{t.recipes.perUnitNote(item(outputId)?.fluid ? t.recipes.unitFluid : t.recipes.unitSolid, itemName(outputId) ?? '')}</p>}
      <p>{t.recipes.energyLine(format(metrics.power, 3), format(metrics.energyPerUnit, 4), item(outputId)?.fluid ? t.recipes.unitFluid : t.recipes.unitSolid, itemName(outputId) ?? '')}{metrics.estimated ? t.recipes.estimatedPower : ''}</p>
      <div className="recipe-actions"><button className="secondary-button" disabled={running || !comparable} onClick={compare} aria-label={t.recipes.compareForFactory(gameName('recipe', recipe.id, recipe.name))}>{a.enabled ? t.recipes.compareWithout : t.recipes.compareFor}</button>
      <label><input type="checkbox" aria-label={t.recipes.selectForJoint(gameName('recipe', recipe.id, recipe.name))} checked={selected} disabled={running || !comparable || (!selected && selectionFull)} onChange={e => select(e.target.checked)} /> {t.recipes.jointCompare}</label></div>
    </details>
  </article>;
}

export function RecipeCard(props: Parameters<typeof ManufacturingRecipeCard>[0]) {
  const t = useT();
  const { recipe, catalog, plan, toggle, heading: Heading, currentItemId } = props;
  if (!recipe.generation) return <ManufacturingRecipeCard {...props} />;
  const availability = recipeAvailability(catalog, plan, recipe, t);
  const recipeName = gameName('recipe', recipe.id, recipe.name);
  const flows = (list: typeof recipe.inputs) => list.map((i, index) => <Fragment key={i.itemId}>{index > 0 && ', '}<ItemName catalog={catalog} id={i.itemId} currentItemId={currentItemId} />: {format(i.amount, 4)}</Fragment>);
  return <article className="panel recipe-card"><Heading>{recipeName}</Heading>
    <label className="inline-check"><input type="checkbox" aria-label={t.recipes.enableRecipe(recipeName)} checked={availability.enabled} disabled={!availability.opened && !availability.enabled} onChange={e => toggle(e.target.checked)} />{t.recipes.allowGeneration}</label>
    <p>{t.recipes.generationOutput(format(recipe.generation.power))}</p>
    <p>{t.recipes.generationUse(flows(recipe.inputs))}</p>
    {!!recipe.outputs.length && <p>{t.recipes.generationWaste(flows(recipe.outputs))}</p>}
    <p className="hint">{t.recipes.generationHint}</p>
    {availability.reasons.map(reason => <p key={reason}>{reason}</p>)}
  </article>;
}
