import { useEffect, useState, type CSSProperties } from 'react';
import type { Plan } from '../../../packages/domain/types';
import type { ProductionVariants } from '../../../packages/solver/variants';

export function currentVariant(report: ProductionVariants | null, pending: string[]): { index: number; total: number } | null {
  if (!report || report.pareto || !report.variants.length || !pending.length) return null;
  const total = report.variants.length;
  return pending.every(id => report.variants.some(variant => variant.id === id)) ? { index: total - pending.length + 1, total } : null;
}

export const isParetoView = (plan: Plan, report: ProductionVariants | null | undefined) =>
  !!(plan.settings.pareto && (plan.mode === 'target' || plan.batch)) || !!report?.pareto;

export function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function useNow(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return now;
}

/** Текст не живая область: его объявляет постоянно смонтированный статус экрана, вставленная вместе с текстом область читалась бы не всегда. */
export function SolveProgress({ startedAt, variant, text }: { startedAt: number | null; variant: { index: number; total: number } | null; text: string }) {
  const now = useNow(startedAt);
  if (startedAt === null) return null;
  const indeterminate = !variant || variant.index === 1;
  const share = indeterminate ? 1 : (variant.index - 1) / variant.total;
  return <div className="solve-progress">
    <div className="solve-progress-row">
      <p className="solve-progress-text">{text}</p>
      <span className="solve-progress-time">{formatElapsed(now - startedAt)}</span>
    </div>
    <div className="solve-progress-track" aria-hidden="true">
      <span className={'solve-progress-fill' + (indeterminate ? ' is-indeterminate' : '')} style={{ '--solve-progress-share': share } as CSSProperties} />
    </div>
  </div>;
}
