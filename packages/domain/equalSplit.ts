import type { Distribution, RoutingGraph } from './beltRouting';

export const EQUAL_OUTPUTS = [2, 3, 4, 6, 8, 9, 12, 16, 18, 24, 27, 36, 54, 81] as const;

/** Минимальность числа разделителей не доказана: с полным перебором сверены только глубины 1–3. */
export function equalSplit(outputs: typeof EQUAL_OUTPUTS[number]): Distribution {
  const graph: RoutingGraph = { nodes: [{ id: 'input', kind: 'input', depth: 0 }], edges: [] };
  let frontier = ['input'];
  let depth = 0;
  let splitters = 0;
  while (frontier.length < outputs) {
    const ports = (outputs / frontier.length) % 2 === 0 ? 2 : 3;
    const share = { numerator: 1, denominator: frontier.length };
    depth++;
    frontier = frontier.flatMap(from => {
      const id = `device-${splitters++}`;
      graph.nodes.push({ id, kind: 'split', depth });
      graph.edges.push({ from, to: id, ...share });
      return Array<string>(ports).fill(id);
    });
  }
  frontier.forEach((from, position) => {
    const id = `output-${position}`;
    graph.nodes.push({ id, kind: 'output', depth });
    graph.edges.push({ from, to: id, numerator: 1, denominator: outputs });
  });
  const shares = frontier.map(() => ({ numerator: 1, denominator: outputs }));
  return { id: shares.map(() => `1/${outputs}`).join(','), shares, depth, splitters, mergers: 0, graph };
}
