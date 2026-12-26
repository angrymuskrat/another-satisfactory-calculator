import { memo, useId, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Catalog } from '../../../packages/domain/types';
import type { ConstructionGroup, ConstructionModel } from '../../../packages/domain/construction';
import { orderDependencies } from '../../../packages/domain/dependencies';
import { format, ItemIcon, machineForIcon, unit } from './controls';
import { displayNumber } from './displayNumber';
import { useLocale, useT } from './i18n';
import { NOTES_LANGUAGE } from './i18n/localized';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import mechanics from '../../../packages/game-data/p2-mechanics.json' with { type: 'json' };
import { Schematic } from './Schematic';
import { CopyNumber } from './CopyNumber';
import { ItemLink } from './ItemLink';
import { AlternatesLink } from './AlternatesLink';
import { BeltGroups } from './BeltGroups';
import { MachineMultiple, type MultipleEdit } from './MachineMultiple';
import type { SchematicDestinations, SchematicMode } from '../../../packages/domain/schematic';
import { builtCount, type constructionDependencies } from '../../../packages/domain/constructionProgress';
import { matchesBuildFilter, type BuildFilter } from '../../../packages/domain/buildFilter';
import { FieldHelp } from './FieldHelp';
import { BuildFilterEmpty, BuildFilterSwitch, filterScope, focusBuildFilter } from './BuildFilter';
import { defaultScope, type ConstructionMarks } from './useConstructionMarks';

export type ConstructionView = 'instruction' | SchematicMode;

// Пропсы должны быть стабильны между рендерами: иначе большая инструкция перерисовывается на каждое нажатие клавиши в плане.
export const Construction = memo(function Construction({ catalog, model, destinations, scope = defaultScope, residueItemIds, marks, progress, view, onView, nextId, focus, onFocused, clockLimit, edit }: {
  catalog: Catalog; model: ConstructionModel; destinations: SchematicDestinations; scope?: string; residueItemIds?: readonly string[]; clockLimit: number;
  marks: Pick<ConstructionMarks, 'built' | 'error' | 'mark' | 'markParts'>; edit?: MultipleEdit; progress: ReturnType<typeof constructionDependencies> | null; view: ConstructionView; onView: (view: ConstructionView) => void;
  nextId?: string; focus?: string | null; onFocused?: () => void;
}) {
  const t = useT();
  const [filter, setFilter] = useState<BuildFilter>('all');
  const progressIdBase = useId();
  const views = [['instruction', t.construction.viewInstruction], ['types', t.construction.viewSchematic]] as const;
  const tabId = (value: ConstructionView) => `${progressIdBase}-view-${value}`, panelId = `${progressIdBase}-view-panel`;
  const tabs = useRef<Partial<Record<ConstructionView, HTMLButtonElement | null>>>({});
  const moveTab = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = views.findIndex(([value]) => value === view);
    const steps: Partial<Record<string, number>> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: views.length - 1 };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const [value] = views[(next + views.length) % views.length];
    onView(value);
    tabs.current[value]?.focus();
  };
  const saved = { ranges: marks.built, error: marks.error }, mark = marks.mark;
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const name = (id: string) => gameName('item', id, item(id)?.name ?? id);
  const groups = orderDependencies(model.production.map(g => ({ recipeId: g.id, inputs: g.averageInputs, outputs: g.averageOutputs })));
  const shows = (group: ConstructionGroup) => {
    if (filter === 'all') return true;
    const parts = [{ id: group.id, first: 0, count: group.count }];
    return matchesBuildFilter(filter, { built: builtCount(saved.ranges, parts), ready: progress?.(parts, saved.ranges).ready ?? 0 });
  };
  const allGroups = [...model.production, ...model.extraction, ...model.sinks];
  const shownCount = allGroups.filter(shows).length;
  const allBuilt = allGroups.every(g => builtCount(saved.ranges, [{ id: g.id, first: 0, count: g.count }]) === g.count);
  const panel = useRef<HTMLDivElement>(null);
  // Under a filter the changed group leaves the list and takes the focus with it.
  const markKeepingFocus = (box: HTMLInputElement, parts: { id: string; first: number; count: number }[], count: number) => {
    if (filter === 'all') return mark(parts, count);
    const boxes = () => [...panel.current?.querySelectorAll<HTMLInputElement>('.production-step .step-details input[type="checkbox"]') ?? []];
    const index = boxes().indexOf(box), scope = filterScope(box);
    flushSync(() => mark(parts, count));
    if (box.isConnected) return;
    const rest = boxes();
    const target = rest[Math.min(index, rest.length - 1)];
    if (target) target.focus(); else focusBuildFilter(scope);
  };
  const renderGroup = (group: ConstructionGroup, index: string) => {
    if (!shows(group)) return null;
    const parts = [{ id: group.id, first: 0, count: group.count }];
    const done = builtCount(saved.ranges, parts);
    const groupName = renderMessage(group.name, t);
    const progressId = `${progressIdBase}-${encodeURIComponent(group.id)}`;
    const flowItem = item(group.averageOutputs[0]?.itemId ?? group.averageInputs[0]?.itemId ?? '');
    const machine = group.kind === 'extraction' ? catalog.miners.find(b => b.id === group.buildingId) : catalog.buildings.find(b => b.id === group.buildingId);
    return <details className="production-step" key={group.id} open>
      <summary><span className="step-title"><span className="step-number">{index}</span><ItemIcon item={flowItem ?? machineForIcon(catalog, group.buildingId)} size={32} /><span><strong>{groupName}</strong><small>{machine ? gameName(group.kind === 'extraction' ? 'miner' : 'building', machine.id, machine.name) : undefined}</small></span></span><span>{group.count}</span><span>{format(group.averagePower)}</span></summary>
      <div className="step-details">{group.generatedPower !== undefined && <p>{t.construction.generatedPower(format(group.generatedPower))}</p>}
        <div className="full-width"><p>{t.construction.machinesAndClock(<CopyNumber value={group.count} label={t.construction.machineCountLabel(groupName)} />, <CopyNumber value={group.clock} label={t.construction.clockLabel(groupName)} suffix="%" clockLimit={clockLimit} />)}</p>
          <p>{t.construction.existingLine(group.existing ?? 0, group.count - (group.existing ?? 0), group.somersloops ?? 0)}</p><p>{t.construction.dutyLine(<CopyNumber value={group.activeDuty * 100} label={t.construction.dutyLabel(groupName)} suffix="%" />)}</p>
          {group.kind === 'sink' && <p className="hint">{t.construction.sinkHint}</p>}
          <label><input type="checkbox" aria-label={t.construction.builtLabel(groupName)} aria-describedby={progressId} checked={done === group.count} ref={el => { if (el) el.indeterminate = done > 0 && done < group.count; }} onChange={e => markKeepingFocus(e.currentTarget, parts, e.target.checked ? group.count : 0)} /> {t.construction.builtLabel(groupName)} · <span id={progressId}>{t.construction.builtProgress(done, group.count)}</span></label>
        </div>
        {([['inputs', group.activeInputs, group.averageInputs], ['outputs', group.activeOutputs, group.averageOutputs]] as const).map(([direction, active, average]) => { const title = direction === 'inputs' ? t.construction.input : t.construction.output; return <div key={direction}><h4>{title}</h4>{!active.length && <p className="hint">{group.kind === 'sink' && direction === 'outputs' ? t.construction.sinkNoOutputs : t.construction.noFlows}</p>}{active.map((flow, index) => <div key={flow.itemId}><strong><ItemLink catalog={catalog} itemId={flow.itemId} /></strong>{direction === 'outputs' && <AlternatesLink catalog={catalog} itemId={flow.itemId} />}<p>{t.construction.oneMachine(<CopyNumber value={flow.rate} label={t.construction.oneMachineLabel(groupName, title, name(flow.itemId))} suffix={unit(item(flow.itemId))} />)}</p><p>{t.construction.groupAverage(<CopyNumber value={average[index].rate} label={t.construction.groupAverageLabel(groupName, title, name(flow.itemId))} suffix={unit(item(flow.itemId))} />)}</p></div>)}</div>; })}
        {edit && <MachineMultiple edit={edit} group={group} built={saved.ranges} />}
        {!model.beltRouting && <BeltGroups catalog={catalog} group={group} transport={model.transport} />}
        <div className="full-width"><p>{t.construction.activePower(<CopyNumber value={group.activePower} label={t.construction.activePowerLabel(groupName)} suffix={t.construction.megawatt} />)}</p><p>{t.construction.averageAndPeak(<CopyNumber value={group.averagePower} label={t.construction.averagePowerLabel(groupName)} suffix={t.construction.megawatt} />, <CopyNumber value={group.peakPower} label={t.construction.peakPowerLabel(groupName)} suffix={t.construction.megawatt} />)}</p>{group.powerEstimated && <p className="hint">{t.construction.powerEstimated}</p>}</div>
      </div>
    </details>;
  };
  return <div className="construction-panel" ref={panel}>
    <BuildFilterSwitch filter={filter} onFilter={setFilter} />
    <div className="construction-views segmented" role="tablist" aria-label={t.construction.viewLabel} onKeyDown={moveTab}>{views.map(([value, label]) => <button type="button" role="tab" key={value} id={tabId(value)} ref={el => { tabs.current[value] = el; }} aria-selected={view === value} aria-controls={panelId} tabIndex={view === value ? 0 : -1} onClick={() => onView(value)}>{label}</button>)}</div>
    <div role="tabpanel" id={panelId} aria-labelledby={tabId(view)}>
    {view !== 'instruction' && saved.error && <p role="alert">{saved.error}</p>}
    {view !== 'instruction' ? <Schematic key={view} catalog={catalog} model={model} destinations={destinations} mode={view} scope={scope} built={saved.ranges} mark={mark} filter={filter} onFilter={setFilter} residueItemIds={residueItemIds} nextId={nextId} focus={focus} onFocused={onFocused} clockLimit={clockLimit} /> : <>
    <section className="panel"><h3>{t.construction.instructionTitle}</h3><p>{t.construction.instructionIntro}</p><FieldHelp label={t.construction.instructionTitle}><p>{t.construction.activeRatesHint}</p><p>{t.construction.marksHint}</p></FieldHelp>{saved.error && <p role="alert">{saved.error}</p>}</section>
    {filter !== 'all' && !shownCount && <section className="panel"><BuildFilterEmpty filter={filter} onFilter={setFilter} allBuilt={allBuilt} unavailable={!progress} /></section>}
    <section className="panel production-panel"><div className="section-heading"><h3>{t.construction.stagesTitle}</h3><span className="count-badge">{model.production.length}</span></div>
      <FieldHelp label={t.construction.stagesTitle}><p>{t.construction.suppliersHint}</p></FieldHelp>
      <div className="production-table"><div className="production-header"><span>{t.construction.recipeBuilding}</span><span>{t.construction.machines}</span><span>{t.construction.averageMegawatts}</span></div>{groups.map((group, index) => !group.recipeIds.some(id => shows(model.production.find(g => g.id === id)!)) ? null : <div key={group.recipeIds.join('|')}>
        {group.cyclic && <div className="alert warning"><div><h4>{t.construction.cycleTitle(index + 1)}</h4><p>{t.construction.cycleBody}</p>{group.internalFlows.map(flow => <p key={flow.itemId}>{t.construction.internalFlow(name(flow.itemId), displayNumber(flow.produced), displayNumber(flow.consumed), unit(item(flow.itemId)))}</p>)}<p>{t.construction.cycleNote}</p></div></div>}
        {group.recipeIds.map((id, member) => renderGroup(model.production.find(g => g.id === id)!, group.cyclic ? `${index + 1}.${member + 1}` : String(index + 1)))}
      </div>)}</div>{!groups.length && <p className="hint">{t.construction.noBuildings}</p>}
    </section>
    {model.extraction.some(shows) && <section className="panel production-panel"><h3>{t.construction.extractorsTitle}</h3><div className="production-table"><div className="production-header"><span>{t.construction.extractorHeader}</span><span>{t.construction.machines}</span><span>{t.construction.averageMegawatts}</span></div>{model.extraction.map((g, i) => renderGroup(g, String(i + 1)))}</div></section>}
    {model.sinks.some(shows) && <section className="panel production-panel"><h3>{t.construction.sinksTitle}</h3><div className="production-table"><div className="production-header"><span>{t.construction.sinkHeader}</span><span>{t.construction.machines}</span><span>{t.construction.averageMegawatts}</span></div>{model.sinks.map((g, i) => renderGroup(g, String(i + 1)))}</div><FieldHelp label={t.construction.sinksTitle}><p>{t.construction.sinksHint}</p></FieldHelp></section>}
    <section className="panel"><h3>{t.construction.materialsTitle}</h3><p>{t.construction.materialsSummary(model.addedMaterials.totalMachines, model.materials.totalMachines, model.materials.knownMachines)}</p>
      <div className="table-scroll"><table><caption className="sr-only">{t.construction.materialsTitle}</caption><thead><tr><th scope="col">{t.construction.colMaterial}</th><th scope="col">{t.construction.colNew}</th><th scope="col">{t.construction.colTotal}</th></tr></thead><tbody>{model.materials.items.map(i => {
        const itemName = name(i.itemId), suffix = item(i.itemId)?.fluid ? t.construction.fluidUnit : t.construction.solidUnit;
        const added = model.addedMaterials.items.find(a => a.itemId === i.itemId)?.amount ?? 0;
        return <tr key={i.itemId}><th scope="row">{itemName}</th><td><CopyNumber value={added} label={t.construction.newMaterialLabel(itemName)} suffix={suffix} /></td><td><CopyNumber value={i.amount} label={t.construction.materialLabel(itemName)} suffix={suffix} /></td></tr>;
      })}</tbody></table></div>
      {model.materials.complete ? <p className="hint">{t.construction.allCounted}</p> : <p className="hint">{t.construction.incompleteList}</p>}{model.materials.unknown.map(b => <p key={b.buildingId}>{t.construction.unknownCost(renderMessage(b.name, t), b.count)}</p>)}<p className="hint">{t.construction.notIncluded}</p></section>
    </>}
    </div>
  </div>;
});

export function CatalogStatus({ catalog }: { catalog: Catalog }) {
  const t = useT();
  const sections = [
    { name: t.construction.sectionRecipes, pattern: /количеств|длительност|рецепт/i },
    { name: t.construction.sectionPower, pattern: /мощност|средн|крив|энерги/i },
    { name: t.construction.sectionLocalization, pattern: /названи|локализ|ru\.json|RU\/EN/i },
    { name: t.construction.sectionGrouping, pattern: /групп|категор|mCategory|MenuPriority/i },
  ];
  const locale = useLocale();
  return <details className="panel"><summary>{t.construction.statusTitle}</summary>{locale.id !== NOTES_LANGUAGE && <p>{t.app.russianOnlyNotes}</p>}<p>{t.construction.statusSource(catalog.provenance.source)}</p><p>{t.construction.statusCatalog(catalog.version, catalog.provenance.commit, catalog.provenance.importedAt)}</p><p>{t.construction.statusFlag(catalog.provenance.verified)}</p>{sections.map(section => {
    const notes = catalog.provenance.notes.filter(note => section.pattern.test(note));
    return <section key={section.name}><h3>{section.name}</h3>{notes.length ? notes.map(note => <p key={note} lang={NOTES_LANGUAGE}>{note}</p>) : <p>{t.construction.noSectionNotes}</p>}</section>;
  })}<p>{t.construction.statusCosts(catalog.buildings.filter(b => 'buildCost' in b && Array.isArray(b.buildCost)).length, catalog.buildings.length, catalog.miners.filter(b => 'buildCost' in b && Array.isArray(b.buildCost)).length, catalog.miners.length)}</p>{catalog.version === mechanics.provenance.catalogVersion && <p>{t.construction.statusCompensator}</p>}</details>;
}
