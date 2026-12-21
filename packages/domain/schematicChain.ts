import type { SchematicModel } from './schematic';

export function itemChain(graph: Pick<SchematicModel, 'edges'>, itemId: string): { nodes: Set<string>; edges: Set<string> } {
  const flows = graph.edges.filter(e => e.kind === 'flow');
  const nodes = new Set<string>(), edges = new Set<string>(), upstream = new Set<string>(), queue: string[] = [];
  const climb = (id: string) => { nodes.add(id); if (!upstream.has(id)) { upstream.add(id); queue.push(id); } };
  for (const e of flows) if (e.itemId === itemId) { edges.add(e.id); nodes.add(e.to); climb(e.from); }
  for (let i = 0; i < queue.length; i++) {
    for (const e of flows) if (e.to === queue[i]) { edges.add(e.id); climb(e.from); }
  }
  return { nodes, edges };
}
