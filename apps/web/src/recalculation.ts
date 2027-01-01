import { hasSolution, type Plan, type ProductionVariants } from '../../../packages/domain/types';
import type { Factory, Workspace } from '../../../packages/domain/worlds';
import { canonicalJson } from './reportCache';

/** Рабочий план при тайм-ауте удачей не считается: расчёт заказа до конца не дошёл. */
export function calculationSucceeded(solver: { running: boolean; error: string | null; stale: boolean; report: ProductionVariants | null }): boolean {
  return !solver.running && !solver.error && !solver.stale && !!solver.report?.variants.some(variant => hasSolution(variant.result));
}

/** Метка лежит в сохранённой фабрике, а расчёт идёт по плану на экране: при конфликте или несохранённой правке это разные планы. Имя сохраняется без крайних пробелов. */
export function recalculationDone(state: { factory: Factory | undefined; plan: Plan; saved: boolean; solver: Parameters<typeof calculationSucceeded>[0] }): boolean {
  return !!state.factory?.recalculate && state.saved && canonicalJson(state.factory.plan) === canonicalJson({ ...state.plan, name: state.plan.name.trim() || state.factory.name }) && calculationSucceeded(state.solver);
}

export function withoutRecalculate(workspace: Workspace, factoryId: string): Workspace {
  if (!workspace.factories.some(f => f.id === factoryId && f.recalculate)) return workspace;
  return { ...workspace, factories: workspace.factories.map(f => { if (f.id !== factoryId) return f; const { recalculate: _done, ...rest } = f; return rest; }) };
}
