import type { Catalog } from './types';
import { msg, plainText, type Message, type MessageCode, type MessageParam } from './messages';

export const researchName = (catalog: Catalog, id: string) => catalog.researchNames?.[id]
  ?? catalog.unlocks?.find(u => u.id === id)?.name
  ?? catalog.researchTrees?.flatMap(t => t.nodes).find(n => n.schematicId === id)?.name ?? id;
export function prerequisiteState(alternatives: (string | null)[], completed: readonly string[]): 'satisfied' | 'pending' | 'unknown' {
  if (!alternatives.length || alternatives.some(id => id !== null && completed.includes(id))) return 'satisfied';
  return alternatives.includes(null) ? 'unknown' : 'pending';
}
export const phaseForTier = (catalog: Catalog, tier: number) => catalog.gamePhases?.find(phase => tier <= phase.lastTier);
function researchRecord(catalog: Catalog, id: string) {
  const tree = catalog.researchTrees?.find(t => t.nodes.some(n => n.schematicId === id));
  const node = tree?.nodes.find(n => n.schematicId === id);
  const unlock = catalog.unlocks?.find(u => u.id === id);
  const grants = catalog.unlocks?.filter(u => u.schematicIds?.includes(id)).map(u => u.id) ?? [];
  return { tree, node, unlock, grants, groups: node?.prerequisiteGroups ?? unlock?.prerequisiteGroups ?? [] };
}
const list = (code: MessageCode, values: MessageParam[]) => msg(code, Object.fromEntries(values.map((value, i) => [i, value])));
const alternatives = (ids: (string | null)[], unknown: MessageCode) =>
  list('research.alternatives', ids.map(id => id === null ? msg(unknown) : { ref: 'schematic' as const, id }));
const stateCodes = { satisfied: 'research.stateSatisfied', pending: 'research.statePending', unknown: 'research.stateUnknown' } as const;

/** Lines describing a research or a scheme; `code` tells the lines apart, catalog conditions keep their own text. */
export function researchDescription(catalog: Catalog, id: string, completed: readonly string[]): Message[] {
  const { tree, node, unlock, grants, groups } = researchRecord(catalog, id);
  const names = (ids: (string | null)[]) => alternatives(ids, 'research.unknownLink');
  const state = (ids: (string | null)[]) => msg(stateCodes[prerequisiteState(ids, completed)]);
  const lines: Message[] = [];
  if (tree) lines.push(msg(tree.seasonal ? 'research.mamBranchSeasonal' : 'research.mamBranch', { tree: { ref: 'researchTree', id: tree.id } }));
  if (node?.parents.length) lines.push(msg('research.parents', { names: names(node.parents), state: state(node.parents) }));
  if (node?.unhiddenBy.length) lines.push(msg('research.unhiddenBy', { names: names(node.unhiddenBy), state: state(node.unhiddenBy) }));
  groups.forEach((group, i) => lines.push(msg('research.schemeCondition', { number: i + 1, names: names(group), state: state(group) })));
  if (grants.length) lines.push(msg('research.grantedBy', { names: names(grants) }));
  if (unlock?.kind === 'hub' && unlock.tier !== undefined) {
    const phase = phaseForTier(catalog, unlock.tier);
    if (phase) lines.push(msg('research.hubPhase', { tier: unlock.tier, phase: { ref: 'gamePhase', id: phase.id }, lastTier: phase.lastTier }));
  }
  if (node?.unresolvedCoordinates.length) lines.push(msg('research.unresolvedCoordinates', { coordinates: list('research.coordinates', node.unresolvedCoordinates.map(c => list('research.coordinate', c))) }));
  lines.push(...(node?.conditions ?? []).map(plainText));
  if (!node && unlock && unlock.prerequisiteGroups === undefined) lines.push(msg('research.notProjected'));
  lines.push(...(tree?.conditions ?? []).map(plainText));
  lines.push(msg('research.disclaimer'));
  return lines;
}
/** All alternatives remain visible; this is a reference graph, never a purchase order. */
export function researchChain(catalog: Catalog, roots: string[], completed: readonly string[]) {
  const visited = new Set<string>(), visiting = new Set<string>(), cycles = new Set<string>();
  const steps: { id: string; completed: boolean; conditions: Message[] }[] = [];
  const visit = (id: string) => {
    if (visiting.has(id)) { cycles.add(id); return; }
    if (visited.has(id)) return;
    visiting.add(id);
    if (!completed.includes(id)) {
      const { node, groups, grants } = researchRecord(catalog, id);
      const refs = [...(node?.parents ?? []), ...(node?.unhiddenBy ?? []), ...groups.flat(), ...grants];
      for (const ref of refs) if (ref !== null) visit(ref);
    }
    visiting.delete(id); visited.add(id);
    steps.push({ id, completed: completed.includes(id), conditions: researchDescription(catalog, id, completed) });
  };
  roots.forEach(visit);
  return { steps, cycles: [...cycles] };
}
export function recipeResearchReasons(catalog: Catalog, recipeId: string, completed: readonly string[]): Message[] {
  const roots = catalog.unlocks?.filter(u => u.recipeIds.includes(recipeId)).map(u => u.id) ?? [];
  if (!roots.length) return [];
  const chain = researchChain(catalog, roots, completed);
  return chain.steps.map(step => {
    const { node, groups, grants, unlock } = researchRecord(catalog, step.id);
    const refs = (ids: (string | null)[]) => alternatives(ids, 'research.unknownLinkShort');
    const phase = unlock?.kind === 'hub' && unlock.tier !== undefined ? phaseForTier(catalog, unlock.tier) : undefined;
    const requirements = [
      ...node?.parents.length ? [msg('research.reasonParents', { names: refs(node.parents) })] : [],
      ...groups.map(group => msg('research.reasonRequired', { names: refs(group) })),
      ...grants.length ? [msg('research.reasonGrantedBy', { names: refs(grants) })] : [],
      ...phase ? [msg('research.reasonPhase', { phase: { ref: 'gamePhase', id: phase.id } })] : [],
    ];
    return msg(step.completed ? 'research.reasonCompleted' : 'research.reason', { name: { ref: 'schematic', id: step.id },
      ...requirements.length ? { requirements: list('research.requirements', requirements) } : {} });
  }).concat(chain.cycles.length ? [msg('research.reasonCycle')] : []);
}
