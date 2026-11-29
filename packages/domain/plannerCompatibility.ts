import type { Plan } from './types';
import type { Workspace } from './worlds';
import { parsePlan } from './validation';
import { DomainError, msg, type Message } from './messages';

export const legacyCleanupMessage: Message = msg('plannerCompatibility.legacyCleanup');
export const isLegacyPlanError = (error: unknown) => error instanceof DomainError && error.code === 'plannerCompatibility.legacyPlan';
export function requirePlannerObjective(plan: Plan): Plan {
  if (plan.settings.objective !== 'smooth-power') throw new DomainError('plannerCompatibility.legacyPlan');
  return plan;
}
export function parsePlannerPlan(value: unknown): Plan {
  return requirePlannerObjective(parsePlan(value));
}
export function removeLegacyFactories(workspace: Workspace) {
  const factories = workspace.factories.filter(f => f.plan.settings.objective === 'smooth-power');
  return { workspace: { ...workspace, factories }, removed: workspace.factories.length - factories.length };
}
