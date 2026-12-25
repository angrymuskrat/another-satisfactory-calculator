import { Fragment, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Maximize2, Minus, Plus, Search, X } from 'lucide-react';
import type { Catalog } from '../../../packages/domain/types';
import type { ConstructionModel } from '../../../packages/domain/construction';
import { buildSchematic, filterSchematicFlows, SCHEMATIC_MIN_FLOW_SHARE, type MachineSpan, type SchematicDestinations, type SchematicEdge, type SchematicMode, type SchematicModel, type SchematicNode } from '../../../packages/domain/schematic';
import { builtCount, constructionDependencies, type BuiltRanges } from '../../../packages/domain/constructionProgress';
import { unit } from './controls';
import { ItemLink } from './ItemLink';
import { AlternatesLink } from './AlternatesLink';
import { ItemPageContext, type OpenItem } from './screenUrl';
import { useT } from './i18n';
import { errorText } from './i18n/errorText';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { useSchematicNavigation } from './useSchematicNavigation';
import { anchorNode, placeFlowLabels, placeSchematicNodes, routeSchematicEdges, toCloseCoordinates, zoomAnchor, type Point } from './schematicLayout';
import type { MediumLayout } from './schematicElk';
import { useSchematicLayout } from './useSchematicLayout';
import { chooseDetail, useSchematicDetail, type SchematicDetail } from './schematicDetail';
import { chooseMotion, flowDots, flowSpeed, MOTION_EDGE_LIMIT, useReducedMotion, useSchematicMotion } from './schematicMotion';
import { itemColor, itemLineWidth } from './schematicColors';
import { BuildMark, number, SchematicNodeCard, type Destination } from './SchematicNodeCard';
import { displayClock } from './displayNumber';
import { MoveNode, useSchematicPositions } from './SchematicPosition';
import { BeltGroups } from './BeltGroups';
import { SchematicMinimap } from './SchematicMinimap';
import { itemChain } from '../../../packages/domain/schematicChain';
import { findNodes } from './schematicSearch';
import { BuildFilterEmpty, BuildFilterSwitch } from './BuildFilter';
import { matchesBuildFilter, type BuildFilter } from '../../../packages/domain/buildFilter';
import './schematic.css';

type Tracking = { built: BuiltRanges; mark: (parts: MachineSpan[], count: number) => void };
type Level = 'medium' | 'close';
type CanvasProps = Tracking & {
  catalog: Catalog; graph: SchematicModel; dependencies: ReturnType<typeof constructionDependencies>;
  manual: ReturnType<typeof useSchematicPositions>; transport: ConstructionModel['transport']; beltGroups: boolean;
  residueItemIds?: readonly string[]; closeForResidue: (id: string) => void;
  filter: BuildFilter; onFilter: (filter: BuildFilter) => void;
  nextId?: string; focus?: string | null; onFocused?: () => void;
  clockLimit: number; flowMotion: boolean;
};
const LEVELS: Record<SchematicDetail, Level> = { full: 'close', brief: 'medium' };
const represents = (n: SchematicNode, target: Destination) => n.parts?.some(p => p.id === target.id && p.first <= target.index && target.index < p.first + p.count);
type Size = { width: number; height: number };
const fits = (room: Size, layout: Size) => Math.min(room.width / layout.width, room.height / layout.height);
// One pixel of slack keeps a fitted canvas from rounding into scrollbars.
const roomOf = (e: HTMLElement): Size => ({ width: e.offsetWidth - 2 * e.clientLeft - 1, height: e.offsetHeight - 2 * e.clientTop - 1 });

function SchematicCanvas(props: CanvasProps) {
  const t = useT();
  const state = useSchematicLayout(props.graph);
  if (state.status === 'pending') return <p className="hint schematic-layout-state" role="status">{t.schematic.layoutPending}</p>;
  if (state.status === 'error') return <p className="hint schematic-layout-state" role="alert">{t.schematic.layoutFailed}</p>;
  return <SchematicView {...props} layouts={state.layout} />;
}

function SchematicView({ catalog, graph, built, mark, dependencies, manual, transport, beltGroups, residueItemIds, closeForResidue, layouts, filter, onFilter, nextId, focus, onFocused, clockLimit, flowMotion }: CanvasProps & {
  layouts: { medium: MediumLayout; close: MediumLayout };
}) {
  const t = useT();
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [chainItem, setChainItem] = useState<string | null>(null);
  // Manual positions, including the drag preview, are kept in medium coordinates.
  const [preview, setPreview] = useState<{ id: string; point: Point } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const positions = useMemo(() => preview ? { ...manual.positions, [preview.id]: preview.point } : manual.positions, [manual.positions, preview]);
  const placed = useMemo(() => ({
    medium: placeSchematicNodes(layouts.medium, positions),
    close: placeSchematicNodes(layouts.close, Object.fromEntries(Object.entries(positions).map(([id, p]) => [id, toCloseCoordinates(p, layouts.medium, layouts.close)]))),
  }), [layouts, positions]);
  // Measured without scrollbars, so reaching the fit does not move the limit.
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const read = () => {
      const next = roomOf(element);
      if (next.width > 0 && next.height > 0) setRoom(r => r?.width === next.width && r.height === next.height ? r : next);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const minZoomOf = (target: Level) => Math.max(.1, room ? Math.min(.9, fits(room, placed[target])) : .1);
  const detail = useSchematicDetail();
  const [level, setLevel] = useState(LEVELS[detail]);
  const layout = placed[level], minZoom = minZoomOf(level);
  const { zoom, zoomTo, show, dragging, bindings } = useSchematicNavigation(viewport, minZoom);
  // `level` trails `detail` by one commit: the scroll must be read while the canvas still has the old layout,
  // otherwise the browser has already clamped it to the new size.
  useLayoutEffect(() => {
    const next = LEVELS[detail], element = viewport.current;
    if (next === level || !element) return;
    const scroll = { scrollLeft: element.scrollLeft, scrollTop: element.scrollTop }, centre = { x: element.clientWidth / 2, y: element.clientHeight / 2 };
    const id = anchorNode(layout, { x: scroll.scrollLeft / zoom, y: scroll.scrollTop / zoom, width: element.clientWidth / zoom, height: element.clientHeight / zoom }, selected);
    const nextZoom = Math.max(zoom, minZoomOf(next));
    setLevel(next);
    show(nextZoom, zoomAnchor(layout, placed[next], id, centre, zoom, nextZoom, scroll));
  }, [detail, level]);
  const [query, setQuery] = useState(''), [hit, setHit] = useState(-1);
  const order = useMemo(() => Object.entries(layout.rects).sort(([, a], [, b]) => a.x - b.x || a.y - b.y).map(([id]) => id), [layout]);
  const matches = useMemo(() => findNodes(graph, catalog, query, order), [graph, catalog, query, order]);
  const toMedium = (p: Point): Point => level === 'medium' || !layouts.close.width || !layouts.close.height ? p
    : { x: p.x * layouts.medium.width / layouts.close.width, y: p.y * layouts.medium.height / layouts.close.height };
  const moved = useMemo(() => new Set(Object.keys(positions).filter(id => layout.rects[id])), [positions, layout]);
  const fallback = useMemo(() => moved.size ? routeSchematicEdges(graph, layout, moved) : {}, [graph, layout, moved]);
  const lines = useMemo(() => {
    const result = new Map<string, Point[]>();
    for (const e of graph.edges) {
      const own = layouts[level].bends[e.id];
      const points = !moved.has(e.from) && !moved.has(e.to) && own?.length >= 2 ? own : fallback[e.id]?.points;
      if (points) result.set(e.id, points);
    }
    return result;
  }, [graph, layouts, level, moved, fallback]);
  const marker = useId().replaceAll(':', ''), detailId = useId();
  const items = useMemo(() => new Map(catalog.items.map(i => [i.id, i])), [catalog]);
  const item = (id?: string) => id ? items.get(id) : undefined;
  const itemName = (id: string) => gameName('item', id, item(id)?.name ?? id);
  const active = graph.nodes.find(n => n.id === selected);
  const byId = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph]);
  const nodeLabel = (id: string) => renderMessage(byId.get(id)!.label, t);
  const progress = useMemo(() => new Map(graph.nodes.filter(n => n.parts?.length).map(n => [n.id, dependencies(n.parts!, built)])), [graph, built, dependencies]);
  const matchesFilter = (node: SchematicNode) => {
    const status = progress.get(node.id);
    return !status || matchesBuildFilter(filter, { built: builtCount(built, node.parts!), ready: status.ready });
  };
  const readyNodes = [...progress].filter(([, p]) => p.ready);
  const allBuilt = graph.nodes.every(n => !n.parts?.length || builtCount(built, n.parts) === n.parts.reduce((sum, p) => sum + p.count, 0));
  const chain = useMemo(() => chainItem === null ? null : itemChain(graph, chainItem), [graph, chainItem]);
  const incident = graph.edges.filter(e => e.from === selected || e.to === selected);
  const neighbors = new Set(incident.flatMap(e => [e.from, e.to]));
  const select = (id: string, focus = false) => {
    setSelected(id);
    setSelectedEdge(null);
    if (focus) { buttons.current.get(id)?.focus({ preventScroll: true }); buttons.current.get(id)?.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  };
  const goTo = (destination: Destination) => {
    const node = graph.nodes.find(n => represents(n, destination));
    if (node) select(node.id, true);
  };
  const edgeText = (edge: SchematicEdge) => edge.kind === 'control' ? t.schematic.wellLink : t.schematic.edge(itemName(edge.itemId!), number(edge.rate), unit(item(edge.itemId)), edge.share !== undefined ? number(edge.share * 100) : undefined);
  const capacity = (e: SchematicEdge) => item(e.itemId)?.fluid ? transport.pipe : transport.belt;
  const capacityName = (e: SchematicEdge) => { const line = capacity(e); return gameName(item(e.itemId)?.fluid ? 'pipe' : 'belt', line.id, line.name); };
  const selectedLink = graph.edges.find(e => e.id === selectedEdge);
  const residueLinks = residueItemIds?.filter(id => item(id)?.fluid && (selectedLink
    ? selectedLink.itemId === id : active?.outputs.some(f => f.itemId === id && f.rate > 0)));
  const isReturn = (e: SchematicEdge) => e.kind === 'flow' && byId.get(e.to)!.stage <= byId.get(e.from)!.stage
    && graph.cycles.some(c => c.internalFlows.some(f => f.itemId === e.itemId) && byId.get(e.to)!.configurations.some(g => c.recipeIds.includes(g.id)));
  const highlight = (e: SchematicEdge) => chain ? chain.edges.has(e.id) : selectedEdge ? e.id === selectedEdge : !selected || e.from === selected || e.to === selected;
  const labelText = (e: SchematicEdge) => `${number(e.rate)}${e.parallel > 1 ? ` ×${e.parallel}` : ''}`;
  const labels = useMemo(() => placeFlowLabels(layout, graph.edges.filter(e => e.kind === 'flow' && highlight(e) && lines.has(e.id)).map(e => {
    const end = lines.get(e.id)!.at(-1)!, width = (item(e.itemId)?.icon ? 20 : 4) + labelText(e).length * 7 + 4;
    // 40 px in front of the consumer's port; wider labels move left so they stay off the card.
    return { id: e.id, at: { x: end.x - Math.max(40, width / 2 + 4), y: end.y }, width, height: 20 };
  })), [graph, layout, lines, items, selected, selectedEdge, chain]);
  const motionOn = useSchematicMotion(), reducedMotion = useReducedMotion(), motionId = useId();
  const dots = useMemo(() => {
    const result = new Map<string, ReturnType<typeof flowDots>>();
    if (!flowMotion || !motionOn || reducedMotion) return result;
    const flows = graph.edges.filter(e => e.kind === 'flow' && e.itemId && lines.has(e.id));
    const chosen = !!selected || !!selectedEdge || chainItem !== null;
    const medium = (e: SchematicEdge) => item(e.itemId)?.fluid ? 'fluid' : 'solid';
    const maxRate = { solid: 0, fluid: 0 };
    for (const e of flows) maxRate[medium(e)] = Math.max(maxRate[medium(e)], e.rate);
    for (const e of flows) {
      if (flows.length > MOTION_EDGE_LIMIT && !(chosen && highlight(e))) continue;
      result.set(e.id, flowDots(lines.get(e.id)!, flowSpeed(e.rate, maxRate[medium(e)])));
    }
    return result;
  }, [graph, lines, items, flowMotion, motionOn, reducedMotion, selected, selectedEdge, chain, chainItem]);
  const visibleEdge = (edge: SchematicEdge) => {
    const points = lines.get(edge.id);
    if (!points) return null;
    const fluid = !!item(edge.itemId)?.fluid, icon = item(edge.itemId)?.icon, label = labels.get(edge.id);
    const back = layout.rects[edge.to].x < layout.rects[edge.from].x;
    const style = edge.kind === 'flow' && edge.itemId ? { '--edge-color': itemColor(edge.itemId, fluid), '--edge-width': `${itemLineWidth(fluid)}px` } as CSSProperties : undefined;
    const left = label && label.x - ((icon ? 20 : 4) + labelText(edge).length * 7 + 4) / 2;
    return <g key={edge.id} data-rate={edge.rate} data-item-id={edge.itemId} style={style}
      className={`${edge.kind} ${fluid ? 'fluid' : ''} ${back ? 'back' : ''} ${highlight(edge) ? '' : 'dim'} ${selectedEdge === edge.id ? 'picked' : ''}`}>
      <path d={points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')} markerEnd={`url(#${marker})`} onClick={() => { select(edge.from); setSelectedEdge(edge.id); }}><title>{nodeLabel(edge.from)} → {nodeLabel(edge.to)} · {edgeText(edge)}</title></path>
      {dots.get(edge.id)?.map((dot, i) => <circle key={i} className="flow-dot" cx={dot.x} cy={dot.y} r="3" aria-hidden="true" style={{ '--dx': `${dot.dx}px`, '--dy': `${dot.dy}px`, animationDuration: `${dot.seconds}s` } as CSSProperties} />)}
      {label && left !== undefined && <>
        {icon && <image href={icon} x={left + 2} y={label.y - 13} width="16" height="16" />}
        <text x={left + (icon ? 20 : 4)} y={label.y}>{labelText(edge)}</text>
      </>}
    </g>;
  };
  const fit = () => {
    const element = viewport.current;
    if (!element) return;
    zoomTo(Math.min(1, fits(roomOf(element), layout)));
  };
  const centre = (id: string) => {
    const element = viewport.current, r = layout.rects[id];
    if (element && r) element.scrollTo({ left: (r.x + r.width / 2) * zoom - element.clientWidth / 2, top: (r.y + r.height / 2) * zoom - element.clientHeight / 2 });
  };
  const clearSearch = () => { setQuery(''); setHit(-1); };
  const holds = (n: SchematicNode, id?: string | null) => !!id && !!n.parts?.some(p => p.id === id);
  useEffect(() => {
    const node = graph.nodes.find(n => holds(n, focus));
    if (!node) return;
    select(node.id, true); centre(node.id); onFocused?.();
  }, [focus]);
  const resetButton = useRef<HTMLButtonElement>(null);
  const resetChain = () => {
    const removed = document.activeElement === resetButton.current;
    setChainItem(null);
    if (removed) viewport.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (chainItem === null) return;
    const listener = (e: KeyboardEvent) => {
      const own = viewport.current?.closest('.schematic-panel, .schematic-dialog');
      if (e.key !== 'Escape' || e.defaultPrevented || !(e.target instanceof Node && own?.contains(e.target))) return;
      const field = e.target instanceof HTMLElement ? e.target : null;
      if (field?.matches('select, textarea, input:not([type="search"])')) return;
      e.preventDefault(); resetChain();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [chainItem]);
  const chainButton = (id: string) => <button type="button" className="text-button" onClick={() => setChainItem(id)}>{t.schematic.chainShow(itemName(id))}</button>;
  const sink = !!active?.configurations.some(g => g.kind === 'sink');
  const differentClocks = !!active && new Set(active.configurations.map(g => g.clock)).size > 1;
  const differentDuties = !!active && new Set(active.configurations.map(g => g.activeDuty)).size > 1;
  const duty = active?.count ? active.configurations.reduce((s, g) => s + g.count * g.activeDuty, 0) / active.count : null;
  const generated = active?.configurations.some(g => g.generatedPower !== undefined) ? active.configurations.reduce((n, g) => n + (g.generatedPower ?? 0), 0) : null;
  return <>
    <div className="schematic-controls"><div className="schematic-zoom" role="group" aria-label={t.schematic.zoomGroup}>
      <button type="button" className="icon-button" aria-label={t.schematic.zoomOut} disabled={zoom <= minZoom + 1e-9} onClick={() => zoomTo(zoom - .1)}><Minus size={17} /></button>
      <button type="button" className="secondary-button" aria-label={t.schematic.zoom100} onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="icon-button" aria-label={t.schematic.zoomIn} disabled={zoom >= 1.5} onClick={() => zoomTo(zoom + .1)}><Plus size={17} /></button>
      <button type="button" className="secondary-button" onClick={fit}>{t.schematic.fit}</button>
    </div>
    <div className="segmented" role="group" aria-label={t.schematic.detailGroup}>
      {(['full', 'brief'] as const).map(value => <button type="button" key={value} aria-pressed={detail === value} onClick={() => chooseDetail(value)}>{t.schematic.detail[value]}</button>)}
    </div>
    <div className="schematic-search"><Search size={15} aria-hidden="true" /><input type="search" aria-label={t.schematic.searchLabel} placeholder={t.schematic.searchPlaceholder} value={query}
      onChange={e => { setQuery(e.target.value); setHit(-1); }}
      onKeyDown={e => {
        if (e.key === 'Enter' && matches.length) {
          e.preventDefault();
          const next = (hit + 1) % matches.length;
          setHit(next); select(matches[next]); centre(matches[next]);
        } else if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); clearSearch(); }
      }} />
      {query.trim() && <span className="schematic-search-count" role="status">{t.schematic.searchCount(hit + 1, matches.length)}</span>}</div>
    <span className="schematic-motion"><label><input type="checkbox" checked={motionOn && !reducedMotion} disabled={reducedMotion} aria-describedby={reducedMotion ? motionId : undefined} onChange={e => chooseMotion(e.target.checked)} />{t.schematic.motion}</label>{reducedMotion && <span id={motionId} className="hint">{t.schematic.motionSystemOff}</span>}</span>
    <button type="button" className="secondary-button" disabled={!Object.keys(manual.positions).length} onClick={() => manual.save()}>{t.schematic.resetLayout}</button></div>
    {manual.error && <p className="hint" role="alert">{manual.error}</p>}
    {filter !== 'all' && !graph.nodes.some(n => progress.has(n.id) && matchesFilter(n)) && <BuildFilterEmpty filter={filter} onFilter={onFilter} allBuilt={allBuilt} />}
    {filter === 'next' && readyNodes.length > 0 && <div className="schematic-ready-list" aria-label={t.schematic.readyBlocks}>{readyNodes.map(([id, p]) => <button type="button" className="text-button" key={id} onClick={() => goTo(p.firstReady!)}>{nodeLabel(id)} · {p.ready}</button>)}</div>}
    <p className="schematic-chain"><span role="status">{chainItem !== null && t.schematic.chainActive(itemName(chainItem))}</span>{chainItem !== null && <button type="button" className="text-button" ref={resetButton} onClick={resetChain}>{t.schematic.chainReset}</button>}</p>
    <div className="schematic-stage"><div className="schematic-frame"><div className={`schematic-viewport${dragging ? ' is-dragging' : ''}`} ref={viewport} {...bindings} tabIndex={0} role="group" aria-label={t.schematic.canvasLabel} aria-description={t.schematic.canvasDescription}>
      <div className="schematic-scaled" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
        <div className="schematic-canvas" data-layout="elk" data-level={level} style={{ transform: `scale(${zoom})`, width: layout.width, height: layout.height, '--zoom': zoom } as CSSProperties}>
          <svg className="schematic-edges" width={layout.width} height={layout.height} aria-hidden="true"><defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: 'var(--edge-marker)' }} /></marker></defs>{graph.edges.map(visibleEdge)}</svg>
          {graph.nodes.map(node => {
            const rect = layout.rects[node.id];
            if (!rect) return null;
            const status = progress.get(node.id);
            const outsideChain = !!chain && !chain.nodes.has(node.id), outsideSelection = !!selected && !neighbors.has(node.id), filteredOut = !matchesFilter(node);
            return <SchematicNodeCard key={node.id} node={node} level={level} rect={rect} items={items} progress={status} built={built} mark={mark}
              clockLimit={clockLimit} selected={selected === node.id} next={holds(node, nextId)} muted={(chain ? outsideChain : outsideSelection) || filteredOut} detailId={detailId}
              buttonRef={el => { if (el) buttons.current.set(node.id, el); else buttons.current.delete(node.id); }}
              onSelect={() => select(node.id)} onGoTo={goTo}>
              <MoveNode name={renderMessage(node.label, t)} position={rect} zoom={zoom}
                preview={point => setPreview(point ? { id: node.id, point: toMedium(point) } : null)} save={p => manual.save(node.id, toMedium(p))} />
            </SchematicNodeCard>;
          })}
        </div>
      </div>
    </div>
    <SchematicMinimap layout={layout} viewport={viewport} zoom={zoom} onMove={scroll => { const element = viewport.current; if (element) { element.scrollLeft = scroll.scrollLeft; element.scrollTop = scroll.scrollTop; } }} /></div>
    <div id={detailId} className={`schematic-details${active ? ' is-open' : ''}`} role="region" aria-label={t.schematic.detailsLabel}>
      {active ? <><div className="section-heading"><h3>{renderMessage(active.label, t)}{active.count > 0 && ` ×${active.count}`}</h3><button type="button" className="text-button" onClick={() => { setSelected(null); setSelectedEdge(null); }}>{t.schematic.clearSelection}</button></div>
        {active.routingDepth !== undefined && <p className="schematic-summary">{t.schematic.routing(active.kind === 'split', active.routingDepth)}</p>}
        {sink && <p className="schematic-summary">{t.schematic.sinkSummary}</p>}
        {active.configurations.length > 0 && <p className="schematic-summary">{t.schematic.settings(differentClocks, differentClocks ? number(active.clock!) : displayClock(active.clock!, clockLimit), differentDuties, number(duty! * 100), differentClocks || differentDuties, active.existing, active.count - active.existing)}</p>}
        {(active.configurations.length > 0 || active.kind === 'source') && <p className="schematic-summary">{active.averagePower === null ? t.schematic.supplyEnergyUnknown : t.schematic.power(number(active.averagePower), number(active.peakPower!))}{generated !== null && t.schematic.generated(number(generated))}</p>}
        {progress.has(active.id) && <BuildMark node={active} progress={progress.get(active.id)!} built={built} mark={mark} items={items} onGoTo={goTo} adjustable />}
        {residueLinks?.map(id => <p key={id}><a href={'#residue-' + encodeURIComponent(id)} onClick={() => closeForResidue(id)}>{t.schematic.fixResidue(item(id) ? itemName(id) : undefined)}</a></p>)}
        {!!progress.get(active.id)?.missing.length && <div className="schematic-blockers"><h4>{t.schematic.suppliersNeeded}</h4>{progress.get(active.id)!.missing.map(m =>
          <button type="button" className="text-button" key={JSON.stringify([m.id, m.index, m.itemId])} onClick={() => goTo(m)}>{(m.itemId !== undefined && item(m.itemId)) ? itemName(m.itemId) : t.schematic.wellLink} ← {renderMessage(m.label, t)}</button>)}</div>}
        {active.configurations.length > 0 && <div className="schematic-configurations">{active.configurations.map(g => <div key={g.id}><strong>{t.schematic.configuration(renderMessage(g.name, t), g.count)}</strong>{g.recipeId && <span>{t.schematic.recipe(gameName('recipe', g.recipeId, catalog.recipes.find(r => r.id === g.recipeId)?.name ?? g.recipeId))}</span>}<span>{t.schematic.configurationSettings(displayClock(g.clock, clockLimit), number(g.activeDuty * 100), g.somersloops ?? 0)}</span><span>{t.schematic.configurationPower(number(g.activePower), number(g.averagePower), number(g.peakPower))}</span>{g.powerEstimated && <span>{t.schematic.powerEstimated}</span>}{beltGroups && <BeltGroups catalog={catalog} group={g} transport={transport} />}</div>)}</div>}
        {([[t.construction.input, active.inputs], [t.construction.output, active.outputs]] as const).map(([title, flows]) => flows.length > 0 && <p key={title}>{title}: {flows.map((f, index) => <Fragment key={f.itemId}>{index > 0 && ', '}<ItemLink catalog={catalog} itemId={f.itemId} /></Fragment>)}</p>)}
        {active.outputs.filter(f => f.rate > 0).map(f => <p key={f.itemId}>{chainButton(f.itemId)}{active.configurations.length > 0 && <AlternatesLink catalog={catalog} itemId={f.itemId} />}</p>)}
        <h4>{t.schematic.connectionsTitle}</h4>
        {!!incident.length && <label>{t.schematic.selectEdge} <select value={selectedEdge ?? ''} onChange={e => setSelectedEdge(e.target.value || null)}><option value="">{t.schematic.allConnections}</option>{incident.map(e =>
          <option key={e.id} value={e.id}>{nodeLabel(e.from)} → {nodeLabel(e.to)} · {edgeText(e)}</option>)}</select></label>}
        {selectedLink && <p role="status">{nodeLabel(selectedLink.from)} → {nodeLabel(selectedLink.to)} · {isReturn(selectedLink) && t.schematic.returnFlow}{edgeText(selectedLink)}
          {selectedLink.kind === 'flow' && ` · ${capacityName(selectedLink)}, ${selectedLink.parallel} × ${number(capacity(selectedLink).rate)} ${unit(item(selectedLink.itemId))}`}</p>}
        {selectedLink?.kind === 'flow' && selectedLink.itemId && <p>{chainButton(selectedLink.itemId)}</p>}
        <ul className="schematic-connections">{incident.map(e => {
          const other = graph.nodes.find(n => n.id === (e.from === active.id ? e.to : e.from))!;
          return <li key={e.id}><button type="button" onClick={() => select(other.id, true)}><span>{e.from === active.id ? t.schematic.connectionTo : t.schematic.connectionFrom}{renderMessage(other.label, t)}</span><strong>{edgeText(e)}</strong>{e.kind === 'flow' && <small>{e.physicalRouting ? t.schematic.physicalBelt : t.schematic.parallelLines(e.parallel, !!item(e.itemId)?.fluid)}</small>}</button></li>;
        })}</ul>{!incident.length && <p>{t.schematic.noConnections}</p>}</> : <p className="hint">{t.schematic.selectNode}</p>}
    </div>
  </div>
  </>;
}

export function Schematic({ catalog, model, destinations, mode, scope, built, mark, filter, onFilter, residueItemIds, nextId, focus, onFocused, clockLimit }: Tracking & { clockLimit: number; filter: BuildFilter; onFilter: (filter: BuildFilter) => void; catalog: Catalog; model: ConstructionModel; destinations: SchematicDestinations; mode: SchematicMode; scope: string; residueItemIds?: readonly string[]; nextId?: string; focus?: string | null; onFocused?: () => void }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const manual = useSchematicPositions(scope, mode, model.fingerprint);
  const dialog = useRef<HTMLDialogElement>(null), expandButton = useRef<HTMLButtonElement>(null);
  const residueTarget = useRef<string | null>(null);
  const openItem = useContext(ItemPageContext);
  const openFromDialog: OpenItem | null = openItem && (itemId => {
    dialog.current?.close();
    openItem(itemId, expandButton.current!);
  });
  // Callers rebuild destinations on every render; a new graph would restart the worker layout.
  const destinationsKey = JSON.stringify(destinations);
  const stable = useMemo(() => destinations, [destinationsKey]);
  const tracking = useMemo(() => {
    try { return { dependencies: constructionDependencies(buildSchematic(catalog, model, stable, 'configurations')), error: undefined }; }
    catch (e) { return { error: e instanceof Error ? e : null }; }
  }, [catalog, model, stable]);
  const computed = useMemo(() => {
    try { return { graph: filterSchematicFlows(buildSchematic(catalog, model, stable, mode)), error: undefined }; }
    catch (e) { return { graph: null, error: e instanceof Error ? e : null }; }
  }, [catalog, model, stable, mode]);
  useEffect(() => { if (expanded) dialog.current?.showModal(); }, [expanded]);
  // `undefined`: built; `null`: failed without an Error, so only the fallback explains it.
  const failureText = (error: Error | null | undefined, fallback: string) => error === undefined ? '' : error === null ? fallback : errorText(error, t, '');
  const graph = computed.graph;
  const dependencies = tracking.dependencies;
  if (!graph || !dependencies) return <section className="panel" role="alert"><h3>{t.schematic.recheckFailed}</h3><p>{failureText(computed.error, t.schematic.buildFailed) || failureText(tracking.error, t.schematic.dependenciesFailed)}</p><p>{t.schematic.instructionStays}</p></section>;
  const content = (full: boolean) => <>
    <div className="schematic-heading"><div><h3>{t.schematic.title}</h3><p>{t.schematic.heading(graph.machineCount, graph.physicalRouting ? graph.nodes.filter(node => node.routingDepth !== undefined).length : undefined)}</p></div>
      <div className="schematic-actions">
        {full && <BuildFilterSwitch filter={filter} onFilter={onFilter} />}
        {full ? <button type="button" className="secondary-button schematic-screen" onClick={() => dialog.current?.close()}><X size={17} />{t.schematic.closeSchematic}</button>
          : <button type="button" className="secondary-button schematic-screen" ref={expandButton} onClick={() => setExpanded(true)}><Maximize2 size={17} />{t.schematic.fullscreen}</button>}
        <details className="schematic-help"><summary aria-label={t.schematic.helpLabel} title={t.schematic.helpLabel}>?</summary><p className="hint">{t.schematic.help(!!graph.physicalRouting, number(SCHEMATIC_MIN_FLOW_SHARE * 100))}</p></details>
      </div></div>
    <SchematicCanvas key={mode} catalog={catalog} graph={graph}
      manual={manual} built={built} mark={mark} filter={filter} onFilter={onFilter} dependencies={dependencies} transport={model.transport} beltGroups={!model.beltRouting} residueItemIds={residueItemIds} nextId={nextId} focus={full ? null : focus} onFocused={onFocused}
      clockLimit={clockLimit} flowMotion={full || !expanded}
      closeForResidue={id => { if (full) { residueTarget.current = id; dialog.current?.close(); } }} />
    <div className="schematic-notes-row">
      <details className="schematic-notes"><summary>{t.schematic.howToRead(graph.cycles.length)}</summary><p>{t.schematic.readClock}</p><p>{t.schematic.readRouting(!!graph.physicalRouting)}</p><p>{t.schematic.readPower}</p>{graph.cycles.map(c => <div className="alert warning" key={c.recipeIds.join('|')}><div><strong>{t.schematic.cycleTitle(c.names.map(name => renderMessage(name, t)).join(' → '))}</strong><p>{t.schematic.cycleBody}</p>{c.internalFlows.map(f => <p key={f.itemId}>{t.schematic.cycleFlow(gameName('item', f.itemId, catalog.items.find(i => i.id === f.itemId)?.name ?? f.itemId), number(f.produced), number(f.consumed), unit(catalog.items.find(i => i.id === f.itemId)))}</p>)}</div></div>)}<p>{t.schematic.separateNodes}</p></details>
      {graph.warnings.length > 0 && <details className="schematic-notes"><summary>{t.schematic.residuals(graph.warnings.length)}</summary>{graph.warnings.map(w => renderMessage(w, t)).map(w => <p key={w}>{w}</p>)}</details>}
    </div>
  </>;
  return <><section className="panel schematic-panel" role="region" aria-label={t.schematic.title}>{content(false)}</section><dialog className="schematic-dialog" aria-label={t.schematic.title} ref={dialog} onClose={() => {
    setExpanded(false);
    const id = residueTarget.current;
    residueTarget.current = null;
    if (id) document.getElementById('residue-' + id)?.focus();
    else if (document.activeElement === document.body) expandButton.current?.focus();
  }}>{expanded && <ItemPageContext.Provider value={openFromDialog}>{content(true)}</ItemPageContext.Provider>}</dialog></>;
}
