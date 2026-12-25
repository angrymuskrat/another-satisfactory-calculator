import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { randomId } from './randomId';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import type { ProductionVariants, ProductionVariant } from '../../../packages/solver/variants';
import { searchDuration } from '../../../packages/domain/searchDuration';
import type { SolverMessage } from './solver.worker';
import solverBuild from './solver.worker?worker&url';
import { parseCatalogPlan } from './planStorage';
import { solverPlan } from './solverPlan';
import { solverStarted, solverStopped } from './solverActivity';
import { canonicalJson, readCachedReport, reportCatalogVersion, writeCachedReport } from './reportCache';
import { useT } from './i18n';
import { renderMessage } from './i18n/renderMessage';
import { errorText } from './i18n/errorText';
import { lazyText, type LazyText } from './i18n/localized';

interface CacheableReport { scope: string | null; planJson: string; planHash?: string; savedAt: string; report: ProductionVariants }
function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
const solverFailed = (report: ProductionVariants) => !report.workingPlans?.length && report.variants.length > 0
  && report.variants.every(v => v.result.status === 'error');
function readablePlan(plan: Plan, catalog: Catalog): boolean {
  try { parseCatalogPlan(plan, catalog); return true; } catch { return false; }
}

export function useSolver(catalog: Catalog, plan: Plan, kind: 'variants' | 'order' = 'variants', cache?: { scope: string | null; session: string }) {
  const t = useT();
  const [report, setReport] = useState<ProductionVariants | null>(null);
  const [pending, setPending] = useState<ProductionVariant['id'][]>([]);
  const [selected, setSelected] = useState<ProductionVariant | null>(null);
  const [baseline, setBaseline] = useState<ProductionVariant | null>(null);
  const [choosing, setChoosing] = useState(true);
  const [running, setRunning] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const [error, setError] = useState<LazyText | null>(null);
  const [solvedInput, setSolvedInput] = useState('');
  const [solvedSession, setSolvedSession] = useState('');
  const [restored, setRestored] = useState(false);
  const [restoredAt, setRestoredAt] = useState<string | null>(null);
  const [cacheIssue, setCacheIssue] = useState<'too-large' | 'failed' | 'corrupt' | null>(null);
  const worker = useRef<Worker | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fingerprint = JSON.stringify(plan);
  const currentInput = useRef(fingerprint);
  currentInput.current = fingerprint;
  const requestInput = useRef('');
  // Снимок, принятый до конца расчёта: остальные варианты того же запроса дорешиваются.
  const acceptedInput = useRef<string | null>(null);
  const scope = cache?.scope ?? null, session = cache?.session ?? '';
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const calculationId = useRef('');
  const reportScope = useRef<string | null>(null);
  // Только завершённый или восстановленный отчёт: у прерванного расчёта выбор варианта ничего не сохраняет.
  const cacheable = useRef<CacheableReport | null>(null);
  const acceptedChoice = useRef<{ id: string; planJson: string } | null>(null);
  const live = (input: string) => input === requestInput.current || input === acceptedInput.current;
  const stop = useCallback(() => {
    if (worker.current) { worker.current.terminate(); solverStopped(worker.current); }
    worker.current = null;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => () => stop(), [stop]);
  useEffect(() => {
    if (worker.current && !live(fingerprint)) {
      stop(); setRunning(false); setError(lazyText(m => m.useSolver.settingsChanged));
    }
  }, [fingerprint, stop]);
  useEffect(() => {
    // У другой фабрики или владельца план может совпадать, но отчёт у неё свой: читается её запись.
    if (scope !== null && reportScope.current !== null && reportScope.current !== scope) {
      reset();
    }
    // Расчёт, начатый до загрузки workspace, получает область вместе с ним: иначе смена владельца его не сбросит.
    if (scope !== null && reportScope.current === null && solvedSession === session) reportScope.current = scope;
    if (scope !== null && cacheable.current?.scope !== scope) setRestoredAt(null);
    if (worker.current || report && fingerprint === solvedInput && reportScope.current === scope) return;
    setCacheIssue(null);
    const storage = browserStorage();
    if (scope === null || !storage) return;
    const calculation = calculationId.current;
    let active = true;
    void readCachedReport(storage, { scope, planJson: fingerprint, catalogVersion: reportCatalogVersion(catalog), solverBuild }).then(cached => {
      if (!active || currentInput.current !== fingerprint || calculationId.current !== calculation || cached.kind === 'miss') return;
      if (cached.kind === 'corrupt') { setCacheIssue('corrupt'); return; }
      const solved = [...cached.report.variants, ...cached.report.workingPlans ?? []].filter(v => hasSolution(v.result));
      if (!solved.every(v => readablePlan(v.plan, catalog))) { setCacheIssue('corrupt'); return; }
      const accepted = solved.find(v => v.id === cached.acceptedId) ?? null;
      cacheable.current = { scope, planJson: fingerprint, planHash: cached.planHash, savedAt: cached.savedAt, report: cached.report };
      reportScope.current = scope;
      acceptedChoice.current = null;
      setReport(cached.report); setPending([]); setError(null); setSolvedInput(fingerprint); setSolvedSession(session);
      setSelected(accepted && structuredClone(accepted)); setChoosing(!accepted); setBaseline(null);
      setRestored(true); setRestoredAt(cached.savedAt);
    });
    return () => { active = false; };
  }, [scope]);
  const saveReport = (entry: CacheableReport) => {
    const { scope } = entry;
    if (scope === null || currentScope.current !== scope) return;
    const storage = browserStorage();
    if (!storage) { setCacheIssue('failed'); return; }
    void writeCachedReport(storage, {
      scope, planJson: entry.planJson, planHash: entry.planHash, catalogVersion: reportCatalogVersion(catalog), solverBuild, report: entry.report, savedAt: entry.savedAt,
      ...(acceptedChoice.current ? { accepted: acceptedChoice.current } : {}),
    }, () => currentScope.current === scope).then(outcome => {
      if (outcome === 'skipped' || cacheable.current !== entry || currentScope.current !== scope) return;
      setCacheIssue(outcome === 'saved' ? null : outcome);
    });
  };
  const clearReport = () => {
    cacheable.current = null; acceptedChoice.current = null;
    setReport(null); setPending([]); setSelected(null); setBaseline(null); setChoosing(true); setSolvedInput('');
    setRestored(false); setRestoredAt(null);
  };
  const reset = () => { stop(); setRunning(false); setError(null); clearReport(); reportScope.current = null; };
  const dropRestored = () => { clearReport(); setCacheIssue('corrupt'); };
  const outdated = report !== null && fingerprint !== solvedInput;
  // Отчёт личной фабрики переживает работу с отдельным заказом, но на экране заказа это чужой план, а не его прежняя версия.
  const foreign = outdated && session !== solvedSession;
  const calculate = useCallback((continueSearch = false) => {
    const previous = continueSearch && fingerprint === solvedInput ? report ?? undefined : undefined;
    if (selected && !foreign) setBaseline(structuredClone(selected));
    else if (session !== solvedSession) setBaseline(null);
    stop(); setRunning(true); setSolvedSession(session); setStartedAt(Date.now()); setAnswered(false); setError(null);
    if (!previous) { setReport(null); setPending([]); }
    setSelected(null); setChoosing(true);
    setRestored(false); setRestoredAt(null); setCacheIssue(null);
    cacheable.current = null; acceptedChoice.current = null;
    try {
      const requestId = randomId(), requestScope = currentScope.current;
      calculationId.current = requestId; reportScope.current = requestScope;
      requestInput.current = fingerprint; acceptedInput.current = null;
      const instance = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
      worker.current = instance;
      solverStarted(instance);
      instance.onmessage = (event: MessageEvent<SolverMessage>) => {
        if (worker.current !== instance) return;
        if (event.data.requestId !== requestId) return;
        if (!live(currentInput.current)) { setError(lazyText(m => m.useSolver.settingsChanged)); setRunning(false); stop(); return; }
        setAnswered(true); setReport(event.data.report); setPending(event.data.pending);
        const failure = event.data.error;
        if (failure) setError(lazyText(m => renderMessage(failure, m)));
        if (acceptedInput.current === null) setSolvedInput(fingerprint);
        if (event.data.done) {
          setRunning(false); stop();
          if (!failure && !solverFailed(event.data.report)) {
            cacheable.current = { scope: requestScope, planJson: fingerprint, savedAt: new Date().toISOString(), report: event.data.report };
            saveReport(cacheable.current);
          }
        }
      };
      instance.onerror = event => {
        if (worker.current !== instance) return;
        setError(lazyText(m => event.message || m.useSolver.loadFailed)); setRunning(false); stop();
      };
      timer.current = setTimeout(() => { setError(lazyText(m => m.useSolver.timedOut)); setRunning(false); stop(); }, searchDuration(plan, previous) + 5000);
      instance.postMessage({ kind, catalog, plan: solverPlan(plan, catalog), previous, requestId });
    } catch (error) { setError(lazyText(m => errorText(error, m, m.useSolver.startFailed))); setRunning(false); stop(); }
  }, [catalog, plan, kind, fingerprint, stop, report, selected, foreign, solvedInput, session, solvedSession]);
  const cancel = useCallback(() => { stop(); setRunning(false); setError(lazyText(m => m.useSolver.cancelled)); }, [stop]);
  const stale = outdated && !foreign;
  const solvedPlan = useMemo(() => stale ? JSON.parse(solvedInput) as Plan : null, [stale, solvedInput]);
  const choose = (id: ProductionVariant['id']): Plan | null => {
    if (currentInput.current !== solvedInput) return null;
    const variant = report?.variants.find(v => v.id === id) ?? report?.workingPlans?.find(v => v.id === id);
    if (!variant || !hasSolution(variant.result)) return null;
    const next = structuredClone(variant);
    const input = JSON.stringify(next.plan);
    if (running) acceptedInput.current = input;
    setSelected(next); setChoosing(false); setSolvedInput(input);
    acceptedChoice.current = { id, planJson: input };
    if (cacheable.current) saveReport(cacheable.current);
    return next.plan;
  };
  const preview = (id: ProductionVariant['id']) => {
    if (currentInput.current !== solvedInput) return;
    const variant = report?.variants.find(v => v.id === id) ?? report?.workingPlans?.find(v => v.id === id);
    if (!variant || !hasSolution(variant.result)) return;
    setSelected(structuredClone(variant)); setChoosing(false);
  };
  const accepted = selected !== null && canonicalJson(plan) === canonicalJson(selected.plan);
  const failure = !running && !report?.workingPlans?.length && report?.variants.every(v => !hasSolution(v.result)) ? report.variants[0] : null;
  const shown = foreign ? { report: null, pending: [], selected: null, baseline: null, choosing: true, result: null, restoredAt: null, cacheIssue: null }
    : { report, pending, selected, baseline, choosing, result: selected?.result ?? failure?.result ?? null, restoredAt, cacheIssue };
  return { ...shown, solvedPlan,
    running, startedAt: running ? startedAt : null, answered, error: error?.render(t) ?? null, stale, accepted, restored, dropRestored,
    calculate, cancel, choose, preview, reset, showChoices: () => setChoosing(true) };
}
