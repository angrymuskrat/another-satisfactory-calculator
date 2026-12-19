import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import type { Catalog, Plan, Recipe } from '../../../packages/domain/types';
import { RecipeSetup, type RecipeSetupProps } from './RecipeSetup';
import { buildRecipeProgress, compareRecipeProgress, type RecipeProgress } from '../../../packages/domain/recipeProgress';
import { format, ItemIcon } from './controls';
import { groupRecipes, matchesRecipe, matchesState, recipeAvailability, recipeMetrics, RECIPE_STATES, type QuantityMode, type RecipeState, type SearchScope } from './recipeCatalog';
import { AnalysisFeedback } from './AnalysisPanel';
import { useAnalysis } from './useAnalysis';
import { useT } from './i18n';
import { FieldHelp } from './FieldHelp';
import { gameName, nameCollator } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import type { Message } from '../../../packages/domain/messages';

const NARROW = '(max-width: 720px)';
export function Recipes({ catalog, plan, setPlan, store, activeFactoryId }: RecipeSetupProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [state, setState] = useState<RecipeState>('all');
  const [source, setSource] = useState('all');
  const [tree, setTree] = useState('');
  const [sort, setSort] = useState('progress');
  const [alternateOnly, setAlternateOnly] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const progress = useMemo(() => buildRecipeProgress(catalog), [catalog]);
  const [scope, setScope] = useState<SearchScope>('all');
  const [mode, setMode] = useState<QuantityMode>('cycle');
  // На телефоне фильтры и пустая панель сравнения вытесняют список из первого экрана: фильтры свёрнуты, панель видна, только когда есть что сравнивать.
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  const [filtersOpen, setFiltersOpen] = useState(!narrow);
  useEffect(() => {
    const media = matchMedia(NARROW);
    const update = () => { setNarrow(media.matches); if (!media.matches) setFiltersOpen(true); };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const filtersId = useId();
  const changedFilters = [scope !== 'all', !!category, source !== 'all', !!tree, state !== 'all', alternateOnly, sort !== 'progress', mode !== 'cycle'].filter(Boolean).length;
  const clock = plan.settings.clock;
  const [comparisonIds, setComparisonIds] = useState<string[]>([]);
  const analysis = useAnalysis(catalog, plan);
  const comparing = comparisonIds.length > 0 || analysis.running || !!analysis.report || !!analysis.error;
  useEffect(() => setComparisonIds([]), [catalog, JSON.stringify(plan.world), JSON.stringify(plan.settings.enabledRecipeIds), JSON.stringify(plan.settings.enabledBuildingIds)]);
  const filtered = useMemo(() => catalog.recipes.filter(recipe => {
    const a = recipeAvailability(catalog, plan, recipe, t);
    return matchesRecipe(catalog, recipe, query, scope) && (!category || category === recipe.category)
      && (source === 'all' || progress.get(recipe.id)!.sources.some(s => s === source))
      && (!tree || progress.get(recipe.id)!.treeIds.includes(tree))
      && (!alternateOnly || recipe.alternate) && matchesState(a, state);
  }), [catalog, plan, query, category, state, alternateOnly, scope, source, tree, progress, t]);
  const groups = useMemo(() => {
    if (sort === 'category') return groupRecipes(filtered);
    const collator = nameCollator();
    const text = (message: Message) => renderMessage(message, t);
    const sorted = [...filtered].sort((a, b) => (sort === 'progress' ? compareRecipeProgress(progress.get(a.id)!, progress.get(b.id)!, text) : 0) || collator.compare(gameName('recipe', a.id, a.name), gameName('recipe', b.id, b.name)) || a.id.localeCompare(b.id));
    const sections = new Map<string, { category: string; products: { itemId: string; recipes: Recipe[] }[] }>();
    for (const recipe of sorted) {
      const p = progress.get(recipe.id)!;
      const key = sort === 'name' ? 'name' : p.groupKey;
      let group = sections.get(key);
      if (!group) { group = { category: sort === 'name' ? t.recipes.byNameGroup : `${text(p.section)} · ${text(p.step)}`, products: [{ itemId: key, recipes: [] }] }; sections.set(key, group); }
      group.products[0].recipes.push(recipe);
    }
    return [...sections.values()];
  }, [filtered, sort, progress, t]);
  const openedCount = catalog.recipes.filter(r => recipeAvailability(catalog, plan, r, t).opened).length;
  const enabledCount = catalog.recipes.filter(r => plan.settings.enabledRecipeIds.includes(r.id)).length;
  const changedBy = (ids: string[], on: boolean) => ids.filter(id => on
    ? !plan.settings.enabledRecipeIds.includes(id) && (!plan.world || plan.world.unlockedRecipeIds.includes(id))
    : plan.settings.enabledRecipeIds.includes(id));
  const ownPlan = useRef<Plan | null>(null);
  const writeEnabled = (enabled: Set<string>) => {
    const next = { ...plan, settings: { ...plan.settings, enabledRecipeIds: [...enabled] } };
    ownPlan.current = next;
    setPlan(next);
  };
  const toggle = (ids: string[], on: boolean) => {
    const enabled = new Set(plan.settings.enabledRecipeIds);
    for (const id of changedBy(ids, on)) {
      if (on) enabled.add(id); else enabled.delete(id);
    }
    writeEnabled(enabled);
  };
  const [bulkChange, setBulkChange] = useState<{ ids: string[]; on: boolean } | null>(null);
  // Импорт, сброс или набор из настройки подменяют план: старые ID отмены к нему не относятся.
  useEffect(() => { if (bulkChange && plan !== ownPlan.current) setBulkChange(null); }, [plan, bulkChange]);
  useEffect(() => { if (!bulkChange) return; const timer = setTimeout(() => setBulkChange(null), 10000); return () => clearTimeout(timer); }, [bulkChange]);
  const toggleFound = (on: boolean) => {
    const ids = changedBy(filtered.map(r => r.id), on);
    toggle(ids, on);
    setBulkChange({ ids, on });
  };
  // Отмена затрагивает только рецепты, изменённые последней массовой операцией.
  const undoBulk = () => {
    if (!bulkChange) return;
    const enabled = new Set(plan.settings.enabledRecipeIds);
    for (const id of bulkChange.ids) { if (bulkChange.on) enabled.delete(id); else enabled.add(id); }
    writeEnabled(enabled);
    setBulkChange(null);
  };
  const enableCount = changedBy(filtered.map(r => r.id), true).length;
  const disableCount = changedBy(filtered.map(r => r.id), false).length;
  const narrowed = !!query.trim() || !!category || state !== 'all' || alternateOnly || source !== 'all' || !!tree;
  const resetFilters = () => {
    setQuery(''); setScope('all'); setCategory(''); setSource('all'); setTree(''); setState('all'); setAlternateOnly(false);
    searchRef.current?.focus();
  };
  const stateHelpId = useId();
  const sourceNames: Record<string, string> = { hub: t.recipes.source.hub, 'hard-drive': t.recipes.source.hardDrive, mam: t.recipes.source.mam, other: t.recipes.source.other };
  const emptyConditions = [
    query.trim() && t.recipes.conditionSearch(query.trim()),
    state !== 'all' && t.recipes.conditionState(t.recipes.state[state]),
    alternateOnly && t.recipes.conditionAlternateOnly,
    category && t.recipes.conditionCategory(gameName('category', category, category)),
    source !== 'all' && t.recipes.conditionSource(sourceNames[source] ?? source),
    tree && t.recipes.conditionTree(gameName('researchTree', tree, catalog.researchTrees?.find(r => r.id === tree)?.name ?? tree)),
  ].filter((condition): condition is string => !!condition);
  const cardHeading = sort === 'category' ? 'h4' : 'h3';
  const [chosenOpen, setChosenOpen] = useState<Record<string, boolean>>({});
  const [narrowedOpen, setNarrowedOpen] = useState<Record<string, boolean>>({});
  // Раскрытое поиском не должно оставаться раскрытым: без фильтра возвращается выбор пользователя.
  useEffect(() => { if (!narrowed) setNarrowedOpen({}); }, [narrowed]);
  return <div className="catalog-view">
    <RecipeSetup catalog={catalog} plan={plan} setPlan={setPlan} store={store} activeFactoryId={activeFactoryId} />
    <div className="panel catalog-toolbar">
      <div className="search-field"><Search size={18} /><input ref={searchRef} aria-label={t.recipes.searchLabel} placeholder={t.recipes.searchPlaceholder} value={query} onChange={e => setQuery(e.target.value)} /></div>
      <button type="button" className="secondary-button catalog-filters-toggle" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen(open => !open)}><SlidersHorizontal size={16} aria-hidden="true" />{t.recipes.filtersToggle(changedFilters)}</button>
      <div className="catalog-filters" id={filtersId} hidden={!filtersOpen}>
        <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.scope}</span><select aria-label={t.recipes.scopeLabel} value={scope} onChange={e => setScope(e.target.value as SearchScope)}><option value="all">{t.recipes.scope.all}</option><option value="produces">{t.recipes.scope.produces}</option><option value="uses">{t.recipes.scope.uses}</option></select></label>
        <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.category}</span><select aria-label={t.recipes.categoryLabel} value={category} onChange={e => setCategory(e.target.value)}><option value="">{t.recipes.allCategories}</option>{catalog.categories.map(c => <option key={c} value={c}>{gameName('category', c, c)}</option>)}</select></label>
        <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.source}</span><select aria-label={t.recipes.sourceLabel} value={source} onChange={e => { setSource(e.target.value); if (e.target.value !== 'mam') setTree(''); }}><option value="all">{t.recipes.source.all}</option><option value="hub">{t.recipes.source.hub}</option><option value="hard-drive">{t.recipes.source.hardDrive}</option><option value="mam">{t.recipes.source.mam}</option><option value="other">{t.recipes.source.other}</option></select></label>
        {source === 'mam' && <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.tree}</span><select aria-label={t.recipes.mamTreeLabel} value={tree} onChange={e => setTree(e.target.value)}><option value="">{t.recipes.allMamTrees}</option>{catalog.researchTrees?.filter(r => !r.seasonal).map(r => <option key={r.id} value={r.id}>{gameName('researchTree', r.id, r.name)}</option>)}</select></label>}
        <div className="catalog-filter catalog-state"><span className="field-label">{t.recipes.filterCaption.state}</span>
          <div className="segmented" role="group" aria-label={t.recipes.filterLabel} aria-describedby={state === 'available' ? stateHelpId : undefined}>
            {RECIPE_STATES.map(value => <button key={value} type="button" aria-pressed={state === value} onClick={() => setState(value)}>{t.recipes.state[value]}</button>)}
          </div>
        </div>
        {state === 'available' && <p className="hint catalog-state-help" id={stateHelpId}>{t.recipes.stateAvailableHelp}</p>}
        <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.sort}</span><select aria-label={t.recipes.sortLabel} value={sort} onChange={e => setSort(e.target.value)}><option value="progress">{t.recipes.sort.progress}</option><option value="name">{t.recipes.sort.name}</option><option value="category">{t.recipes.sort.category}</option></select></label>
        <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.mode}</span><select aria-label={t.recipes.modeLabel} value={mode} onChange={e => setMode(e.target.value as QuantityMode)}><option value="cycle">{t.recipes.mode.cycle}</option><option value="minute">{t.recipes.mode.minute}</option><option value="unit">{t.recipes.mode.unit}</option></select></label>
        <label className="setup-check"><input type="checkbox" checked={alternateOnly} onChange={e => setAlternateOnly(e.target.checked)} />{t.recipes.alternateOnly}</label>
      </div>
    </div>
    <div className="catalog-notes">
      <p className="hint">{t.recipes.previewHint(format(clock))}</p>
      <FieldHelp label={t.recipes.helpLabel}>
        <p>{sort === 'progress' ? t.recipes.sortHint.progress : sort === 'category' ? t.recipes.sortHint.category : t.recipes.sortHint.name}</p>
      </FieldHelp>
      {plan.world && !plan.world.overclockUnlocked && clock > 100 && <p className="alert warning">{t.recipes.overclockClosed}</p>}
    </div>
    <div className="catalog-summary"><span role="status">{t.recipes.found(filtered.length, openedCount, enabledCount, catalog.recipes.length)}</span><div>
      <button className="text-button" disabled={!enableCount} onClick={() => toggleFound(true)}>{t.recipes.enableFound(enableCount)}</button>
      <button className="text-button muted" disabled={!disableCount} onClick={() => toggleFound(false)}>{t.recipes.disableFound(disableCount)}</button>
    </div></div>
    {(!narrow || comparing) && <div className="panel analysis-panel"><button className="primary-button" disabled={!comparisonIds.length || analysis.running} onClick={() => analysis.calculate({ kind: 'recipes', recipeIds: comparisonIds })}>{t.recipes.compareSelected(comparisonIds.length)}</button>
      <p>{t.recipes.compareHint}</p>
      <p>{t.recipes.compareClock(format(plan.settings.clock))}</p>
      <AnalysisFeedback analysis={analysis} catalog={catalog} plan={plan} />
    </div>}
    {groups.map((group, index) => {
      const all = group.products.flatMap(p => p.recipes);
      const key = sort + group.products[0].itemId + group.category;
      const open = narrowed ? narrowedOpen[key] ?? true : chosenOpen[key] ?? index === 0;
      const setOpen = (next: boolean) => (narrowed ? setNarrowedOpen : setChosenOpen)(current => ({ ...current, [key]: next }));
      return <RecipeGroup key={key} open={open} onOpenChange={setOpen} title={t.recipes.groupSummary(sort === 'category' ? gameName('category', group.category, group.category) : group.category, all.filter(r => recipeAvailability(catalog, plan, r, t).opened).length, all.filter(r => plan.settings.enabledRecipeIds.includes(r.id)).length, all.length)}>{() => <>
        {group.products.map(product => <section key={product.itemId}>
          {sort === 'category' && <h3>{(() => { const entry = catalog.items.find(i => i.id === product.itemId); return entry ? gameName('item', entry.id, entry.name) : product.itemId; })()}</h3>}
          <div className="recipe-grid">{product.recipes.map(recipe => <RecipeCard key={recipe.id} catalog={catalog} plan={plan} recipe={recipe} mode={mode} clock={clock} heading={cardHeading}
            progress={progress.get(recipe.id)!} showProgress={sort !== 'progress'}
            toggle={on => toggle([recipe.id], on)} compare={() => analysis.calculate({ kind: 'recipes', recipeIds: [recipe.id] })} running={analysis.running}
            selected={comparisonIds.includes(recipe.id)} selectionFull={comparisonIds.length >= 12}
            select={on => setComparisonIds(on ? [...comparisonIds, recipe.id] : comparisonIds.filter(id => id !== recipe.id))} />)}</div>
        </section>)}
      </>}</RecipeGroup>;
    })}
    {!filtered.length && <div className="panel empty-panel"><Search size={32} /><h2>{t.recipes.nothingFound}</h2><p>{emptyConditions.length ? t.recipes.nothingFoundBy(emptyConditions) : t.recipes.nothingFoundHint}</p>{state === 'closed' && !plan.world && <p>{t.recipes.noWorldClosed}</p>}<button type="button" className="secondary-button" onClick={resetFilters}>{t.recipes.resetFilters}</button></div>}
    {bulkChange && <div className="toast" role="status">{bulkChange.on ? t.recipes.bulkEnabled(bulkChange.ids.length) : t.recipes.bulkDisabled(bulkChange.ids.length)}<button type="button" className="text-button" onClick={undoBulk}>{t.recipes.undo}</button></div>}
  </div>;
}

function RecipeGroup({ title, open, onOpenChange, children }: { title: string; open: boolean; onOpenChange: (open: boolean) => void; children: () => ReactNode }) {
  // Свёрнутая группа не строит карточки: все группы вместе — более десяти тысяч узлов DOM.
  return <details className="panel recipe-group" open={open} onToggle={event => { if (event.currentTarget.open !== open) onOpenChange(event.currentTarget.open); }}>
    <summary><h2 className="recipe-group-title">{title}</h2></summary>
    {open && children()}
  </details>;
}
function ManufacturingRecipeCard({ catalog, plan, recipe, mode, clock, toggle, compare, running, selected, selectionFull, select, progress, showProgress, heading: Heading }: {
  progress: RecipeProgress; showProgress: boolean; heading: 'h3' | 'h4';
  catalog: Catalog; plan: Plan; recipe: Recipe; mode: QuantityMode; clock: number;
  toggle: (on: boolean) => void; compare: () => void; running: boolean; selected: boolean; selectionFull: boolean; select: (on: boolean) => void;
}) {
  const t = useT();
  const [outputId, setOutputId] = useState(recipe.outputs[0].itemId);
  const a = recipeAvailability(catalog, plan, recipe, t);
  const metrics = recipeMetrics(catalog, recipe, clock, mode, outputId);
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const itemName = (id: string) => { const entry = item(id); return entry ? gameName('item', entry.id, entry.name) : undefined; };
  const buildingName = (() => { const entry = catalog.buildings.find(b => b.id === recipe.buildingId); return entry ? gameName('building', entry.id, entry.name) : undefined; })();
  const quantityUnit = (id: string) => (item(id)?.fluid ? t.recipes.unitFluid : t.recipes.unitSolid) + (mode === 'minute' ? t.recipes.perMinute : '');
  const comparable = a.opened && a.buildingOpened && a.buildingEnabled;
  const flow = (list: typeof metrics.inputs) => list.map(i => <span key={i.itemId}><ItemIcon item={item(i.itemId)} size={20} />{format(i.amount, 3)} {quantityUnit(i.itemId)} {itemName(i.itemId)}</span>);
  return <article className={'recipe-card' + (a.enabled ? ' enabled' : '') + (a.opened ? '' : ' closed')}>
    <div className="recipe-row">
      <ItemIcon item={item(recipe.outputs[0].itemId)} size={36} />
      <div className="recipe-title"><Heading>{gameName('recipe', recipe.id, recipe.name)}</Heading><small>{t.recipes.cardSubtitle(buildingName ?? '', format(recipe.seconds * 100 / clock), format(clock))}</small>
        {(recipe.alternate || !a.opened || selected) && <span className="recipe-tags">{recipe.alternate && <span className="alt">{t.recipes.tagAlternate}</span>}{!a.opened && <span className="unavailable">{t.recipes.tagClosed}</span>}{selected && <span>{t.recipes.tagCompared}</span>}</span>}</div>
      <div className="recipe-flow"><span className="sr-only">{t.recipes.flowIn}</span><span className="recipe-flow-side">{flow(metrics.inputs)}</span><span className="recipe-flow-arrow" aria-hidden="true">→</span><span className="sr-only">{t.recipes.flowOut}</span><span className="recipe-flow-side">{flow(metrics.outputs)}</span></div>
      <span className="recipe-power">{t.recipes.power(format(metrics.power, 3))}{metrics.estimated ? '*' : ''}</span>
      <label className="switch"><input type="checkbox" aria-label={t.recipes.enableRecipe(gameName('recipe', recipe.id, recipe.name))} checked={a.enabled} disabled={!a.opened && !a.enabled} onChange={e => toggle(e.target.checked)} /><span /></label>
    </div>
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

function RecipeCard(props: Parameters<typeof ManufacturingRecipeCard>[0]) {
  const t = useT();
  const { recipe, catalog, plan, toggle, heading: Heading } = props;
  if (!recipe.generation) return <ManufacturingRecipeCard {...props} />;
  const availability = recipeAvailability(catalog, plan, recipe, t);
  const recipeName = gameName('recipe', recipe.id, recipe.name);
  const flows = (list: typeof recipe.inputs) => list.map(i => { const entry = catalog.items.find(x => x.id === i.itemId); return `${entry ? gameName('item', entry.id, entry.name) : undefined}: ${format(i.amount, 4)}`; }).join(', ');
  return <article className="panel recipe-card"><Heading>{recipeName}</Heading>
    <label className="inline-check"><input type="checkbox" aria-label={t.recipes.enableRecipe(recipeName)} checked={availability.enabled} disabled={!availability.opened && !availability.enabled} onChange={e => toggle(e.target.checked)} />{t.recipes.allowGeneration}</label>
    <p>{t.recipes.generationOutput(format(recipe.generation.power))}</p>
    <p>{t.recipes.generationUse(flows(recipe.inputs))}</p>
    {!!recipe.outputs.length && <p>{t.recipes.generationWaste(flows(recipe.outputs))}</p>}
    <p className="hint">{t.recipes.generationHint}</p>
    {availability.reasons.map(reason => <p key={reason}>{reason}</p>)}
  </article>;
}
