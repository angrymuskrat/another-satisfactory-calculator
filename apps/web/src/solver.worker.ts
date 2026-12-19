/// <reference lib="webworker" />
import loadHighs from '../../../packages/solver/vendor/highs.mjs';
import { emptyResult, solve } from '../../../packages/solver/solve';
import { solveVariants, type VariantsMessage } from '../../../packages/solver/variants';
import { searchDuration, usesPareto } from '../../../packages/domain/searchDuration';
import { attachSupplyDiagnosis } from '../../../packages/solver/diagnoseSupply';
import { attachResidueDiagnosis } from '../../../packages/solver/diagnoseResidues';
import { messageOf, msg } from '../../../packages/domain/messages';
import type { Catalog, Plan, ProductionVariants } from '../../../packages/domain/types';
export type SolverMessage = VariantsMessage;
const highs = loadHighs({ locateFile: () => new URL('/solver/highs.wasm', self.location.origin).href });
self.onmessage = async (event: MessageEvent<{ kind?: 'variants' | 'order'; catalog: Catalog; plan: Plan; previous?: ProductionVariants; requestId: string }>) => {
  let latest: Omit<SolverMessage, 'requestId'> | undefined;
  const post = (message: Omit<SolverMessage, 'requestId'>) => {
    latest = message;
    self.postMessage({ ...message, requestId: event.data.requestId } satisfies SolverMessage);
  };
  try {
    const { kind, catalog, plan, previous } = event.data;
    const engine = await highs;
    const deadline = performance.now() + searchDuration(plan, previous);
    let report: ProductionVariants;
    if (kind === 'order' && !usesPareto(plan)) {
      const result = solve(catalog, plan, engine, deadline, { retainConfirmed: true });
      report = { variants: [{ id: 'order', label: msg('solverWorker.orderLabel'), plan, result }], equivalent: false };
    } else {
      report = solveVariants(catalog, plan, engine, deadline, (partial, pending) => {
        if (partial.pareto || pending.length) post({ report: partial, pending, done: false });
      }, previous);
    }
    if (kind !== 'order') {
      attachSupplyDiagnosis(catalog, plan, engine, report);
      attachResidueDiagnosis(catalog, plan, engine, report);
    }
    post({ report, pending: [], done: true });
  }
  catch (error) {
    const failure = messageOf(error, msg('solverWorker.loadFailed'));
    if (latest) post({ ...latest, done: true, error: failure });
    else post({ report: { equivalent: false, variants: [{ id: 'maximum', label: msg('solverWorker.unavailableLabel'), plan: event.data.plan, result: emptyResult('error', failure) }] }, pending: [], done: true });
  }
};
