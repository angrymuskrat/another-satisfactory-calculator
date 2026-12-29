import { useEffect, useRef, useState } from 'react';
import { randomId } from './randomId';
import type { Catalog, SharedResourceNode, Unlock } from '../../../packages/domain/types';
import { grantWorldUnlocks, previewWorldUpdate, snapshotWorld, type World, type Workspace } from '../../../packages/domain/worlds';
import { sameSnapshotContent } from '../../../packages/domain/factoryWorld';
import { DomainError, type Message } from '../../../packages/domain/messages';
import { ResearchGuide, ResearchChainView } from './Research';
import { researchDescription } from '../../../packages/domain/research';
import { normalize } from './controls';
import { useT } from './i18n';
import { errorText } from './i18n/errorText';
import { lazyText, type LazyText } from './i18n/localized';
import { gameName, searchNames, type GameKind } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

export type WorldPreview = ReturnType<typeof previewWorldUpdate>;
const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];
const gameNameOf = (kind: GameKind, entry: { id: string; name: string } | undefined, id: string) => entry ? gameName(kind, entry.id, entry.name) : id;
const outdated = (error: unknown) => error instanceof DomainError && (error.code === 'worlds.previewStale' || error.code === 'worlds.worldChanged');

/** Черновик живёт здесь, а не в хранилище: сбой записи или чужая правка мира его не стирают. */
export function WorldEditor({ catalog, workspace, world, busy, onSave, onClose }: {
  catalog: Catalog; workspace: Workspace; world: World; busy: boolean; onSave: (preview: WorldPreview) => Promise<void>; onClose: () => void;
}) {
  const t = useT();
  const hubPhaseLine = (lines: Message[]) => {
    const line = lines.find(entry => entry.code === 'research.hubPhase');
    return line && renderMessage(line, t);
  };
  const [draft, setDraft] = useState<World>(() => structuredClone(world));
  const [preview, setPreview] = useState<WorldPreview | null>(null);
  const [search, setSearch] = useState('');
  const [tier, setTier] = useState(0);
  const [presetIds, setPresetIds] = useState<string[] | null>(null);
  const [error, setError] = useState<LazyText | null>(null);
  const [saving, setSaving] = useState(false);
  const editor = useRef<HTMLElement>(null);
  const previewRegion = useRef<HTMLElement>(null);
  useEffect(() => { editor.current?.focus(); }, []);
  useEffect(() => { if (preview) previewRegion.current?.focus(); }, [preview]);
  // Мир изменили в другом месте: отметки остаются черновиком и ждут нового просмотра. Слить их молча нельзя — вернулось бы закрытое там.
  const stored = workspace.worlds.find(w => w.id === draft.id)?.revision;
  useEffect(() => {
    if (stored === undefined || stored === draft.revision) return;
    setDraft(current => ({ ...current, revision: stored })); setPreview(null);
    setError(lazyText(m => m.worlds.worldChangedElsewhere));
  }, [stored]);
  const edit = (next: World) => { setDraft(next); setPreview(null); };
  const grant = (unlock: Unlock) => {
    try { edit(grantWorldUnlocks(catalog, draft, [unlock.id])); }
    catch (e) { setError(lazyText(m => errorText(e, m, m.worlds.unlockFailed))); }
  };
  const matches = (value: string) => normalize(value).includes(normalize(search));
  const transportName = (kind: 'belts' | 'pipes', id: string) => { const found = catalog[kind].find(transport => transport.id === id); return found ? gameName(kind === 'belts' ? 'belt' : 'pipe', found.id, found.name) : id; };
  const unlockName = (id: string) => gameNameOf('schematic', catalog.unlocks?.find(u => u.id === id), id);
  const updateNode = (id: string, patch: Partial<SharedResourceNode>) => {
    edit({ ...draft, resourceNodes: (draft.resourceNodes ?? []).map(node => node.id === id ? { ...node, ...patch } : node) });
  };
  const behindWorld = (factory: Workspace['factories'][number], after: World) => !!factory.plan.world && !sameSnapshotContent(factory.plan.world, snapshotWorld(after));
  const save = async () => {
    if (!preview) return;
    setSaving(true); setError(null);
    try { await onSave(preview); }
    catch (e) { if (!outdated(e)) setError(lazyText(m => errorText(e, m, m.worlds.saveFailed))); }
    finally { setSaving(false); }
  };
  return <section className="panel world-editor" ref={editor} tabIndex={-1} aria-label={t.worlds.draftRegion}><h2>{t.worlds.draftTitle(draft.name)}</h2>
    <p className="hint">{t.worlds.draftHint}</p>
    <fieldset disabled={busy || saving}><legend><h3>{t.worlds.discoveriesLegend}</h3></legend>
      <label>{t.worlds.runNameLabel}<input aria-label={t.worlds.runNameLabel} value={draft.name} maxLength={120} onChange={e => edit({ ...draft, name: e.target.value })} /></label>
      <label>{t.worlds.searchDiscoveries}<input type="search" aria-label={t.worlds.searchDiscoveriesLabel} value={search} onChange={e => setSearch(e.target.value)} /></label>
      <ResearchGuide catalog={catalog} completed={draft.unlockedMilestoneIds} mark={grant} />
      <details><summary>{t.worlds.schemesSummary}</summary>
        <p className="hint">{t.worlds.schemesHint}</p>
        {!catalog.unlocks?.length && <p>{t.worlds.noSchemes}</p>}
        {!!catalog.unlocks?.length && <details><summary>{t.worlds.hubPresetSummary}</summary>
          <p>{t.worlds.hubPresetHint}</p>
          <label>{t.worlds.hubTier}<select aria-label={t.worlds.hubTier} value={tier} onChange={e => { setTier(Number(e.target.value)); setPresetIds(null); }}>{[...new Set(catalog.unlocks.filter(u => u.kind === 'hub' && u.tier !== undefined).map(u => u.tier!))].sort((a, b) => a - b).map(t => <option key={t} value={t}>{t}</option>)}</select></label>
          <button className="secondary-button" onClick={() => setPresetIds(catalog.unlocks!.filter(u => u.kind === 'hub' && u.tier !== undefined && u.tier <= tier).map(u => u.id))}>{t.worlds.prepareUpToTier(tier)}</button>
          {presetIds && <><p>{t.worlds.refineStages}</p>{catalog.unlocks.filter(u => u.kind === 'hub' && u.tier !== undefined && u.tier <= tier).map(u => <div key={u.id}><label><input type="checkbox" checked={presetIds.includes(u.id)} onChange={() => setPresetIds(toggle(presetIds, u.id))} />{t.worlds.hubStageLabel(gameName('schematic', u.id, u.name || u.id), u.tier!)}</label></div>)}
            <button className="secondary-button" onClick={() => { try { edit(grantWorldUnlocks(catalog, draft, presetIds)); setPresetIds(null); } catch (e) { setError(lazyText(m => errorText(e, m, m.worlds.unlockSchemesFailed))); } }}>{t.worlds.addSelectedStages}</button></>}
        </details>}
        {(['hub', 'mam', 'other'] as const).map(kind => <details key={kind}><summary>{t.worlds.kindSummary[kind]}</summary>{catalog.unlocks?.filter(u => u.kind === kind && matches(`${u.name} ${u.id} ${searchNames('schematic', u.id, u.name)}`)).map(u => <article key={u.id} className="saved-profile"><div><h4>{gameName('schematic', u.id, u.name || u.id)}</h4><p>{t.worlds.kindLabel[kind]}{u.tier !== undefined && u.kind === 'hub' ? t.worlds.tierSuffix(u.tier) : ''}</p>
          {(u.prerequisiteGroups?.length ?? 0) > 0 ? <p>{t.worlds.knownConditions(u.prerequisiteGroups!.map(group => `(${group.map(unlockName).join(` ${t.worlds.or} `)})`).join(` ${t.worlds.and} `))}</p> : u.prerequisiteIds.length > 0 && <p>{t.worlds.knownPrerequisites(u.prerequisiteIds.map(unlockName).join(` ${t.worlds.and} `))}</p>}
          {!!u.schematicIds?.length && <p>{t.worlds.childSchematics(u.schematicIds.map(unlockName).join(', '))}</p>}</div>
          {u.kind === 'hub' && catalog.gamePhases?.length && <p className="hint">{hubPhaseLine(researchDescription(catalog, u.id, draft.unlockedMilestoneIds))}</p>}
          {catalog.researchTrees?.length && <ResearchChainView catalog={catalog} roots={[u.id]} completed={draft.unlockedMilestoneIds} />}
          <button className="secondary-button" disabled={draft.unlockedMilestoneIds.includes(u.id)} onClick={() => grant(u)}>{draft.unlockedMilestoneIds.includes(u.id) ? t.worlds.markedOpen : t.worlds.addDiscoveries}</button>
          {draft.unlockedMilestoneIds.includes(u.id) && <button className="text-button" onClick={() => edit({ ...draft, unlockedMilestoneIds: draft.unlockedMilestoneIds.filter(id => id !== u.id) })}>{t.worlds.removeMark}</button>}
        </article>)}</details>)}
      </details>
      <details><summary>{t.worlds.sharedNodesSummary(draft.resourceNodes?.length ?? 0)}</summary>
        <p className="hint">{t.worlds.sharedNodesHint}</p>
        {(draft.resourceNodes ?? []).map((node, index) => <article className="source-card" key={node.id}>
          <label><span className="field-label">{t.worlds.nodeNameLabel}</span><input aria-label={t.worlds.nodeNameOf(index + 1)} maxLength={120} value={node.name} onChange={event => updateNode(node.id, { name: event.target.value })} /></label>
          <div className="source-fields"><label><span className="field-label">{t.worlds.resourceLabel}</span><select aria-label={t.worlds.nodeResourceOf(index + 1)} value={node.itemId} onChange={event => updateNode(node.id, { itemId: event.target.value })}>{catalog.items.filter(item => item.raw).map(item => <option key={item.id} value={item.id}>{gameName('item', item.id, item.name)}</option>)}</select></label>
            <label><span className="field-label">{t.worlds.nodeLimitLabel}</span><input type="number" min={0} max={1e9} step="any" aria-label={t.worlds.nodeLimitOf(index + 1)} value={node.limit} onChange={event => updateNode(node.id, { limit: Number(event.target.value) })} /></label></div>
          <button className="text-button danger" onClick={() => edit({ ...draft, resourceNodes: draft.resourceNodes?.filter(candidate => candidate.id !== node.id) })}>{t.worlds.removeNode}</button>
        </article>)}
        <button className="secondary-button" disabled={!catalog.items.some(item => item.raw)} onClick={() => {
          const item = catalog.items.find(candidate => candidate.raw);
          if (item) edit({ ...draft, resourceNodes: [...(draft.resourceNodes ?? []), { id: randomId(), name: t.worlds.defaultNodeName(gameName('item', item.id, item.name)), itemId: item.id, limit: 120 }] });
        }}>{t.worlds.addSharedNode}</button>
      </details>
      <fieldset><legend>{t.worlds.manualP2Legend}</legend>
        <p className="hint">{t.worlds.manualP2Hint}</p>
        <label><input type="checkbox" checked={draft.unlockedMilestoneIds.includes('p2:resource-wells')} onChange={() => edit({ ...draft, unlockedMilestoneIds: toggle(draft.unlockedMilestoneIds, 'p2:resource-wells') })} />{t.worlds.wellsOpen}</label>
        <label><input type="checkbox" checked={draft.unlockedMilestoneIds.includes('p2:production-amplifier')} onChange={() => edit({ ...draft, unlockedMilestoneIds: toggle(draft.unlockedMilestoneIds, 'p2:production-amplifier') })} />{t.worlds.amplifiersOpen}</label>
      </fieldset>
      <p className="hint">{t.worlds.finalDiscoveriesHint}</p>
      <details><summary>{t.worlds.recipesSummary(draft.unlockedRecipeIds.length, catalog.recipes.length)}</summary>
        {catalog.recipes.filter(r => matches(`${r.name} ${r.nameEn} ${searchNames('recipe', r.id, r.name)}`)).map(r => {
          const opened = draft.unlockedRecipeIds.includes(r.id);
          const prerequisites = catalog.unlocks?.filter(u => u.recipeIds.includes(r.id));
          return <div key={r.id}><label><input type="checkbox" checked={opened} onChange={() => edit({ ...draft, unlockedRecipeIds: toggle(draft.unlockedRecipeIds, r.id) })} />{gameName('recipe', r.id, r.name)}{r.alternate ? t.worlds.alternateSuffix : ''}</label>
            {!opened && <p className="hint">{t.worlds.closedInWorld} {prerequisites?.length ? t.worlds.unlockingSchematics(prerequisites.map(u => gameName('schematic', u.id, u.name)).join(', ')) : t.worlds.recipeSourceUnmatched}</p>}</div>;
        })}
      </details>
      <details><summary>{t.worlds.buildingsSummary(draft.unlockedBuildingIds.length, catalog.buildings.length + catalog.miners.length)}</summary>
        {catalog.buildings.filter(b => matches(`${b.name} ${b.nameEn} ${searchNames('building', b.id, b.name)}`)).map(b => <div key={b.id}><label><input type="checkbox" checked={draft.unlockedBuildingIds.includes(b.id)} onChange={() => edit({ ...draft, unlockedBuildingIds: toggle(draft.unlockedBuildingIds, b.id) })} />{gameName('building', b.id, b.name)}</label><p className="hint">{catalog.unlocks?.filter(u => u.buildingIds.includes(b.id)).map(u => gameName('schematic', u.id, u.name)).join(', ') || t.worlds.buildingSourceUnmatched}</p></div>)}
        <h4>{t.worlds.minersHeading}</h4><p className="hint">{t.worlds.minersHint}</p>
        {catalog.miners.filter(m => matches(`${m.name} ${searchNames('miner', m.id, m.name)}`)).map(m => <div key={m.id}><label><input type="checkbox" checked={draft.unlockedBuildingIds.includes(m.id)} onChange={() => edit({ ...draft, unlockedBuildingIds: toggle(draft.unlockedBuildingIds, m.id) })} />{gameName('miner', m.id, m.name)}</label><p className="hint">{catalog.unlocks?.filter(u => u.minerIds?.includes(m.id)).map(u => gameName('schematic', u.id, u.name)).join(', ') || t.worlds.buildingSourceUnmatched}</p></div>)}
      </details>
      <label>{t.worlds.maxBelt}<select aria-label={t.worlds.maxBelt} value={draft.beltId} onChange={e => edit({ ...draft, beltId: e.target.value })}>{catalog.belts.map(belt => <option key={belt.id} value={belt.id}>{gameName('belt', belt.id, belt.name)}</option>)}</select></label>
      <label>{t.worlds.maxPipe}<select aria-label={t.worlds.maxPipe} value={draft.pipeId} onChange={e => edit({ ...draft, pipeId: e.target.value })}>{catalog.pipes.map(pipe => <option key={pipe.id} value={pipe.id}>{gameName('pipe', pipe.id, pipe.name)}</option>)}</select></label>
      <label><input type="checkbox" checked={draft.overclockUnlocked} onChange={e => edit({ ...draft, overclockUnlocked: e.target.checked })} />{t.worlds.overclockOpen}</label>
      <div className="toolbar-actions" style={{ flexWrap: 'wrap' }}><button className={preview ? 'secondary-button' : 'primary-button'} disabled={!draft.name.trim()} onClick={() => { try { setPreview(previewWorldUpdate(workspace, draft)); setError(null); } catch (e) { setError(lazyText(m => errorText(e, m, m.worlds.previewFailed))); } }}>{t.worlds.previewChanges}</button><button className="secondary-button" onClick={onClose}>{t.worlds.cancelDraft}</button></div>
    </fieldset>
    {error && <p role="alert" className="form-error">{error.render(t)}</p>}
    {preview && <section ref={previewRegion} tabIndex={-1} aria-label={t.worlds.previewRegion}><h3>{t.worlds.previewTitle}</h3>
      <p>{preview.before.name} → {preview.after.name}. {t.worlds.revisionChange(preview.before.revision, preview.after.revision)}</p>
      <p>{t.worlds.behindAfter(workspace.factories.filter(f => f.worldId === preview.after.id && behindWorld(f, preview.after)).length, preview.factories.length)}</p>
      <ul>{(['recipes', 'buildings', 'milestones'] as const).map(kind => {
        const label = t.worlds.kindName[kind];
        const nameOf = (id: string) => kind === 'recipes' ? gameNameOf('recipe', catalog.recipes.find(r => r.id === id), id) : kind === 'buildings' ? catalog.buildings.some(b => b.id === id) ? gameNameOf('building', catalog.buildings.find(b => b.id === id), id) : gameNameOf('miner', catalog.miners.find(m => m.id === id), id) : unlockName(id);
        return <li key={kind}>{t.worlds.kindChange(label, preview[kind].added.map(nameOf).join(', ') || '—', preview[kind].removed.map(nameOf).join(', ') || '—')}</li>;
      })}</ul>
      <p>{t.worlds.nodesChange(preview.resources.added.map(node => node.name).join(', ') || '—', preview.resources.removed.map(node => node.name).join(', ') || '—', preview.resources.changed.map(change => t.worlds.nodeLimitChange(change.before.name, change.before.limit, change.after.limit)).join(', ') || '—')}</p>
      <p>{t.worlds.beltChange(transportName('belts', preview.before.beltId), transportName('belts', preview.after.beltId))}<br />{t.worlds.pipeChange(transportName('pipes', preview.before.pipeId), transportName('pipes', preview.after.pipeId))}<br />{t.worlds.overclockChange(preview.before.overclockUnlocked, preview.after.overclockUnlocked)}</p>
      <p className="hint">{t.worlds.previewKeepsHint}</p>
      {!preview.after.overclockUnlocked && <p>{t.worlds.overclockClosedWarning}</p>}
      <button className="primary-button" disabled={busy || saving} onClick={() => void save()}>{t.worlds.saveProgress}</button>
    </section>}
  </section>;
}
