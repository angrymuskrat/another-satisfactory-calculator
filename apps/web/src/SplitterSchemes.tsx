import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Distribution, RoutingGraph } from '../../../packages/domain/beltRouting';
import { EQUAL_OUTPUTS, equalSplit } from '../../../packages/domain/equalSplit';
import { useT, type Messages } from './i18n';
import { formatNumber } from './i18n/format';
import './splitterSchemes.css';

type Fraction = Distribution['shares'][number];
const fraction = (value: Fraction) => `${value.numerator}/${value.denominator}`;
const amount = (value: Fraction) => value.numerator / value.denominator;
const format = (value: number) => formatNumber(value, 4);

function graphLabels(graph: RoutingGraph, t: Messages): Map<string, string> {
  const counters = { input: 0, split: 0, merge: 0, output: 0 };
  const names = t.splitterSchemes.nodeNames;
  return new Map(graph.nodes.map(node => [node.id, `${names[node.kind]} ${++counters[node.kind]}`]));
}

function DistributionGraph({ distribution, labels }: { distribution: Distribution; labels: Map<string, string> }) {
  const t = useT();
  const { graph } = distribution;
  const layers = new Map<number, RoutingGraph['nodes']>();
  for (const node of graph.nodes) {
    const layer = node.kind === 'output' ? distribution.depth + 1 : node.depth;
    layers.set(layer, [...(layers.get(layer) ?? []), node]);
  }
  const height = Math.max(150, ...[...layers.values()].map(nodes => nodes.length * 68 + 30));
  const width = (distribution.depth + 2) * 180;
  const positions = new Map(graph.nodes.map(node => {
    const layer = node.kind === 'output' ? distribution.depth + 1 : node.depth;
    const nodes = layers.get(layer)!;
    return [node.id, { x: layer * 180 + 90, y: (nodes.indexOf(node) + 0.5) * (height - 30) / nodes.length + 15 }];
  }));
  const scroll = useRef<HTMLDivElement>(null);
  // Вход стоит по середине высоты дерева: без сдвига у крупной схемы он за краем окна.
  useLayoutEffect(() => {
    const area = scroll.current!;
    area.scrollTop = (area.scrollHeight - area.clientHeight) / 2;
    area.scrollLeft = 0;
  }, [distribution]);
  return <div className="splitter-graph-scroll" ref={scroll} role="region" tabIndex={0} aria-label={t.splitterSchemes.scrollableScheme}><svg role="img" aria-label={t.splitterSchemes.graphLabel} viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
    <title>{t.splitterSchemes.graphTitle}</title>
    {graph.edges.map((edge, index) => {
      const from = positions.get(edge.from)!, to = positions.get(edge.to)!;
      return <path key={index} d={`M ${from.x + 64} ${from.y} C ${from.x + 95} ${from.y}, ${to.x - 95} ${to.y}, ${to.x - 64} ${to.y}`}><title>{labels.get(edge.from)} → {labels.get(edge.to)}: {fraction(edge)}</title></path>;
    })}
    {graph.nodes.map(node => {
      const position = positions.get(node.id)!;
      return <g key={node.id} transform={`translate(${position.x},${position.y})`} className={`splitter-node ${node.kind}`}><rect x={-64} y={-19} width={128} height={38} rx={3} /><text textAnchor="middle" dominantBaseline="central">{labels.get(node.id)}</text></g>;
    })}
  </svg></div>;
}

export function SplitterSchemes() {
  const t = useT();
  const [outputs, setOutputs] = useState<typeof EQUAL_OUTPUTS[number]>(2);
  const [inputRate, setInputRate] = useState('');
  const [beltRate, setBeltRate] = useState('');
  const selected = useMemo(() => equalSplit(outputs), [outputs]);
  const labels = useMemo(() => graphLabels(selected.graph, t), [selected, t]);
  const rate = inputRate.trim() === '' ? null : Number(inputRate.replace(',', '.'));
  const capacity = beltRate.trim() === '' ? null : Number(beltRate.replace(',', '.'));
  const validRate = rate !== null && Number.isFinite(rate) && rate >= 0;
  const validCapacity = capacity !== null && Number.isFinite(capacity) && capacity > 0;
  const overloaded = validRate && validCapacity ? selected.graph.edges.filter(edge => rate * amount(edge) > capacity + 1e-9) : [];

  return <section className="splitter-schemes panel" aria-label={t.splitterSchemes.title}>
    <h2>{t.splitterSchemes.title}</h2>
    <p className="hint">{t.splitterSchemes.intro}</p>
    <div className="splitter-filters">
      <label>{t.splitterSchemes.outputCount}<select value={outputs} onChange={event => setOutputs(Number(event.target.value) as typeof outputs)}>{EQUAL_OUTPUTS.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    </div>
    <article className="splitter-details"><h3>{t.splitterSchemes.verified}</h3>
      <p>{t.splitterSchemes.verifiedMeta(selected.depth, selected.splitters)}</p>
      <div className="splitter-filters"><label>{t.splitterSchemes.trialInput}<input inputMode="decimal" aria-invalid={rate !== null && !validRate} value={inputRate} placeholder={t.splitterSchemes.notSet} onChange={event => setInputRate(event.target.value)} /></label><label>{t.splitterSchemes.beltCapacity}<input inputMode="decimal" aria-invalid={capacity !== null && !validCapacity} value={beltRate} placeholder={t.splitterSchemes.notSetFeminine} onChange={event => setBeltRate(event.target.value)} /></label></div>
      {(rate !== null && !validRate || capacity !== null && !validCapacity) && <p role="alert" className="form-error">{t.splitterSchemes.invalidRates}</p>}
      {validRate && validCapacity && (overloaded.length ? <p role="alert" className="alert warning">{t.splitterSchemes.overloaded(overloaded.length)}</p> : <p className="green">{t.splitterSchemes.allFit}</p>)}
      <div className="splitter-table-scroll" role="region" tabIndex={0} aria-label={t.splitterSchemes.finalOutputs}><table><thead><tr><th scope="col">{t.splitterSchemes.outputHeader}</th><th scope="col">{t.splitterSchemes.shareHeader}</th><th scope="col">%</th>{validRate && <th scope="col">{t.splitterSchemes.itemsPerMinute}</th>}</tr></thead><tbody>{selected.graph.nodes.filter(node => node.kind === 'output').map(node => {
        const edge = selected.graph.edges.find(value => value.to === node.id)!;
        return <tr key={node.id}><td>{labels.get(node.id)}</td><td>{fraction(edge)}</td><td>{format(amount(edge) * 100)}</td>{validRate && <td>{format(rate * amount(edge))}</td>}</tr>;
      })}</tbody></table></div>
      <DistributionGraph distribution={selected} labels={labels} />
      <details><summary>{t.splitterSchemes.allConnections}</summary><ul aria-label={t.splitterSchemes.connectionsLabel}>{selected.graph.edges.map((edge, index) => <li key={index}>{labels.get(edge.from)} → {labels.get(edge.to)}: {fraction(edge)} ({format(amount(edge) * 100)}%){validRate && t.splitterSchemes.edgeRate(format(rate * amount(edge)))}{overloaded.includes(edge) && t.splitterSchemes.edgeOverload}</li>)}</ul></details>
      <p className="hint">{t.splitterSchemes.detailsHint}</p>
    </article>
  </section>;
}
