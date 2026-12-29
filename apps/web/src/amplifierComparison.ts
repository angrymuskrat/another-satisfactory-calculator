import type { AnalysisReport } from '../../../packages/solver/analysis';

export interface AmplifierDeltaRow { id: 'machines' | 'extraction' | 'sinks' | 'power' | 'peak' | `out:${string}` | `item:${string}`; itemId?: string; withAmplifiers: number; without: number }

const DIFFERS = 1e-6;

/** `null` when either plan has no solution: there is nothing to subtract. Output, extractor and sink rows appear only when they changed. */
export function amplifierComparisonRows(report: AnalysisReport): AmplifierDeltaRow[] | null {
  const comparison = report.variants[0]?.comparison;
  if (!comparison) return null;
  const byItem = new Map<string, { withAmplifiers: number; without: number }>();
  for (const flow of comparison.sources) {
    const row = byItem.get(flow.itemId) ?? { withAmplifiers: 0, without: 0 };
    row.withAmplifiers += flow.before; row.without += flow.after;
    byItem.set(flow.itemId, row);
  }
  return [
    ...comparison.outputs.filter(flow => Math.abs(flow.delta) > DIFFERS).map(flow => ({ id: `out:${flow.itemId}` as const, itemId: flow.itemId, withAmplifiers: flow.before, without: flow.after })),
    { id: 'machines', withAmplifiers: comparison.physical.production.before, without: comparison.physical.production.after },
    ...(['extraction', 'sinks'] as const).filter(id => comparison.physical[id].delta).map(id => ({ id, withAmplifiers: comparison.physical[id].before, without: comparison.physical[id].after })),
    ...[...byItem].filter(([, row]) => row.withAmplifiers > DIFFERS || row.without > DIFFERS).map(([itemId, row]) => ({ id: `item:${itemId}` as const, itemId, ...row })),
    { id: 'power', withAmplifiers: comparison.power.before, without: comparison.power.after },
    { id: 'peak', withAmplifiers: comparison.installedPower.before, without: comparison.installedPower.after },
  ];
}

/** The direction is that of the plan with amplifiers; amounts that print as zero count as no change. */
export function amplifierDifference(row: AmplifierDeltaRow, print: (value: number) => string): { kind: 'same' } | { kind: 'less' | 'more'; amount: string } {
  const amount = print(Math.abs(row.withAmplifiers - row.without));
  return amount === print(0) ? { kind: 'same' } : { kind: row.withAmplifiers < row.without ? 'less' : 'more', amount };
}
