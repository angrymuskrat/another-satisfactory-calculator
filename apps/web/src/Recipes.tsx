import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import type { Plan, Recipe } from '../../../packages/domain/types';
import { RecipeSetup, type RecipeSetupProps } from './RecipeSetup';
import { buildRecipeProgress, compareRecipeProgress } from '../../../packages/domain/recipeProgress';
import { format, ItemIcon } from './controls';
import { groupRecipes, matchesRecipe, matchesState, recipeAvailability, RECIPE_STATES, type QuantityMode, type RecipeState, type SearchScope } from './recipeCatalog';
import { RecipeCard } from './RecipeCard';
import { ItemPage } from './ItemPage';
import { findItems } from './itemRecipes';
import { ItemPageContext } from './screenUrl';
import { AnalysisFeedback } from './AnalysisPanel';
import { useAnalysis } from './useAnalysis';
import { useT } from './i18n';
import { FieldHelp } from './FieldHelp';
import { gameName, nameCollator } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import type { Message } from '../../../packages/domain/messages';

const NARROW = '(max-width: 720px)';
const FOUND_ITEMS_SHOWN = 8;
export function Recipes({ catalog, plan, setPlan, store, transact, activeFactoryId, itemId, onList }: RecipeSetupProps & { itemId?: string; onList: () => void }) {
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
  const sourceNames: Record<string, string> = { all: t.recipes.source.all, hub: t.recipes.source.hub, 'hard-drive': t.recipes.source.hardDrive, mam: t.recipes.source.mam, other: t.recipes.source.other };
  const emptyConditions = [
    query.trim() && t.recipes.conditionSearch(query.trim()),
    state !== 'all' && t.recipes.conditionState(t.recipes.state[state]),
    alternateOnly && t.recipes.conditionAlternateOnly,
    category && t.recipes.conditionCategory(gameName('category', category, category)),
    source !== 'all' && t.recipes.conditionSource(sourceNames[source]),
    tree && t.recipes.conditionTree(gameName('researchTree', tree, catalog.researchTrees?.find(r => r.id === tree)?.name ?? tree)),
  ].filter((condition): condition is string => !!condition);
  const cardHeading = sort === 'category' ? 'h4' : 'h3';
  const [chosenOpen, setChosenOpen] = useState<Record<string, boolean>>({});
  const [narrowedOpen, setNarrowedOpen] = useState<Record<string, boolean>>({});
  // Раскрытое поиском не должно оставаться раскрытым: без фильтра возвращается выбор пользователя.
  useEffect(() => { if (!narrowed) setNarrowedOpen({}); }, [narrowed]);
  const item = catalog.items.find(entry => entry.id === itemId);
  const openItem = useContext(ItemPageContext);
  const foundItems = useMemo(() => findItems(catalog.items, query), [catalog, query, t]);
  const foundItemsLabelId = useId();
  const listRef = useRef<HTMLElement>(null);
  const itemShown = useRef(false);
  useEffect(() => {
    if (!item && itemShown.current && document.activeElement === document.body) listRef.current?.focus({ preventScroll: true });
    itemShown.current = !!item;
  }, [item]);
  const card = (recipe: Recipe, heading: 'h3' | 'h4' | 'h5', showProgress: boolean, currentItemId?: string) => <RecipeCard key={recipe.id} catalog={catalog} plan={plan} recipe={recipe} mode={mode} clock={clock} heading={heading} currentItemId={currentItemId}
    progress={progress.get(recipe.id)!} showProgress={showProgress}
    toggle={on => toggle([recipe.id], on)} compare={() => analysis.calculate({ kind: 'recipes', recipeIds: [recipe.id] })} running={analysis.running}
    selected={comparisonIds.includes(recipe.id)} selectionFull={comparisonIds.length >= 12}
    select={on => setComparisonIds(on ? [...comparisonIds, recipe.id] : comparisonIds.filter(id => id !== recipe.id))} />;
  const previewHint = <p className="hint">{t.recipes.previewHint(format(clock))}</p>;
  const overclockWarning = plan.world && !plan.world.overclockUnlocked && clock > 100 && <p className="alert warning">{t.recipes.overclockClosed}</p>;
  const comparison = <div className="panel analysis-panel"><button className="primary-button" disabled={!comparisonIds.length || analysis.running} onClick={() => analysis.calculate({ kind: 'recipes', recipeIds: comparisonIds })}>{t.recipes.compareSelected(comparisonIds.length)}</button>
    <p>{t.recipes.compareHint}</p>
    <p>{t.recipes.compareClock(format(plan.settings.clock))}</p>
    <AnalysisFeedback analysis={analysis} catalog={catalog} plan={plan} />
  </div>;
  return <div className="catalog-view">
    <div hidden={!!item}><RecipeSetup catalog={catalog} plan={plan} setPlan={setPlan} store={store} transact={transact} activeFactoryId={activeFactoryId} /></div>
    {item ? <ItemPage key={item.id} catalog={catalog} item={item} onList={onList} renderCard={(recipe, heading) => card(recipe, heading, true, item.id)}>
      <div className="catalog-notes">{previewHint}{overclockWarning}</div>
      {comparing && comparison}
    </ItemPage> : <section ref={listRef} tabIndex={-1} aria-label={t.recipes.listLabel} className="catalog-list">
      <div className="panel catalog-toolbar">
        <div className="search-field"><Search size={18} /><input ref={searchRef} aria-label={t.recipes.searchLabel} placeholder={t.recipes.searchPlaceholder} value={query} onChange={e => setQuery(e.target.value)} /></div>
        <button type="button" className="secondary-button catalog-filters-toggle" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen(open => !open)}><SlidersHorizontal size={16} aria-hidden="true" />{t.recipes.filtersToggle(changedFilters)}</button>
        <div className="catalog-filters" id={filtersId} hidden={!filtersOpen}>
          <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.scope}</span><select aria-label={t.recipes.scopeLabel} value={scope} onChange={e => setScope(e.target.value as SearchScope)}><option value="all">{t.recipes.scope.all}</option><option value="produces">{t.recipes.scope.produces}</option><option value="uses">{t.recipes.scope.uses}</option></select></label>
          <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.category}</span><select aria-label={t.recipes.categoryLabel} value={category} onChange={e => setCategory(e.target.value)}><option value="">{t.recipes.allCategories}</option>{catalog.categories.map(c => <option key={c} value={c}>{gameName('category', c, c)}</option>)}</select></label>
          <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.source}</span><select aria-label={t.recipes.sourceLabel} value={source} onChange={e => { setSource(e.target.value); if (e.target.value !== 'mam') setTree(''); }}>{Object.entries(sourceNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
          {source === 'mam' && <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.tree}</span><select aria-label={t.recipes.mamTreeLabel} value={tree} onChange={e => setTree(e.target.value)}><option value="">{t.recipes.allMamTrees}</option>{catalog.researchTrees?.filter(r => !r.seasonal).map(r => <option key={r.id} value={r.id}>{gameName('researchTree', r.id, r.name)}</option>)}</select></label>}
          <div className="catalog-filter catalog-state"><span className="field-label">{t.recipes.filterCaption.state}</span>
            <div className="segmented" role="group" aria-label={t.recipes.filterLabel} aria-describedby={state === 'available' ? stateHelpId : undefined}>
              {RECIPE_STATES.map(value => <button key={value} type="button" aria-pressed={state === value} onClick={() => setState(value)}>{t.recipes.state[value]}</button>)}
            </div>
            <p className="hint" id={stateHelpId} data-idle={state !== 'available' || undefined}>{t.recipes.stateAvailableHelp}</p>
          </div>
          <label className="setup-check"><input type="checkbox" checked={alternateOnly} onChange={e => setAlternateOnly(e.target.checked)} />{t.recipes.alternateOnly}</label>
          <div className="catalog-order">
            <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.sort}</span><select aria-label={t.recipes.sortLabel} value={sort} onChange={e => setSort(e.target.value)}><option value="progress">{t.recipes.sort.progress}</option><option value="name">{t.recipes.sort.name}</option><option value="category">{t.recipes.sort.category}</option></select></label>
            <label className="catalog-filter"><span className="field-label">{t.recipes.filterCaption.mode}</span><select aria-label={t.recipes.modeLabel} value={mode} onChange={e => setMode(e.target.value as QuantityMode)}><option value="cycle">{t.recipes.mode.cycle}</option><option value="minute">{t.recipes.mode.minute}</option><option value="unit">{t.recipes.mode.unit}</option></select></label>
          </div>
        </div>
      </div>
      {openItem && foundItems.length > 0 && <div className="found-items" role="group" aria-labelledby={foundItemsLabelId}>
        <span className="field-label" id={foundItemsLabelId}>{t.recipes.foundItems}</span>
        {foundItems.slice(0, FOUND_ITEMS_SHOWN).map(entry => <button key={entry.id} type="button" className="found-item" onClick={event => openItem(entry.id, event.currentTarget)}><ItemIcon item={entry} size={20} />{gameName('item', entry.id, entry.name)}</button>)}
        {foundItems.length > FOUND_ITEMS_SHOWN && <span className="hint">{t.recipes.foundItemsShown(FOUND_ITEMS_SHOWN, foundItems.length)}</span>}
      </div>}
      <div className="catalog-notes">
        {previewHint}
        <FieldHelp label={t.recipes.helpLabel}>
          <p>{sort === 'progress' ? t.recipes.sortHint.progress : sort === 'category' ? t.recipes.sortHint.category : t.recipes.sortHint.name}</p>
        </FieldHelp>
        {overclockWarning}
      </div>
      <div className="catalog-summary"><span role="status">{t.recipes.found(filtered.length, openedCount, enabledCount, catalog.recipes.length)}</span><div>
        <button className="text-button" disabled={!enableCount} onClick={() => toggleFound(true)}>{t.recipes.enableFound(enableCount)}</button>
        <button className="text-button muted" disabled={!disableCount} onClick={() => toggleFound(false)}>{t.recipes.disableFound(disableCount)}</button>
      </div></div>
      {(!narrow || comparing) && comparison}
      {groups.map((group, index) => {
        const all = group.products.flatMap(p => p.recipes);
        const key = sort + group.products[0].itemId + group.category;
        const open = narrowed ? narrowedOpen[key] ?? true : chosenOpen[key] ?? index === 0;
        const setOpen = (next: boolean) => (narrowed ? setNarrowedOpen : setChosenOpen)(current => ({ ...current, [key]: next }));
        return <RecipeGroup key={key} open={open} onOpenChange={setOpen} title={t.recipes.groupSummary(sort === 'category' ? gameName('category', group.category, group.category) : group.category, all.filter(r => recipeAvailability(catalog, plan, r, t).opened).length, all.filter(r => plan.settings.enabledRecipeIds.includes(r.id)).length, all.length)}>{() => <>
          {group.products.map(product => <section key={product.itemId}>
            {sort === 'category' && <h3>{(() => { const entry = catalog.items.find(i => i.id === product.itemId); return entry ? gameName('item', entry.id, entry.name) : product.itemId; })()}</h3>}
            <div className="recipe-grid">{product.recipes.map(recipe => card(recipe, cardHeading, sort !== 'progress'))}</div>
          </section>)}
        </>}</RecipeGroup>;
      })}
      {!filtered.length && <div className="panel empty-panel"><Search size={32} /><h2>{t.recipes.nothingFound}</h2><p>{emptyConditions.length ? t.recipes.nothingFoundBy(emptyConditions) : t.recipes.nothingFoundHint}</p>{state === 'closed' && !plan.world && <p>{t.recipes.noWorldClosed}</p>}<button type="button" className="secondary-button" onClick={resetFilters}>{t.recipes.resetFilters}</button></div>}
    </section>}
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
