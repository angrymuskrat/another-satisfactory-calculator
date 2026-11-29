import type { Plan, SharedResourceNode, WorldSnapshot } from './types';
import { DomainError } from './messages';

interface SharedWorkspace {
  worlds: Array<WorldSnapshot & { name?: string }>;
  factories: Array<{ name: string; worldId: string | null; plan: Plan }>;
}
const exceeds = (value: number, limit: number) => value > limit + Math.max(1e-9, Math.abs(limit) * 1e-12);

export function sharedNode(plan: Plan, nodeId: string): SharedResourceNode | undefined {
  return plan.world?.resourceNodes?.find(node => node.id === nodeId);
}

export function validatePlanSharedResources(plan: Plan): void {
  const totals = new Map<string, number>();
  for (const source of plan.sources) {
    if (!source.sharedNodeId) continue;
    if (!plan.world) throw new DomainError('sharedResources.worldRequired');
    if (source.kind !== 'flow') throw new DomainError('sharedResources.flowOnly');
    if (source.limit === null) throw new DomainError('sharedResources.finiteQuota');
    const node = sharedNode(plan, source.sharedNodeId);
    if (!node) throw new DomainError('sharedResources.nodeMissing', { id: source.sharedNodeId });
    if (node.itemId !== source.itemId) throw new DomainError('sharedResources.itemMismatch', { node: node.name });
    if (exceeds(source.limit, node.limit)) throw new DomainError('sharedResources.quotaExceedsLimit', { node: node.name });
    const total = (totals.get(node.id) ?? 0) + source.limit;
    totals.set(node.id, total);
    if (exceeds(total, node.limit)) throw new DomainError('sharedResources.quotasExceedLimit', { node: node.name });
  }
}

export function validateWorkspaceSharedResources(workspace: SharedWorkspace): void {
  const totals = new Map<string, number>();
  for (const factory of workspace.factories) {
    validatePlanSharedResources(factory.plan);
    for (const source of factory.plan.sources) {
      if (!source.sharedNodeId || source.limit === null || factory.worldId === null) continue;
      const key = `${factory.worldId}\u0000${source.sharedNodeId}`;
      totals.set(key, (totals.get(key) ?? 0) + source.limit);
    }
  }
  for (const world of workspace.worlds) {
    for (const node of world.resourceNodes ?? []) {
      const allocated = totals.get(`${world.id}\u0000${node.id}`) ?? 0;
      if (exceeds(allocated, node.limit)) {
        throw new DomainError('sharedResources.workspaceQuotasExceed', { node: node.name, allocated, limit: node.limit });
      }
    }
  }
}
