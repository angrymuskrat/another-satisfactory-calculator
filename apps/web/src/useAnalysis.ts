import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import type { AnalysisReport, AnalysisRequest } from '../../../packages/solver/analysis';
import type { AnalysisResponse } from './analysis.worker';
import { useT } from './i18n';
import { renderMessage } from './i18n/renderMessage';
import { errorText } from './i18n/errorText';
import { lazyText, type LazyText } from './i18n/localized';

function lazyError(response: AnalysisResponse): LazyText | null {
  if ('error' in response) { const error = response.error; return lazyText(m => renderMessage(error, m)); }
  if ('errorKey' in response) { const key = response.errorKey; return lazyText(m => m.analysisWorker[key]); }
  return null;
}

/** `scope` различает анализы одного плана: его смена, как и смена плана, останавливает начатый анализ и убирает отчёт. */
export function useAnalysis(catalog: Catalog, plan: Plan | null, scope = '') {
  const t = useT();
  const fingerprint = useMemo(() => JSON.stringify({ catalog, plan, scope }), [catalog, plan, scope]);
  const [state, setState] = useState<{ fingerprint: string; report: AnalysisReport | null; running: boolean; error: LazyText | null }>({ fingerprint, report: null, running: false, error: null });
  const worker = useRef<Worker | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback(() => {
    worker.current?.terminate(); worker.current = null;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => {
    stop(); setState({ fingerprint, report: null, running: false, error: null });
    return stop;
  }, [fingerprint, stop]);
  const cancel = useCallback(() => {
    stop(); setState({ fingerprint, report: null, running: false, error: lazyText(m => m.useAnalysis.cancelled) });
  }, [fingerprint, stop]);
  const calculate = useCallback((request: AnalysisRequest) => {
    if (!plan) return;
    stop(); setState({ fingerprint, report: null, running: true, error: null });
    const fail = (error: LazyText) => { stop(); setState({ fingerprint, report: null, running: false, error }); };
    try {
      const instance = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
      worker.current = instance;
      instance.onmessage = (event: MessageEvent<AnalysisResponse>) => {
        if (worker.current !== instance) return;
        stop();
        setState({ fingerprint, report: 'report' in event.data ? event.data.report : null, running: false, error: lazyError(event.data) });
      };
      instance.onerror = event => { if (worker.current === instance) fail(lazyText(m => event.message || m.useAnalysis.loadFailed)); };
      instance.onmessageerror = () => { if (worker.current === instance) fail(lazyText(m => m.useAnalysis.unreadable)); };
      timer.current = setTimeout(() => { if (worker.current === instance) fail(lazyText(m => request.kind === 'alternates' ? m.alternatesRanking.timedOut : request.kind === 'amplifiers' ? m.results.amplifiers.timedOut : m.useAnalysis.timeout)); }, request.kind === 'alternates' || request.kind === 'residues' ? 60000 : 25000);
      instance.postMessage({ catalog, plan, request });
    } catch (error) { fail(lazyText(m => errorText(error, m, m.useAnalysis.startFailed))); }
  }, [catalog, plan, fingerprint, stop]);
  // Hide stale data on the first render, before the effect terminates the old worker.
  const failure = state.fingerprint === fingerprint ? state.error : null;
  return { report: state.fingerprint === fingerprint ? state.report : null, running: state.fingerprint === fingerprint && state.running,
    failure, error: failure?.render(t) ?? null, calculate, cancel };
}
