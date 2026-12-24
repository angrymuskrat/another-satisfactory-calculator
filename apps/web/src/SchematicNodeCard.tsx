import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Factory, GitFork, Minus, Plus } from 'lucide-react';
import type { Catalog } from '../../../packages/domain/types';
import type { MachineSpan, SchematicNode } from '../../../packages/domain/schematic';
import { builtCount, type BuiltRanges, type constructionDependencies, type MissingSupply } from '../../../packages/domain/constructionProgress';
import { ItemIcon, unit } from './controls';
import { displayClock, displayNumber } from './displayNumber';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import type { Rect } from './schematicLayout';

export const number = displayNumber;
export type Destination = Pick<MissingSupply, 'id' | 'index'>;
export type NodeProgress = ReturnType<ReturnType<typeof constructionDependencies>>;
type Item = Catalog['items'][number];

export function buildCounts(node: SchematicNode, built: BuiltRanges) {
  const parts = node.parts ?? [];
  return { parts, total: parts.reduce((sum, p) => sum + p.count, 0), done: builtCount(built, parts) };
}

export function nodeReadiness(node: SchematicNode, progress: NodeProgress | undefined, built: BuiltRanges) {
  if (!progress) return undefined;
  const { total, done } = buildCounts(node, built);
  return done === total ? 'built' : progress.ready ? 'ready' : 'waiting';
}

type Mark = (parts: MachineSpan[], count: number) => void;

/** Build marks of a node; `adjustable` adds the count of built machines, taken in `parts` order. */
export function BuildMark({ node, progress, built, mark, items, onGoTo, adjustable = false }: {
  node: SchematicNode; progress: NodeProgress; built: BuiltRanges; mark: Mark; items: Map<string, Item>;
  onGoTo: (destination: Destination) => void; adjustable?: boolean;
}) {
  const t = useT();
  const { parts, total, done } = buildCounts(node, built);
  const verb = node.kind === 'source' ? t.schematicNodeCard.supplyReady : t.schematicNodeCard.built, counted = adjustable && total > 1;
  const set = (n: number) => mark(parts, Math.min(total, Math.max(0, Math.round(n))));
  const missing = progress.missing[0];
  const missingItem = missing && items.get(missing.itemId ?? '');
  const label = renderMessage(node.label, t);
  const ready = !missing && done < total && progress.ready > 0;
  // A 250 px card fits the status only next to a short label: the word or the count, not both.
  const tight = !adjustable && (!!missing || ready);
  return <div className="schematic-progress">
    <label><input type="checkbox" aria-label={t.schematicNodeCard.checkLabel(verb, label, !adjustable && total > 1 ? t.schematicNodeCard.progress(done, total) : undefined)} checked={done === total}
      ref={el => { if (el) el.indeterminate = done > 0 && done < total; }} onChange={e => set(e.target.checked ? total : 0)} />
      {(!tight || total === 1) && verb}{!counted && (adjustable || total > 1) && t.schematicNodeCard.progress(done, total)}</label>
    {counted && <span className="schematic-count">
      <button type="button" className="icon-button" aria-label={t.schematicNodeCard.removeOne(label)} disabled={done <= 0} onClick={() => set(done - 1)}><Minus size={14} /></button>
      <input type="number" min={0} max={total} step={1} aria-label={t.schematicNodeCard.builtCount(label)} value={done}
        onChange={e => { if (e.target.value !== '' && Number.isFinite(e.target.valueAsNumber)) set(e.target.valueAsNumber); }} />
      <button type="button" className="icon-button" aria-label={t.schematicNodeCard.addOne(label)} disabled={done >= total} onClick={() => set(done + 1)}><Plus size={14} /></button>
      {t.schematicNodeCard.ofTotal(total)}</span>}
    {missing
      ? <button className="text-button" type="button" title={`${missingItem ? gameName('item', missingItem.id, missingItem.name) : t.schematicNodeCard.connection} · ${renderMessage(missing.label, t)}`} onClick={() => onGoTo(missing)}>{t.schematicNodeCard.waitsSupply}</button>
      : ready && <small>{progress.together ? t.schematicNodeCard.buildTogether : t.schematicNodeCard.canBuild}</small>}
  </div>;
}

function useJustBuilt(readiness: ReturnType<typeof nodeReadiness>) {
  const previous = useRef(readiness);
  const [justBuilt, setJustBuilt] = useState(false);
  useEffect(() => {
    if (readiness !== 'built') setJustBuilt(false);
    else if (previous.current && previous.current !== 'built' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setJustBuilt(true);
    previous.current = readiness;
  }, [readiness]);
  return [justBuilt, () => setJustBuilt(false)] as const;
}

export function SchematicNodeCard({ node, level, rect, items, progress, built, mark, selected, next = false, muted, detailId, buttonRef, onSelect, onGoTo, clockLimit, children }: {
  node: SchematicNode; level: 'medium' | 'close'; rect: Rect; items: Map<string, Item>; clockLimit: number;
  progress?: NodeProgress; built: BuiltRanges; mark: Mark;
  selected: boolean; next?: boolean; muted: boolean; detailId: string; buttonRef: (element: HTMLButtonElement | null) => void;
  onSelect: () => void; onGoTo: (destination: Destination) => void; children?: ReactNode;
}) {
  const t = useT();
  const item = (id?: string) => id ? items.get(id) : undefined;
  const junction = node.kind === 'merge' || node.kind === 'split';
  const readiness = nodeReadiness(node, progress, built);
  const [justBuilt, clearJustBuilt] = useJustBuilt(readiness);
  const { total, done } = buildCounts(node, built);
  const label = renderMessage(node.label, t);
  const subtitle = node.configurations.length === 1 ? renderMessage(node.configurations[0].name, t)
    : node.configurations.length > 1 ? t.schematicNodeCard.configurations(node.configurations.length)
    : junction ? `${number(node.inputs[0]?.rate ?? 0)} ${unit(item(node.itemId))}` : t.schematicNodeCard.kinds[node.kind];
  const differentClocks = new Set(node.configurations.map(g => g.clock)).size > 1;
  const flow = (direction: 'inputs' | 'outputs') => node[direction].map(f => <li key={direction + f.itemId} className={direction}>
    <ItemIcon item={item(f.itemId)} size={14} /><span>{gameName('item', f.itemId, item(f.itemId)?.name ?? f.itemId)}</span><strong>{number(f.rate)} {unit(item(f.itemId))}</strong></li>);
  const source = node.kind === 'source';
  return <article data-node-id={node.id} data-kind={node.kind} data-building-id={node.buildingId} data-count={node.count} data-progress={readiness}
    style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    className={`schematic-node ${level} ${readiness ?? ''} ${junction ? 'junction' : ''} ${item(node.itemId)?.fluid ? 'fluid' : ''} ${selected ? 'selected' : muted ? 'muted-node' : ''} ${next ? 'next' : ''} ${justBuilt ? 'just-built' : ''}`} onAnimationEnd={e => { if (e.target === e.currentTarget) clearJustBuilt(); }}>
    <button type="button" ref={buttonRef} className="schematic-node-button" aria-pressed={selected} aria-controls={detailId} onClick={onSelect} title={`${label}${node.count > 0 && !junction ? ` ×${node.count}` : ''} · ${subtitle}`}>
      <span className="schematic-node-title">{junction ? <GitFork size={16} /> : node.count ? <Factory size={16} /> : <ItemIcon item={item(node.itemId)} size={18} />}
        {node.count > 0 && !junction && <b>×{node.count}</b>}<strong>{label}</strong></span>
      <span className="schematic-recipe">{subtitle}</span>
      {next && <span className="schematic-next-tag">{t.schematicNodeCard.next}</span>}
      {level === 'medium' && total > 0 && <span className="sr-only">{t.schematicNodeCard.builtOf(done, total)}</span>}
    </button>
    {children}
    {total > 0 && <span className="schematic-built-bar" aria-hidden="true" style={{ '--built-share': done / total } as CSSProperties} />}
    {level === 'close' && <>
      <div className="schematic-settings">
        {node.clock !== null && <span>{differentClocks ? t.schematicNodeCard.averageClock : t.schematicNodeCard.clock} <strong>{differentClocks ? number(node.clock) : displayClock(node.clock, clockLimit)}%</strong></span>}
        {(node.configurations.length > 0 || source) && <span className="schematic-power">⚡ {node.averagePower === null ? t.schematicNodeCard.supplyEnergyUnknown : <strong>{t.schematicNodeCard.power(number(node.averagePower))}</strong>}</span>}
      </div>
      <ul className="schematic-flows">{flow('inputs')}{flow('outputs')}</ul>
      {progress && <BuildMark node={node} progress={progress} built={built} mark={mark} items={items} onGoTo={onGoTo} />}
    </>}
  </article>;
}
