import { msg, type Message } from './messages';

export interface BeltNetwork {
  itemId: string;
  nodes: { id: string; kind: 'supply' | 'demand' | 'split' | 'merge' }[];
  edges: { from: string; to: string; rate: number }[];
}
export interface BeltEndpoint { id: string; direction: 'supply' | 'demand'; rate: number }

/** Recompute degrees, balance and longest device path; do not trust solver metadata. */
export function validateBeltNetwork(graph: BeltNetwork, endpoints: BeltEndpoint[], depth: number, capacity: number): Message[] {
  const errors: Message[] = [];
  if (![1, 2, 3, 4].includes(depth)) errors.push(msg('beltNetwork.invalidDepth'));
  if (!Number.isFinite(capacity) || capacity <= 0) errors.push(msg('beltNetwork.invalidCapacity'));
  if (new Set(endpoints.map(endpoint => endpoint.id)).size !== endpoints.length) errors.push(msg('beltNetwork.duplicateEndpoints'));
  if (endpoints.some(endpoint => !Number.isFinite(endpoint.rate) || endpoint.rate < 0)) errors.push(msg('beltNetwork.invalidEndpointRate'));
  if (errors.length) return errors;
  const tolerance = (scale: number) => Math.min(1e-7 + scale * 1e-8, scale * 1e-6);
  const close = (a: number, b: number) => Number.isFinite(a + b) && Math.abs(a - b) <= tolerance(Math.max(Math.abs(a), Math.abs(b)));
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  if (nodes.size !== graph.nodes.length) errors.push(msg('beltNetwork.duplicateNodes'));
  const expected = new Map(endpoints.map(e => [e.id, e]));
  const incoming = new Map(graph.nodes.map(n => [n.id, [] as BeltNetwork['edges']]));
  const outgoing = new Map(graph.nodes.map(n => [n.id, [] as BeltNetwork['edges']]));
  for (const edge of graph.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) { errors.push(msg('beltNetwork.unknownNodeEdge')); continue; }
    if (!Number.isFinite(edge.rate) || edge.rate <= 0 || edge.rate > capacity + tolerance(capacity)) errors.push(msg('beltNetwork.invalidRate'));
    incoming.get(edge.to)!.push(edge); outgoing.get(edge.from)!.push(edge);
  }
  for (const node of graph.nodes) {
    const ins = incoming.get(node.id)!, outs = outgoing.get(node.id)!;
    const input = ins.reduce((s, e) => s + e.rate, 0), output = outs.reduce((s, e) => s + e.rate, 0);
    if (node.kind === 'supply' || node.kind === 'demand') {
      const endpoint = expected.get(node.id);
      if (!endpoint || endpoint.direction !== node.kind) errors.push(msg('beltNetwork.unknownEndpoint'));
      else if (!close(node.kind === 'supply' ? output : input, endpoint.rate)) errors.push(msg('beltNetwork.endpointFlow', { id: node.id }));
      if (endpoint && (node.kind === 'supply' ? outs.length : ins.length) !== (endpoint.rate > 0 ? 1 : 0)) errors.push(msg('beltNetwork.endpointConnections'));
      if (node.kind === 'supply' ? ins.length !== 0 || outs.length > 1 : outs.length !== 0 || ins.length > 1) errors.push(msg('beltNetwork.endpointExtraConnection'));
    } else {
      if (!close(input, output)) errors.push(msg('beltNetwork.deviceBalance'));
      if (node.kind === 'split') {
        if (ins.length !== 1 || ![2, 3].includes(outs.length)) errors.push(msg('beltNetwork.splitterPorts'));
        if (outs.some(e => !close(e.rate, input / outs.length))) errors.push(msg('beltNetwork.splitterUneven'));
      } else if (node.kind === 'merge') {
        if (![2, 3].includes(ins.length) || outs.length !== 1) errors.push(msg('beltNetwork.mergerPorts'));
      } else errors.push(msg('beltNetwork.unknownDevice'));
    }
  }
  for (const endpoint of endpoints) if (endpoint.rate > 0 && !nodes.has(endpoint.id)) errors.push(msg('beltNetwork.endpointMissing', { id: endpoint.id }));
  const degrees = new Map(graph.nodes.map(n => [n.id, incoming.get(n.id)!.length]));
  const queue = graph.nodes.filter(n => degrees.get(n.id) === 0).map(n => n.id);
  const depths = new Map<string, number>();
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i], node = nodes.get(id)!;
    const d = (depths.get(id) ?? 0) + (node.kind === 'split' || node.kind === 'merge' ? 1 : 0);
    if (d > depth) errors.push(msg('beltNetwork.depthExceeded'));
    for (const edge of outgoing.get(id)!) {
      depths.set(edge.to, Math.max(depths.get(edge.to) ?? 0, d));
      degrees.set(edge.to, degrees.get(edge.to)! - 1);
      if (degrees.get(edge.to) === 0) queue.push(edge.to);
    }
  }
  if (queue.length !== nodes.size) errors.push(msg('beltNetwork.loopInBlock'));
  return errors;
}
