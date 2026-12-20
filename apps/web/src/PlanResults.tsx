import type { Catalog, Plan } from '../../../packages/domain/types';
import type { ResidueContext } from '../../../packages/solver/residues';
import { ProductionVariants } from './ProductionVariants';
import { ResidueHelp } from './ResidueHelp';
import { SupplyGaps } from './SupplyGaps';
import type { useSolver } from './useSolver';
import { SolveProgress, currentVariant, isParetoView } from './SolveProgress';
import { useT } from './i18n';

export function PlanResults({ catalog, plan, setPlan, solver, constructionScope }: { catalog: Catalog; plan: Plan; setPlan: (plan: Plan) => void; solver: ReturnType<typeof useSolver>; constructionScope: string }) {
  const t = useT();
  const report = solver.stale ? null : solver.report;
  const workingResult = report?.variants.find(v => v.result.products.some(p => p.rate > 0))?.result ?? report?.workingPlans?.[0]?.result;
  const zeroOutput = report?.variants.find(v => v.result.status === 'optimal' || v.result.status === 'approximate')?.result;
  const residueResult: ResidueContext | null = solver.stale || report?.supplyGaps?.length ? null : solver.selected?.result ?? workingResult ?? solver.result ?? zeroOutput ?? (!solver.running ? report?.pareto?.failures[0] : null) ?? null;
  const variant = solver.answered ? currentVariant(solver.report, solver.pending) : null;
  const text = variant ? t.results.solvingVariant(variant.index, variant.total) : t.results.balancing;
  const paretoOwnStatus = isParetoView(plan, solver.report);
  const residueHelp = <ResidueHelp catalog={catalog} plan={plan} result={residueResult} blocked={report?.blockedResidues} setPlan={setPlan} />;
  const outputBlocked = !!residueResult && !residueResult.products?.some(p => p.rate > 0);
  return <>
    <p className="sr-only" role="status">{solver.running && !paretoOwnStatus ? text : ''}</p>
    {solver.running && <SolveProgress startedAt={solver.startedAt} variant={variant} text={text} />}
    {!!report?.supplyGaps?.length && <SupplyGaps key={JSON.stringify([constructionScope, plan, report.supplyGaps])} catalog={catalog} plan={plan} gaps={report.supplyGaps} setPlan={setPlan} />}
    {outputBlocked && residueHelp}
    <ProductionVariants catalog={catalog} plan={plan} setPlan={setPlan} solver={solver} constructionScope={constructionScope} />
    {!outputBlocked && residueHelp}
  </>;
}
