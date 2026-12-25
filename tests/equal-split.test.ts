import { describe, expect, it } from 'vitest';
import { DistributionSearch, validateDistribution } from '../packages/domain/beltRouting';
import { EQUAL_OUTPUTS, equalSplit } from '../packages/domain/equalSplit';

const splitters: Record<(typeof EQUAL_OUTPUTS)[number], number> = { 2: 1, 3: 1, 4: 3, 6: 3, 8: 7, 9: 4, 12: 7, 16: 15, 18: 9, 24: 15, 27: 13, 36: 19, 54: 27, 81: 40 };

describe('деление на равные потоки', () => {
  it('предлагает четырнадцать чисел выходов', () => {
    expect(EQUAL_OUTPUTS).toEqual([2, 3, 4, 6, 8, 9, 12, 16, 18, 24, 27, 36, 54, 81]);
  });

  it.each(EQUAL_OUTPUTS)('%i выходов: проверенное дерево разделителей', outputs => {
    const scheme = equalSplit(outputs);
    expect(validateDistribution(scheme, 4)).toEqual([]);
    expect(scheme.shares).toEqual(Array.from({ length: outputs }, () => ({ numerator: 1, denominator: outputs })));
    expect(scheme.splitters).toBe(splitters[outputs]);
    expect(scheme.mergers).toBe(0);
    expect(scheme.graph.nodes.filter(node => node.kind === 'output')).toHaveLength(outputs);
  });

  it('делит сначала на два, потом на три', () => {
    const { nodes, edges } = equalSplit(6).graph;
    expect(nodes.map(node => node.id)).toEqual(['input', 'device-0', 'device-1', 'device-2', ...Array.from({ length: 6 }, (_, index) => `output-${index}`)]);
    expect(edges.filter(edge => edge.from === 'device-0').map(edge => edge.to)).toEqual(['device-1', 'device-2']);
    expect(edges.filter(edge => edge.from === 'device-1')).toHaveLength(3);
  });

  it.each([1, 2, 3] as const)('глубина %i: те же числа выходов, глубина и число устройств, что у полного перебора', depth => {
    const search = new DistributionSearch(depth).advance({ maxStates: 1_000_000, maxResults: 1_000_000 });
    expect(search.complete).toBe(true);
    const summary = (value: { shares: unknown[]; depth: number; splitters: number; mergers: number }) =>
      [value.shares.length, value.depth, value.splitters + value.mergers];
    const equal = search.results.filter(value => value.shares.length > 1 && value.shares.every(share => share.numerator === 1 && share.denominator === value.shares.length));
    expect(equal.map(summary).sort((a, b) => a[0] - b[0]))
      .toEqual(EQUAL_OUTPUTS.map(equalSplit).filter(value => value.depth <= depth).map(summary));
  }, 60_000);
});
