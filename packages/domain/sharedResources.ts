import type { Plan, SharedResourceNode } from './types';
import { DomainError } from './messages';

interface SharedWorkspace { factories: Array<{ plan: Plan }> }
export const exceeds = (value: number, limit: number) => value > limit + Math.max(1e-9, Math.abs(limit) * 1e-12);

export function sharedNode(plan: Plan, nodeId: string): SharedResourceNode | undefined {
  return plan.world?.resourceNodes?.find(node => node.id === nodeId);
}

/** Только строение ссылок: превышение лимита не мешает сохранить план, его проверяет расчёт. */
export function validatePlanSharedResources(plan: Plan): void {
  for (const source of plan.sources) {
    if (!source.sharedNodeId) continue;
    if (!plan.world) throw new DomainError('sharedResources.worldRequired');
    if (source.kind !== 'flow') throw new DomainError('sharedResources.flowOnly');
    if (source.limit === null) throw new DomainError('sharedResources.finiteQuota');
    const node = sharedNode(plan, source.sharedNodeId);
    if (!node) throw new DomainError('sharedResources.nodeMissing', { id: source.sharedNodeId });
    if (node.itemId !== source.itemId) throw new DomainError('sharedResources.itemMismatch', { node: node.name });
  }
}

/** Лимит узла берётся из снимка плана: расчёт фабрики не зависит от остальных фабрик мира. */
export function validatePlanSharedQuotas(plan: Plan): void {
  const totals = new Map<string, number>();
  for (const source of plan.sources) {
    const node = source.sharedNodeId && sharedNode(plan, source.sharedNodeId);
    if (!node || source.limit === null) continue;
    if (exceeds(source.limit, node.limit)) throw new DomainError('sharedResources.quotaExceedsLimit', { node: node.name });
    const total = (totals.get(node.id) ?? 0) + source.limit;
    totals.set(node.id, total);
    if (exceeds(total, node.limit)) throw new DomainError('sharedResources.quotasExceedLimit', { node: node.name });
  }
}

export function validateWorkspaceSharedResources(workspace: SharedWorkspace): void {
  for (const factory of workspace.factories) validatePlanSharedResources(factory.plan);
}
