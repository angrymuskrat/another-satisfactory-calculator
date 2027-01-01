import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { randomId } from './randomId';
import { flushSync } from 'react-dom';
import { BookOpen, ChevronRight, Download, Factory, FolderHeart, HardHat, Info, LayoutDashboard, Play, RotateCcw, Square, Upload, X } from 'lucide-react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { createDefaultPlan } from '../../../packages/domain/defaults';
import { parseCatalogPlan } from './planStorage';
import { reportCacheScope, setUserItem } from './reportCache';
import { samePlan } from './workspaceSave';
import { useFactoryAutosave } from './useFactoryAutosave';
import { SaveProblem, SaveStatus } from './SaveStatus';
import { DraftNotice } from './DraftNotice';
import { isLegacyPlanError, legacyCleanupMessage } from '../../../packages/domain/plannerCompatibility';
import catalogJson from '../../../packages/game-data/catalog.json';
import { downloadJson } from './controls';
import { Planner } from './Planner';
import { PlanResults } from './PlanResults';
import { ReportCacheNote, RestoredReportBoundary } from './ReportCacheNote';
import { useSolver } from './useSolver';
import { recalculationDone, withoutRecalculate } from './recalculation';
import { AlternatesProvider } from './AlternatesProvider';
import { isApplePlatform, useCalculateShortcut } from './useCalculateShortcut';
import { useWorldWorkspace } from './useWorldWorkspace';
import { ConstraintSummary } from './ConstraintSummary';
import { QuickOrder } from './QuickOrder';
import { SharedOrderPreview } from './SharedOrderPreview';
import { ShareOrder } from './ShareOrder';
import { messages, useLocale, useT } from './i18n';
import { lazyText, LocalizedError, NOTES_LANGUAGE, type LazyText } from './i18n/localized';
import type { LocaleId } from './i18n/locales';
import { LanguageSwitch } from './LanguageSwitch';
import { errorText } from './i18n/errorText';
import { registerCatalogNames } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { lazyScreen } from './lazyScreen';
import { ConstructionViewContext, ItemPageContext, readScreenUrl, screenHref, type OpenItem, type ScreenState } from './screenUrl';
import { focusMainIfLost, placeIn, placeOf, restorePlace, withPlace, type ScreenPlace } from './screenPlace';
import type { ConstructionView } from './Construction';
const Recipes = lazyScreen(() => import('./Recipes').then(m => m.Recipes));
const Technologies = lazyScreen(() => import('./Technologies').then(m => m.Technologies));
const Profiles = lazyScreen(() => import('./Profiles').then(m => m.Profiles));
const Worlds = lazyScreen(() => import('./Worlds').then(m => m.Worlds));
const SplitterSchemes = lazyScreen(() => import('./SplitterSchemes').then(m => m.SplitterSchemes));

const catalog = catalogJson as Catalog;
registerCatalogNames(catalog);
const DRAFT_KEY = 'ficsit-plan-v1';
const nav = [{ id: 'planner', icon: LayoutDashboard }, { id: 'results', icon: HardHat }, { id: 'recipes', icon: BookOpen }, { id: 'splitters', icon: BookOpen }, { id: 'technologies', icon: Factory }, { id: 'worlds', icon: FolderHeart }, { id: 'profiles', icon: FolderHeart }] as const;
type Tab = typeof nav[number]['id'];
const personalOnly = (screen: Tab) => screen === 'worlds' || screen === 'profiles';
function loadPersonalDraft(fallback?: Plan) {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) return parseCatalogPlan(JSON.parse(raw), catalog);
  } catch { /* Проверка черновика ниже объяснит ошибку и сохранит исходные данные. */ }
  return fallback ?? createDefaultPlan(catalog, messages().app.firstPlanName);
}

export function App() {
  const t = useT();
  const locale = useLocale();
  const [activeFactoryId, setActiveFactoryId] = useState<string | null>(null);
  const [orderHash, setOrderHash] = useState(() => location.hash.startsWith('#order=') ? location.hash : '');
  const [personalSession, setPersonalSession] = useState<{ plan: Plan; tab: Tab; item?: string; factoryId: string | null; hash: string; scope: string } | null>(null);
  const preview = !!orderHash && personalSession?.hash !== orderHash;
  const isolated = !!personalSession || preview;
  const worldStore = useWorldWorkspace(catalog, !isolated);
  const [draftIssue, setDraftIssue] = useState<LazyText | null>(null);
  const enteredViaLink = useRef(!!orderHash);
  const [plan, setPlan] = useState<Plan>(() => orderHash ? createDefaultPlan(catalog, t.app.firstPlanName) : loadPersonalDraft());
  const [{ screen: tab, view, item, place, fromHistory }, setScreen] = useState<ScreenState & { place?: ScreenPlace; fromHistory?: boolean }>(() => orderHash ? { screen: 'planner', view: 'instruction' } : readScreenUrl(location.search));
  const setTab = (screen: Tab, itemId?: string) => setScreen(state => ({ screen, view: state.view, ...(itemId && { item: itemId }) }));
  const openItem = useCallback<OpenItem>((itemId, from) => {
    // До смены экрана: с `pushState` браузер запоминает прокрутку покинутой записи и на «Назад» возвращает её сам, поверх нашей.
    history.replaceState(withPlace(history.state, placeOf(from)), '');
    history.pushState(withPlace(history.state, undefined), '', screenHref({ ...readScreenUrl(location.search), screen: 'recipes', item: itemId }, location));
    setTab('recipes', itemId);
  }, []);
  const [toast, setToast] = useState<LazyText | null>(null);
  const autosave = useFactoryAutosave({ catalog, store: worldStore, factoryId: activeFactoryId, setFactoryId: setActiveFactoryId, plan, setPlan,
    enabled: !isolated, loadDraft: loadPersonalDraft, onMissing: () => setToast(lazyText(m => m.saveStatus.factoryMissing)) });
  const activeFactory = worldStore.workspace.factories.find(f => f.id === activeFactoryId);
  const draftUnsaved = !activeFactoryId && !samePlan({ ...plan, name: '' }, { ...createDefaultPlan(catalog), name: '' });
  const setView = (next: ConstructionView) => setScreen(state => ({ ...state, view: next }));
  const constructionView = useMemo(() => ({ view, onView: setView }), [view]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [draftAsked, setDraftAsked] = useState(false);
  const showDraft = () => { setDraftAsked(true); setQuickOpen(false); setTab('planner'); };
  const draftOffered = !!worldStore.ownerId || !!worldStore.workspace.worlds.length || draftAsked;
  // «Миры» держат несохранённый ввод в своём состоянии: после первого открытия экран остаётся смонтированным.
  const [worldsOpened, setWorldsOpened] = useState(false);
  useEffect(() => { if (tab === 'worlds') setWorldsOpened(true); }, [tab]);
  const quickOnly = quickOpen && tab === 'planner' && !isolated;
  async function openOrder(next: Plan) {
    if (await autosave.secure() === 'lost') { setToast(lazyText(m => m.saveStatus.leaveBlocked)); return; }
    setPersonalSession(previous => ({
      plan: previous?.plan ?? plan, tab: previous?.tab ?? tab, item: previous ? previous.item : item,
      factoryId: previous ? previous.factoryId : activeFactoryId, hash: orderHash, scope: randomId(),
    }));
    setActiveFactoryId(null);
    setPlan(next);
    setTab('planner');
    window.scrollTo({ top: 0 });
  }
  function restoreSession() {
    if (enteredViaLink.current) {
      enteredViaLink.current = false;
      setPlan(loadPersonalDraft());
      setActiveFactoryId(null);
      setTab('planner');
    } else if (personalSession) {
      setActiveFactoryId(personalSession.factoryId);
      setPlan(personalSession.factoryId ? personalSession.plan : loadPersonalDraft(personalSession.plan));
      setTab(personalSession.tab, personalSession.item);
    } else if (!activeFactoryId) {
      setPlan(loadPersonalDraft(plan));
    }
    setPersonalSession(null);
    setOrderHash('');
  }
  function closeOrder() {
    if (location.hash.startsWith('#order=')) history.replaceState(history.state, '', location.pathname + location.search);
    restoreSession();
  }
  async function openOrderLink() {
    if (await autosave.secure() === 'lost') {
      setToast(lazyText(m => m.saveStatus.leaveBlocked));
      history.replaceState(history.state, '', location.pathname + location.search);
    } else if (location.hash.startsWith('#order=')) setOrderHash(location.hash);
  }
  useEffect(() => {
    const navigate = () => {
      if (location.hash.startsWith('#order=')) void openOrderLink();
      else if (orderHash && (!personalSession || !location.hash)) restoreSession();
      else if (orderHash) history.replaceState(history.state, '', location.pathname + location.search + orderHash);
    };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, [orderHash, personalSession]);
  useEffect(() => {
    if (place) return restorePlace(place);
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (fromHistory) focusMainIfLost();
  }, [tab, item]);
  // Предпросмотр заказа изолирован от личной работы: его экраны не попадают ни в адрес, ни в историю.
  useEffect(() => {
    if (preview) return;
    const shown = readScreenUrl(location.search);
    if (shown.screen === tab && shown.view === view && shown.item === item) return;
    history.replaceState(withPlace(history.state, undefined), '');
    history.pushState(withPlace(history.state, undefined), '', screenHref({ screen: tab, view, item }, location));
  }, [tab, view, item, preview]);
  useEffect(() => {
    if (preview) return;
    // Адрес заменяется, а не дописывается: новая запись вернула бы «Назад» на этот же личный экран.
    const restore = () => {
      const shown = readScreenUrl(location.search);
      if (isolated && personalOnly(shown.screen)) {
        shown.screen = 'planner';
        history.replaceState(history.state, '', screenHref(shown, location));
      }
      setScreen({ ...shown, place: placeIn(history.state), fromHistory: true });
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [preview, isolated]);
  const [draftReady, setDraftReady] = useState(false);
  const [resolving, setResolving] = useState(false);
  // Нажатая кнопка исчезла вместе с полосой сбоя или стала недоступной: клавиатура продолжает с содержимого.
  const loadProblem = !isolated && !worldStore.ready && !!worldStore.error;
  const saveProblem = !isolated && activeFactoryId && !loadProblem && !autosave.loading ? autosave.problem : null;
  const locked = autosave.loading || resolving, interrupted = resolving || loadProblem || !!saveProblem, wasInterrupted = useRef(false);
  useEffect(() => {
    if (wasInterrupted.current && !locked) focusMainIfLost();
    wasInterrupted.current = interrupted || locked && wasInterrupted.current;
  }, [interrupted, locked]);
  const [resetPending, setResetPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resetTrigger = useRef<HTMLButtonElement>(null);
  const wasResetOpen = useRef(false);
  useEffect(() => { if (!resetPending && wasResetOpen.current) resetTrigger.current?.focus(); wasResetOpen.current = resetPending; }, [resetPending]);
  const constructionScope = personalSession ? JSON.stringify(['order', personalSession.scope]) : JSON.stringify([worldStore.ownerId ?? 'guest', activeFactoryId]);
  const solver = useSolver(catalog, plan, 'variants', { scope: isolated || !autosave.settled ? null : reportCacheScope(worldStore.ownerId, activeFactoryId), session: JSON.stringify([personalSession?.scope ?? null, activeFactoryId]) });
  const sidebarRef = useRef<HTMLElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    const update = () => {
      const stuck = (element: Element | null | undefined) => element instanceof HTMLElement && getComputedStyle(element).position === 'sticky' ? element.offsetHeight : 0;
      const rail = stuck(sidebar), line = topbarRef.current?.firstElementChild;
      document.documentElement.style.setProperty('--rail-height', rail + 'px');
      document.documentElement.style.setProperty('--sticky-top', rail + stuck(topbarRef.current) + stuck(line) + 'px');
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(sidebar);
    for (const element of [topbarRef.current, topbarRef.current?.firstElementChild]) if (element) observer.observe(element);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [preview]);
  const planTabs = tab === 'planner' || tab === 'results';
  const recalculated = !isolated && recalculationDone({ factory: activeFactory, plan, saved: autosave.state.kind === 'saved', solver });
  useEffect(() => {
    if (recalculated && activeFactoryId) void worldStore.update(current => withoutRecalculate(current, activeFactoryId)).catch(() => undefined);
  }, [recalculated, activeFactoryId]);
  const startCalculation = () => { setTab('results'); solver.calculate(); };
  const shortcutActive = !locked && planTabs && !quickOnly && !resetPending && !solver.running && !preview;
  useCalculateShortcut(shortcutActive, startCalculation);
  // Мобильные вкладки прокручиваются вбок: активная видна, у скрытого края — затухание.
  const navRef = useRef<HTMLElement>(null);
  const updateNavEdges = () => {
    const element = navRef.current;
    if (!element) return;
    element.dataset.overflowStart = String(element.scrollLeft > 2);
    element.dataset.overflowEnd = String(element.scrollLeft + element.clientWidth < element.scrollWidth - 2);
  };
  useEffect(() => {
    const element = navRef.current;
    if (!element) return;
    const observer = new ResizeObserver(updateNavEdges);
    observer.observe(element);
    return () => observer.disconnect();
  }, [preview]);
  useEffect(() => {
    const element = navRef.current, active = element?.querySelector<HTMLElement>('[aria-current="page"]');
    if (element && active && element.scrollWidth > element.clientWidth) element.scrollTo({ left: active.offsetLeft - (element.clientWidth - active.offsetWidth) / 2, behavior: 'instant' });
    updateNavEdges();
  }, [tab, preview]);
  useEffect(() => { if (isolated) { setDraftReady(false); return; } try { const raw = localStorage.getItem(DRAFT_KEY); if (raw) parseCatalogPlan(JSON.parse(raw), catalog); setDraftReady(true); } catch (error) { if (isLegacyPlanError(error)) { try { localStorage.removeItem(DRAFT_KEY); setDraftIssue(lazyText(m => renderMessage(legacyCleanupMessage, m))); setDraftReady(true); } catch { setDraftIssue(lazyText(m => m.app.draftRemoveBlocked)); } } else setDraftIssue(lazyText(m => m.app.draftLoadFailed)); } }, [isolated]);
  useEffect(() => { if (isolated || !draftReady || activeFactoryId) return; try { setUserItem(localStorage, DRAFT_KEY, JSON.stringify(plan)); } catch { setDraftIssue(lazyText(m => m.app.draftSaveBlocked)); } }, [plan, draftReady, activeFactoryId, isolated]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 5000); return () => clearTimeout(timer); }, [toast]);
  const wantedLocale = useRef<{ owner: string; id: LocaleId } | null>(null);
  const [localeChoices, setLocaleChoices] = useState(0);
  const rememberLocale = (id: LocaleId) => {
    if (!worldStore.ownerId) return;
    wantedLocale.current = { owner: worldStore.ownerId, id };
    setLocaleChoices(count => count + 1);
  };
  // A choice made while a save is in flight is compared with the workspace that save returns, so the account ends on the last choice.
  useEffect(() => {
    const wanted = wantedLocale.current;
    if (!wanted || !worldStore.ready || worldStore.busy) return;
    if (wanted.owner !== worldStore.ownerId || worldStore.workspace.locale === wanted.id) { wantedLocale.current = null; return; }
    worldStore.update(current => ({ ...current, locale: wanted.id })).catch(error => {
      if (wantedLocale.current === wanted) wantedLocale.current = null;
      setToast(lazyText(m => errorText(error, m, m.useWorldWorkspace.saveFailed)));
    });
  }, [localeChoices, worldStore.ready, worldStore.busy, worldStore.ownerId, worldStore.workspace]);
  // Запись отчёта, стоящая в очереди за очисткой при выходе, должна увидеть уже сменившуюся область.
  const sessionChanged = () => flushSync(() => { autosave.release(); solver.reset(); setActiveFactoryId(null); setPlan(loadPersonalDraft()); void worldStore.load(); });
  const openLegacyPlan = async (next: Plan): Promise<boolean> => {
    if (!isolated && !await autosave.close()) { setToast(lazyText(m => m.saveStatus.leaveBlocked)); return false; }
    setActiveFactoryId(null); setPlan(next);
    if (!isolated) { setDraftReady(true); setDraftIssue(null); }
    return true;
  };
  /** Пока фабрика открывается, создаётся или перечитывается, экран не принимает правок: они пропали бы. */
  const exclusive = async <T,>(action: () => Promise<T>): Promise<T> => {
    setResolving(true);
    try { return await action(); } finally { setResolving(false); }
  };
  const resolveConflict = (action: () => Promise<LazyText | null>) => {
    void exclusive(action).then(notice => { if (notice) setToast(notice); }, error => setToast(lazyText(m => errorText(error, m, m.saveStatus.actionFailed))));
  };
  const saveMineAsCopy = () => resolveConflict(async () => { const { name } = await autosave.saveCopy(); return lazyText(m => m.saveStatus.copySaved(name)); });
  const exportPlan = () => {
    const preserved = !isolated && draftIssue && !draftReady ? localStorage.getItem(DRAFT_KEY) : null;
    const name = plan.name.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 70) || 'factory';
    downloadJson(preserved ?? JSON.stringify(plan, null, 2), name + '.json');
  };
  const importPlan = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new LocalizedError(m => m.app.importTooLarge);
      if (await openLegacyPlan(parseCatalogPlan(JSON.parse(await file.text()), catalog))) setToast(lazyText(m => m.app.imported));
    } catch (error) {
      setToast(lazyText(m => errorText(error, m, m.app.importFailed)));
    }
    if (inputRef.current) inputRef.current.value = '';
  };
  if (preview) return <AlternatesProvider catalog={catalog} solver={{ ...solver, selected: null }} scope={constructionScope}><SharedOrderPreview key={orderHash} hash={orderHash} catalog={catalog} onAdvanced={next => void openOrder(next)} onClose={closeOrder} /></AlternatesProvider>;
  const visibleNav = isolated ? nav.filter(link => !personalOnly(link.id)) : nav;
  return <AlternatesProvider catalog={catalog} solver={solver} scope={constructionScope}><ItemPageContext.Provider value={openItem}><div className="app-shell"><a className="skip-link" href="#main-content" inert={resetPending}>{t.app.skipLink}</a><aside className="sidebar" ref={sidebarRef} inert={resetPending}><a className="brand" href="#" onClick={e => { e.preventDefault(); setTab('planner'); }} aria-label={t.app.brandLabel}><span className="brand-mark" aria-hidden="true">{t.app.brandMark}</span><span>{t.app.brandName}<small>{t.app.brandTagline}</small></span></a><div className="workspace-label">{t.app.workspaceLabel}</div><nav aria-label={t.app.navLabel} ref={navRef} onScroll={updateNavEdges}>{visibleNav.map(link => <button key={link.id} className={tab === link.id ? 'nav-item active' : 'nav-item'} aria-label={t.app.nav[link.id].name} aria-current={tab === link.id ? 'page' : undefined} onClick={() => setTab(link.id)}><link.icon size={18} /><span className="nav-label">{t.app.nav[link.id].name}</span><span className="nav-label-short" aria-hidden="true">{t.app.nav[link.id].short}</span></button>)}</nav></aside><div className="main-shell" inert={resetPending}><header className="topbar" ref={topbarRef}><div className="topbar-line"><div className="breadcrumbs">{t.app.breadcrumbRoot}<ChevronRight size={13} /><strong>{t.app.nav[tab].name}</strong></div><div className="topbar-actions">{!isolated && (worldStore.ready || autosave.loading) && <SaveStatus onPlan={draftOffered && tab !== 'planner' ? showDraft : undefined} loading={autosave.loading} account={!!worldStore.ownerId} state={autosave.state}
      open={activeFactoryId ? { name: plan.name.trim() || activeFactory?.name || '', world: worldStore.workspace.worlds.find(w => w.id === activeFactory?.worldId)?.name ?? null } : null} />}<LanguageSwitch onChoose={rememberLocale} /></div></div>
    {saveProblem && <SaveProblem state={saveProblem} account={!!worldStore.ownerId} copyKept={autosave.copyKept} busy={resolving} onRetry={autosave.retry} onCopy={saveMineAsCopy} onFresh={() => resolveConflict(async () => { await autosave.loadFresh(); return null; })} />}
    {loadProblem && tab !== 'worlds' && <div className="save-problem" role="alert"><p>{worldStore.error}</p><button type="button" className="secondary-button" onClick={() => void worldStore.load()}>{t.saveStatus.retry}</button></div>}</header><main id="main-content" tabIndex={-1} inert={locked} className={tab === 'results' ? 'results-page' : undefined}><div className="page-heading"><h1 aria-live="polite">{t.app.nav[tab].name}</h1></div>{!isolated && <div hidden={tab !== 'planner'} inert={tab !== 'planner'}><QuickOrder catalog={catalog} open={quickOpen} onToggle={setQuickOpen} onAdvanced={next => void openOrder(next)} /></div>}{personalSession && <aside className="order-session"><span>{t.app.orderSession}</span><button type="button" className="secondary-button" onClick={closeOrder}>{t.app.backToFactory}</button></aside>}
    <div className="plan-toolbar" hidden={quickOnly} inert={quickOnly}><label className="plan-name"><Factory size={17} /><input aria-label={t.app.planNameLabel} value={plan.name} maxLength={100} onBlur={() => { if (!plan.name.trim()) setPlan({ ...plan, name: activeFactory?.name ?? t.app.defaultPlanName }); }} onChange={e => setPlan({ ...plan, name: e.target.value })} /></label><div className="toolbar-actions">{planTabs && <ShareOrder plan={plan} />}<button className="icon-button" aria-label={t.app.importJson} title={t.app.importJson} onClick={() => inputRef.current?.click()}><Upload size={17} /></button><button className="icon-button" aria-label={t.app.exportJson} title={t.app.exportJson} onClick={exportPlan}><Download size={17} /></button><button className="icon-button" ref={resetTrigger} aria-label={t.app.resetPlan} title={t.app.resetPlan} onClick={() => setResetPending(true)}><RotateCcw size={16} /></button>{tab !== 'worlds' && tab !== 'profiles' && <><span className="toolbar-divider" />{solver.running ? <button className="primary-button" onClick={solver.cancel}><Square size={15} />{t.app.cancelCalculation}</button> : <button className="primary-button" aria-keyshortcuts={shortcutActive ? 'Control+Enter Meta+Enter' : undefined} onClick={startCalculation}><Play size={15} fill="currentColor" />{t.app.calculate}{shortcutActive && <kbd className="shortcut-hint" aria-hidden="true">{isApplePlatform() ? t.app.calculateShortcutApple : t.app.calculateShortcut}</kbd>}</button>}</>}</div><input hidden ref={inputRef} type="file" accept=".json,application/json" aria-label={t.app.planFileLabel} onChange={e => void importPlan(e.target.files?.[0])} /></div>{!isolated && !autosave.loading && !activeFactoryId && worldStore.ready && tab === 'planner' && !quickOnly && draftOffered
      && <DraftNotice catalog={catalog} plan={plan} store={worldStore} exclusive={exclusive} onSaved={async id => { await autosave.open(id); const { name } = plan; setToast(lazyText(m => m.draftNotice.saved(name))); }} />}{planTabs && !quickOnly && <ConstraintSummary catalog={catalog} plan={plan} />}{!isolated && draftIssue && <div role="alert" className="alert warning">{draftIssue.render(t)}</div>}{!isolated && worldStore.notice && worldStore.notice !== draftIssue?.render(t) && <div role="alert" className="alert warning">{worldStore.notice}</div>}<div className="planner-settings" hidden={tab !== 'planner' || quickOnly} inert={tab !== 'planner' || quickOnly}><Planner catalog={catalog} plan={plan} setPlan={setPlan} /></div><div hidden={tab !== 'results'} inert={tab !== 'results'}><ReportCacheNote solver={solver} />
    <RestoredReportBoundary restored={solver.restored} onDrop={solver.dropRestored}><ConstructionViewContext.Provider value={constructionView}><PlanResults catalog={catalog} plan={plan} setPlan={setPlan} solver={solver} constructionScope={constructionScope} /></ConstructionViewContext.Provider></RestoredReportBoundary></div>{tab === 'splitters' ? <SplitterSchemes /> : tab === 'recipes' ? <Recipes catalog={catalog} plan={plan} setPlan={setPlan} store={worldStore} transact={change => exclusive(() => autosave.transact(change))} activeFactoryId={activeFactoryId} itemId={item} onList={() => setTab('recipes')} /> : tab === 'technologies' ? <Technologies key={constructionScope} catalog={catalog} plan={plan} setPlan={setPlan} /> : tab === 'profiles' && !isolated ? <Profiles catalog={catalog} plan={plan} openPlan={openLegacyPlan} beforeSessionChange={autosave.secure} editsSaved={!activeFactoryId || autosave.state.kind === 'saved'} onSessionChange={sessionChanged} onOpenWorlds={() => setTab('worlds')} /> : null}{!isolated && (worldsOpened || tab === 'worlds') && <div hidden={tab !== 'worlds'}><Worlds key={worldStore.ownerId ?? 'guest'} catalog={catalog} plan={plan} store={worldStore} activeFactoryId={activeFactoryId} autosave={autosave} exclusive={exclusive} draftUnsaved={draftUnsaved} onSaveDraft={showDraft} onGoToPlan={() => setTab('planner')} onSignIn={() => setTab('profiles')} /></div>}</main><footer className="page-footer"><span>{t.app.footerBrand} <b>·</b> {catalog.provenance.steamBuildId ? `Satisfactory ${catalog.provenance.versionLabel} · Steam ${catalog.provenance.steamBuildId}` : catalog.version} <b>·</b> {t.app.footerDisclaimer}<br />{t.app.footerMotto}</span><details><summary><Info size={14} aria-hidden="true" />{t.app.aboutData}</summary><p>{t.app.catalogStatus} {catalog.provenance.verified ? t.app.catalogVerified : t.app.catalogNeedsReview}<br />{t.app.catalogSource} {catalog.provenance.source}<br />{t.app.catalogVersion} {catalog.provenance.commit}<br />{t.app.catalogImported} {catalog.provenance.importedAt}</p>{locale.id !== NOTES_LANGUAGE && <p>{t.app.russianOnlyNotes}</p>}<div lang={NOTES_LANGUAGE}>{catalog.provenance.notes.map(note => <p key={note}>{note}</p>)}</div></details></footer></div>{toast && <div className="toast" role="status">{toast.render(t)}<button aria-label={t.app.closeNotice} onClick={() => setToast(null)}><X size={16} /></button></div>}{resetPending && <div className="modal-backdrop" onKeyDown={e => { if (e.key === 'Escape') setResetPending(false); if (e.key === 'Tab') { const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('button'); const first = buttons[0]; const last = buttons[buttons.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } }}><section role="dialog" aria-modal="true" aria-labelledby="reset-title" aria-describedby="reset-description" className="panel modal"><h2 id="reset-title">{t.app.resetTitle}</h2><p id="reset-description">{isolated ? t.app.resetOrderDescription : activeFactoryId ? t.app.resetFactoryDescription(plan.name.trim() || activeFactory?.name || '') : t.app.resetDraftDescription}</p><div><button autoFocus className="secondary-button" onClick={() => setResetPending(false)}>{t.app.cancel}</button><button className="danger-button" onClick={() => { void openLegacyPlan(createDefaultPlan(catalog, t.app.firstPlanName)); setResetPending(false); }}>{t.app.reset}</button></div></section></div>}</div></ItemPageContext.Provider></AlternatesProvider>;
}
