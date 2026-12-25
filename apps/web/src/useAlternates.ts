import { createContext, useCallback, useEffect, useEffectEvent, useMemo, useState } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import { alternateCandidates, type AlternateCandidates, type AnalysisReport } from '../../../packages/solver/analysis';
import { useT } from './i18n';
import type { LazyText } from './i18n/localized';
import { useSolverBusy } from './solverActivity';
import { useAnalysis } from './useAnalysis';
import type { useSolver } from './useSolver';

export type AlternatesProgress = { kind: 'idle' } | { kind: 'running' } | { kind: 'ready'; report: AnalysisReport; retryFailure?: string } | { kind: 'failed'; message: string };
/** `plan` — рассчитанный план, а не правленый; `stale` — после расчёта план изменили. */
export type AlternatesState = AlternatesProgress & { plan: Plan | null; stale: boolean };
/** Точки обзора Парето делят один план, но выбирают из разных цепочек: отчёт опознают план и список кандидатов вместе. */
export interface StoredReport { planJson: string; candidates: AlternateCandidates; report: AnalysisReport }

const STORED_REPORTS = 4;
const noCandidates: AlternateCandidates = { ids: [], omitted: 0 };

const evaluationKey = (planJson: string, { ids, omitted }: AlternateCandidates) => JSON.stringify([planJson, ids, omitted]);
const keyOf = (stored: StoredReport) => evaluationKey(stored.planJson, stored.candidates);

export function rememberReport(reports: readonly StoredReport[], next: StoredReport): StoredReport[] {
  return [next, ...reports.filter(r => keyOf(r) !== keyOf(next))].slice(0, STORED_REPORTS);
}
export function findReport(reports: readonly StoredReport[], planJson: string, candidates: AlternateCandidates): AnalysisReport | null {
  const key = evaluationKey(planJson, candidates);
  return reports.find(r => keyOf(r) === key)?.report ?? null;
}

export function useAlternates(catalog: Catalog, solver: ReturnType<typeof useSolver>, scope: string): AlternatesState & { candidates: AlternateCandidates; cancel: () => void; retry: () => void } {
  const t = useT();
  const { selected, running: solving, stale } = solver;
  const solverBusy = useSolverBusy();
  const [reports, setReports] = useState<StoredReport[]>([]);
  const [cancelledScope, setCancelledScope] = useState<string | null>(null);
  const cancelled = cancelledScope === scope;
  const [failures, setFailures] = useState<Readonly<Record<string, LazyText>>>({});
  const plan = selected && hasSolution(selected.result) ? selected.plan : null;
  const planJson = useMemo(() => plan ? JSON.stringify(plan) : '', [plan]);
  const { candidates, unlisted } = useMemo(() => {
    if (!selected || !hasSolution(selected.result)) return { candidates: noCandidates, unlisted: false };
    try { return { candidates: alternateCandidates(catalog, selected.plan, selected.result), unlisted: false }; } catch { return { candidates: noCandidates, unlisted: true }; }
  }, [catalog, selected]);
  const key = useMemo(() => evaluationKey(planJson, candidates), [planJson, candidates]);
  const evaluable = plan !== null && candidates.ids.length > 0;
  const target = evaluable && !solving && !solverBusy ? plan : null;
  const { report: finished, running, failure: failed, calculate, cancel: stop } = useAnalysis(catalog, target, JSON.stringify([scope, key]));
  const report = useMemo(() => finished ?? findReport(reports, planJson, candidates), [finished, reports, planJson, candidates]);
  const evaluationFailure = cancelled ? null : (failed ?? failures[key])?.render(t) ?? null;
  const failure = cancelled ? t.useAnalysis.cancelled : evaluationFailure;

  useEffect(() => { if (finished) setReports(stored => rememberReport(stored, { planJson, candidates, report: finished })); }, [finished, planJson, candidates]);
  useEffect(() => { if (failed && !cancelled) setFailures(known => ({ ...known, [key]: failed })); }, [failed, cancelled, key]);
  useEffect(() => { if (solving) { setCancelledScope(null); setFailures({}); } }, [solving]);
  const due = target !== null && !stale && !report && !running && failure === null;
  const start = useEffectEvent(() => calculate({ kind: 'alternates', candidates }));
  useEffect(() => { if (due) start(); }, [due, key]);

  const cancel = useCallback(() => { stop(); setCancelledScope(scope); }, [stop, scope]);
  const retry = useCallback(() => {
    if (stale) return;
    setCancelledScope(null);
    setFailures(({ [key]: _, ...others }) => others);
    calculate({ kind: 'alternates', candidates });
  }, [calculate, candidates, key, stale]);
  return useMemo(() => {
    const progress: AlternatesProgress = unlisted ? { kind: 'failed', message: t.alternatesRanking.candidatesFailed }
      : !evaluable ? { kind: 'idle' }
      : running ? { kind: 'running' }
      : report ? { kind: 'ready', report, ...(evaluationFailure !== null && { retryFailure: evaluationFailure }) }
      : failure !== null ? { kind: 'failed', message: failure } : { kind: 'idle' };
    return { ...progress, plan, stale, candidates, cancel, retry };
  }, [t, unlisted, plan, evaluable, running, report, stale, failure, evaluationFailure, candidates, cancel, retry]);
}

export const AlternatesContext = createContext<ReturnType<typeof useAlternates> | null>(null);
