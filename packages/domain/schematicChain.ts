import type { SchematicModel } from './schematic';

export function itemChain(graph: Pick<SchematicModel, 'edges'>, itemId: string): { nodes: Set<string>; edges: Set<string> } {
  const flows = graph.edges.filter(e => e.kind === 'flow');
  const nodes = new Set<string>(), edges = new Set<string>(), queue: string[] = [];
  const visit = (id: string) => { if (!nodes.has(id)) { nodes.add(id); queue.push(id); } };
  for (const e of flows) if (e.itemId === itemId) { edges.add(e.id); nodes.add(e.to); visit(e.from); }
  for (let i = 0; i < queue.length; i++) {
    for (const e of flows) if (e.to === queue[i]) { edges.add(e.id); visit(e.from); }
  }
  return { nodes, edges };
}
