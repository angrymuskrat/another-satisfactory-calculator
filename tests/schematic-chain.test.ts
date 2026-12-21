import { describe, expect, it } from 'vitest';
import { itemChain } from '../packages/domain/schematicChain';
import type { SchematicEdge } from '../packages/domain/schematic';

const edge = (id: string, from: string, to: string, itemId: string, kind: SchematicEdge['kind'] = 'flow') =>
  ({ id, from, to, kind, itemId, rate: 10, parallel: 1 }) as SchematicEdge;

const line = [
  edge('ore', 'miner', 'smelter', 'ore'),
  edge('ingot', 'smelter', 'plater', 'ingot'),
  edge('plate', 'plater', 'maker', 'plate'),
  edge('product', 'maker', 'out', 'gadget'),
];

describe('цепочка предмета', () => {
  it('содержит связи предмета, оба их конца и всё выше производителей, но не то, что ниже потребителей', () => {
    const chain = itemChain({ edges: line }, 'ingot');
    expect([...chain.edges].sort()).toEqual(['ingot', 'ore']);
    expect([...chain.nodes].sort()).toEqual(['miner', 'plater', 'smelter']);
  });

  it('неизвестный предмет даёт пустые множества', () => {
    const chain = itemChain({ edges: line }, 'nothing');
    expect(chain.nodes.size).toBe(0);
    expect(chain.edges.size).toBe(0);
  });

  it('цикл завершается, каждая связь входит один раз', () => {
    const cycle = [edge('ab', 'a', 'b', 'x'), edge('ba', 'b', 'a', 'y'), edge('in', 'src', 'a', 'z')];
    const chain = itemChain({ edges: cycle }, 'x');
    expect([...chain.edges].sort()).toEqual(['ab', 'ba', 'in']);
    expect([...chain.nodes].sort()).toEqual(['a', 'b', 'src']);
  });

  it('связи control не входят ни как предмет, ни как путь вверх', () => {
    const graph = [edge('flow', 'smelter', 'plater', 'ingot'), edge('well', 'well', 'smelter', 'ore', 'control'), edge('belt', 'miner', 'smelter', 'ore')];
    const chain = itemChain({ edges: graph }, 'ingot');
    expect([...chain.edges].sort()).toEqual(['belt', 'flow']);
    expect(chain.nodes.has('well')).toBe(false);
    expect(itemChain({ edges: graph }, 'ore').edges.has('well')).toBe(false);
  });

  it('проходит через разделитель между производителем и потребителем', () => {
    const graph = [edge('ore', 'miner', 'smelter', 'ore'), edge('a', 'smelter', 'split', 'ingot'), edge('b', 'split', 'plater', 'ingot'), edge('c', 'split', 'caster', 'ingot'), edge('plate', 'plater', 'maker', 'plate')];
    const chain = itemChain({ edges: graph }, 'ingot');
    expect([...chain.edges].sort()).toEqual(['a', 'b', 'c', 'ore']);
    expect([...chain.nodes].sort()).toEqual(['caster', 'miner', 'plater', 'smelter', 'split']);
  });

  it('узел, который и потребляет предмет, и производит его, ведёт цепочку выше', () => {
    const graph = [edge('ore', 'miner', 'x', 'ore'), edge('first', 'smelter', 'x', 'ingot'), edge('second', 'x', 'y', 'ingot')];
    const chain = itemChain({ edges: graph }, 'ingot');
    expect([...chain.edges].sort()).toEqual(['first', 'ore', 'second']);
    expect([...chain.nodes].sort()).toEqual(['miner', 'smelter', 'x', 'y']);
  });
});
