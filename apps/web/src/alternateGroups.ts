import type { Catalog, Result } from '../../../packages/domain/types';
import { hasSolution } from '../../../packages/domain/types';
import type { AlternateCandidates, AnalysisReport, AnalysisVariant, Delta } from '../../../packages/solver/analysis';
import { formatNumber } from './i18n/format';
import type { Messages } from './i18n';
import type { AlternatesState } from './useAlternates';

export interface AlternateGroup { itemId: string; variants: AnalysisVariant[] }

const outputsOf = (catalog: Catalog, variant: AnalysisVariant) => catalog.recipes.find(recipe => recipe.id === variant.id)?.outputs.map(output => output.itemId) ?? [];

/** Отчёт уже упорядочен по пользе, поэтому порядок групп — порядок их первых вариантов. */
export function alternateGroups(catalog: Catalog, report: AnalysisReport, result: Result): AlternateGroup[] {
  const chain = new Set(result.steps.flatMap(step => [...step.inputs, ...step.outputs]).map(flow => flow.itemId));
  const groups = new Map<string, AnalysisVariant[]>();
  for (const variant of report.variants) {
    const outputs = outputsOf(catalog, variant);
    const itemId = outputs.find(id => chain.has(id)) ?? outputs[0] ?? '';
    groups.set(itemId, [...groups.get(itemId) ?? [], variant]);
  }
  return [...groups].map(([itemId, variants]) => ({ itemId, variants }));
}

export const alternatesOf = (catalog: Catalog, report: AnalysisReport, itemId: string): AnalysisVariant[] =>
  report.variants.filter(variant => outputsOf(catalog, variant).includes(itemId));

export type AlternateEffect =
  | { kind: 'evaluated'; variant: AnalysisVariant; stale: boolean } | { kind: 'timeout' | 'not-checked'; stale: boolean }
  | { kind: 'failed' | 'running' | 'waiting' };

/** null — расчёта нет, проверять нечего либо рецепт уже был включён в рассчитанном плане; сбой подбора кандидатов — failed. */
export function alternateEffect(state: AlternatesState & { candidates: AlternateCandidates }, recipeId: string): AlternateEffect | null {
  const { plan, stale, candidates } = state;
  if (!plan || plan.settings.enabledRecipeIds.includes(recipeId)) return null;
  if (!candidates.ids.length) return state.kind === 'failed' ? { kind: 'failed' } : null;
  if (!candidates.ids.includes(recipeId)) return { kind: 'not-checked', stale };
  if (state.kind === 'idle') return { kind: 'waiting' };
  if (state.kind !== 'ready') return { kind: state.kind };
  const { report } = state, variant = report.variants.find(entry => entry.id === recipeId);
  const { status } = variant?.result ?? report.baseline;
  if (status === 'error') return { kind: 'failed' };
  return !variant || status === 'timeout' ? { kind: 'timeout', stale } : { kind: 'evaluated', variant, stale };
}

export const signed = (value: number, digits = 2) => Math.abs(value) < 1e-6 ? '0' : `${value > 0 ? '+' : '−'}${formatNumber(Math.abs(value), digits)}`;

const isUnused = (variant: AnalysisVariant) => variant.benefit === 'none' && hasSolution(variant.result) && !variant.result.steps.some(step => step.recipeId === variant.id);

/** Одни и те же слова и числа для таблицы результата и страницы предмета. */
export function alternateOutcome({ alternatesRanking: text }: Messages, variant: AnalysisVariant) {
  const { comparison, result, benefit } = variant, unused = isUnused(variant);
  const shown = (value: Delta | undefined, digits?: number) => value ? signed(value.delta, digits) : '—';
  return {
    unused,
    verdict: unused ? text.unused : hasSolution(result) || result.status === 'infeasible' ? text.verdicts[benefit] : result.status === 'timeout' ? text.timeout : text.error,
    machines: shown(comparison?.physical.total, 0), power: shown(comparison?.power), weighted: shown(comparison?.resourceCost),
  };
}
