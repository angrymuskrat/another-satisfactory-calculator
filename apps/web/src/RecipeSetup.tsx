import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { applyRecipeSetup, prepareRecipeSetup, prepareDiskSetup, prepareWorkspaceRecipeSetup, unlockOrigin, type AlternativeMode, type RecipeSetup as Setup, type SetupOperation } from '../../../packages/domain/recipeProgress';
import { phaseForTier } from '../../../packages/domain/research';
import { exportRecipeSettings, parseRecipeSettings, prepareRecipeSettingsImport } from '../../../packages/domain/recipeSettingsFile';
import { extractors } from '../../../packages/domain/extractors';
import { extractorName } from './extractorName';
import { downloadJson } from './controls';
import type { useWorldWorkspace } from './useWorldWorkspace';
import type { FactoryAutosave } from './useFactoryAutosave';
import { HubBoard, MamBoard, type HubPhase } from './ProgressBoard';
import { useT } from './i18n';
import { errorText } from './i18n/errorText';
import { lazyText, LocalizedError, type LazyText } from './i18n/localized';
import { gameName, nameCollator } from './i18n/gameNames';
import { samePlan } from './workspaceSave';
import { prepareFactoryUpdate, sameSnapshotContent, type SnapshotDiff } from '../../../packages/domain/factoryWorld';
import { sameRecord } from '../../../packages/domain/workspaceChanges';
import { snapshotWorld, type Factory, type World } from '../../../packages/domain/worlds';
import { DomainError } from '../../../packages/domain/messages';
import { FactoryUpdatePreview } from './FactoryUpdate';

export interface RecipeSetupProps {
  catalog: Catalog; plan: Plan; setPlan: Dispatch<SetStateAction<Plan>>;
  store: ReturnType<typeof useWorldWorkspace>; transact: FactoryAutosave['transact']; activeFactoryId: string | null;
}
export function RecipeSetup({ catalog, plan, setPlan, store, transact, activeFactoryId }: RecipeSetupProps) {
  const t = useT();
  const selectable = useMemo(() => catalog.unlocks?.filter(u => ['hub', 'mam'].includes(unlockOrigin(u))) ?? [], [catalog]);
  const signature = JSON.stringify(plan.world?.unlockedMilestoneIds ?? plan.recipeProgress?.unlockIds ?? []);
  const [ids, setIds] = useState<string[]>([]);
  const [section, setSection] = useState<'hub' | 'mam'>('hub');
  const [alternatives, setAlternatives] = useState<AlternativeMode>('keep');
  const [preview, setPreview] = useState<Setup | null>(null);
  const [error, setError] = useState<LazyText | null>(null);
  const [message, setMessage] = useState<LazyText | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRegion = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const inFlight = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const world = store.workspace.worlds.find(w => w.id === plan.world?.id);
  // Только мир: автосохранение меняет фабрики, и просмотр от этого не устаревает.
  const worldSignature = JSON.stringify(world);
  const previewWorld = useRef<string | undefined>('');
  const behind = !!world && !!plan.world && !sameSnapshotContent(plan.world, snapshotWorld(world));
  // Список показан для плана и мира на момент просмотра: после их изменения он недействителен и убирается.
  const reviewKey = JSON.stringify(plan) + worldSignature;
  const [reviewedUpdate, setUpdate] = useState<{ diff: SnapshotDiff; key: string } | null>(null);
  const update = reviewedUpdate?.key === reviewKey ? reviewedUpdate.diff : null;
  const updateTrigger = useRef<HTMLButtonElement | null>(null);
  // Полоса отставания исчезает вместе с кнопкой, поэтому итог остаётся на её месте и получает фокус.
  const [updateDone, setUpdateDone] = useState<LazyText | null>(null);
  const updateStatus = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (updateDone) updateStatus.current?.focus(); }, [updateDone]);
  const updated = (current: Plan, from: World) => prepareFactoryUpdate(catalog, { id: activeFactoryId ?? '', name: current.name, worldId: from.id, plan: current }, from);
  const reviewUpdate = (button: HTMLButtonElement) => {
    if (!world) return;
    setError(null); setMessage(null); setUpdateDone(null); updateTrigger.current = button;
    try { setUpdate({ diff: updated(plan, world).diff, key: reviewKey }); } catch (e) { setError(lazyText(m => errorText(e, m, m.factoryUpdate.failed))); }
  };
  const applyUpdate = async () => {
    if (!world || !update || inFlight.current) return;
    inFlight.current = true; setSaving(true); setError(null);
    try {
      let next: Factory = updated(plan, world).factory;
      // Показанный список должен совпасть с тем, что будет записано: мир мог измениться после просмотра.
      const reviewed = (diff: SnapshotDiff) => { if (!sameRecord(diff, update)) throw new LocalizedError(m => m.recipeSetup.stalePreviewError); };
      if (activeFactoryId) {
        await transact(current => {
          const fresh = current.worlds.find(w => w.id === world.id), stored = current.factories.find(f => f.id === activeFactoryId);
          if (!fresh || !stored) throw new DomainError('recipeProgress.worldStale');
          const result = prepareFactoryUpdate(catalog, stored, fresh);
          reviewed(result.diff);
          next = result.factory;
          return { ...current, factories: current.factories.map(f => f.id === activeFactoryId ? next : f) };
        });
      } else reviewed(updated(plan, world).diff);
      setPlan(current => samePlan(current, plan) ? next.plan : current);
      setUpdate(null); { const recalculate = !!next.recalculate; setUpdateDone(lazyText(m => m.factoryUpdate.applied(recalculate))); }
    } catch (e) { setError(lazyText(m => errorText(e, m, m.factoryUpdate.failed))); }
    finally { inFlight.current = false; setSaving(false); }
  };
  useEffect(() => { setIds((JSON.parse(signature) as string[]).filter(id => selectable.some(u => u.id === id))); setPreview(null); }, [signature, selectable, plan.world?.id]);
  useEffect(() => { if (preview) previewRegion.current?.focus(); }, [preview]);
  const change = (values: string[], on: boolean) => {
    setIds(current => on ? [...new Set([...current, ...values])] : current.filter(id => !values.includes(id)));
    setPreview(null); setMessage(null);
  };
  const collator = nameCollator();
  const hubs = selectable.filter(u => unlockOrigin(u) === 'hub').sort((a, b) => (a.tier ?? 0) - (b.tier ?? 0) || collator.compare(gameName('schematic', a.id, a.name), gameName('schematic', b.id, b.name)));
  const tiers = [...new Set(hubs.map(u => u.tier ?? 0))];
  const phases = [...tiers.reduce((map, tier) => {
    const phase = phaseForTier(catalog, tier), id = phase?.id ?? 'unknown';
    const entry = map.get(id) ?? { id, name: phase ? gameName('gamePhase', phase.id, phase.name) : t.recipeSetup.startOfGame, tiers: [] };
    entry.tiers.push(tier);
    return map.set(id, entry);
  }, new Map<string, HubPhase>()).values()];
  const preparePreview = (build: () => Setup, button: HTMLButtonElement | null) => {
    setError(null); setMessage(null); trigger.current = button;
    try {
      const next = build();
      if (world) prepareWorkspaceRecipeSetup(store.workspace, plan, next, activeFactoryId);
      previewWorld.current = worldSignature; setPreview(next);
    } catch (e) { setError(lazyText(m => errorText(e, m, m.recipeSetup.prepareFailed))); }
  };
  const prepare = (operation: SetupOperation, button: HTMLButtonElement, disksOnly = false) =>
    preparePreview(() => disksOnly ? prepareDiskSetup(catalog, plan, ids) : prepareRecipeSetup(catalog, plan, ids, operation, alternatives), button);
  const exportFile = () => {
    const name = plan.name.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 60) || 'factory';
    downloadJson(JSON.stringify(exportRecipeSettings(catalog, plan), null, 2), `${name}-recipes.json`);
    setError(null); setMessage(lazyText(m => m.recipeSetup.fileSaved));
  };
  const importFile = async (file?: File) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!file) return;
    let value: unknown;
    try {
      if (file.size > 2_000_000) throw new LocalizedError(m => m.app.importTooLarge);
      value = JSON.parse(await file.text());
    } catch (e) { setMessage(null); setError(lazyText(m => e instanceof SyntaxError ? m.recipeSetup.notJson : errorText(e, m, m.recipeSetup.readFailed))); return; }
    preparePreview(() => prepareRecipeSettingsImport(catalog, plan, parseRecipeSettings(value, catalog)), importButton.current);
  };
  const stale = !!preview && (JSON.stringify(plan) !== JSON.stringify(preview.before) || previewWorld.current !== worldSignature);
  const apply = async () => {
    if (!preview || inFlight.current) return;
    inFlight.current = true; setSaving(true); setError(null);
    try {
      if (stale) throw new LocalizedError(m => m.recipeSetup.stalePreviewError);
      let next = applyRecipeSetup(plan, preview);
      if (world) {
        await transact(current => {
          const update = prepareWorkspaceRecipeSetup(current, plan, preview, activeFactoryId);
          next = update.plan;
          return update.workspace;
        });
      }
      // Асинхронное сохранение мира не должно перезаписать новый план/заказ пользователя.
      setPlan(current => samePlan(current, preview.before) ? next : current);
      setPreview(null); { const imported = !!preview.importedFrom, inWorld = !!world; setMessage(lazyText(m => imported ? (inWorld ? m.recipeSetup.importedSavedInWorld : m.recipeSetup.importedApplied) : inWorld ? m.recipeSetup.savedInWorld : m.recipeSetup.applied)); };
      trigger.current?.focus();
    } catch (e) { setError(lazyText(m => errorText(e, m, m.recipeSetup.applyFailed))); }
    finally { inFlight.current = false; setSaving(false); }
  };
  const recipeName = (id: string) => { const found = catalog.recipes.find(r => r.id === id); return found ? gameName('recipe', found.id, found.name) : id; };
  const buildingName = (id: string) => {
    const building = catalog.buildings.find(b => b.id === id);
    return building ? gameName('building', building.id, building.name) : extractorName(catalog, id, t);
  };
  const diff = (before: string[], after: string[], name: (id: string) => string, title: string) => {
    const added = after.filter(id => !before.includes(id)), removed = before.filter(id => !after.includes(id));
    return <details><summary>{t.recipeSetup.diffSummary(title, added.length, removed.length)}</summary>
      <p>{t.recipeSetup.diffAdd(added.map(name).join(', ') || '—')}</p><p>{t.recipeSetup.diffRemove(removed.map(name).join(', ') || '—')}</p></details>;
  };
  const enabledExtractors = ({ settings }: Plan) => extractors(catalog).map(e => e.id).filter(id => !settings.disabledExtractorIds?.includes(id));
  const transportName = (kind: 'belt' | 'pipe', id: string) => {
    const found = (kind === 'belt' ? catalog.belts : catalog.pipes).find(entry => entry.id === id);
    return found ? gameName(kind, found.id, found.name) : '';
  };
  const others = world ? store.workspace.factories.filter(f => f.worldId === world.id && f.id !== activeFactoryId).length : 0;
  return <>{!behind && updateDone && <section className="panel recipe-setup-behind"><p role="status" tabIndex={-1} ref={updateStatus}>{updateDone.render(t)}</p></section>}
  {behind && world && <section className="panel recipe-setup-behind">
    <p>{t.recipeSetup.behindNotice(world.name)}</p>
    <div className="setup-actions"><button type="button" className="secondary-button" disabled={saving || store.busy || !store.ready} onClick={e => reviewUpdate(e.currentTarget)}>{t.recipeSetup.reviewUpdate}</button></div>
    {update && <FactoryUpdatePreview catalog={catalog} worldName={world.name} diff={update} busy={saving || store.busy} onApply={() => void applyUpdate()} onCancel={() => { setUpdate(null); updateTrigger.current?.focus(); }} />}
    {error && <p role="alert" className="form-error">{error.render(t)}</p>}
  </section>}<details className="panel recipe-setup"><summary>{t.recipeSetup.title}</summary>
    <p>{t.recipeSetup.intro}</p>
    <p className="hint">{world ? t.recipeSetup.scopeWorld(world.name) : plan.world ? t.recipeSetup.scopeSnapshot : t.recipeSetup.scopePlan}</p>
    <fieldset disabled={saving || store.busy || !store.ready || behind}>
      <legend>{t.recipeSetup.selectionLegend(ids.length)}</legend>
      <div className="setup-actions"><button type="button" className="secondary-button" onClick={exportFile}>{t.recipeSetup.exportFile}</button>
        <button type="button" className="secondary-button" ref={importButton} onClick={() => fileInput.current?.click()}>{t.recipeSetup.importFile}</button>
        <input hidden ref={fileInput} type="file" accept=".json,application/json" aria-label={t.recipeSetup.fileLabel} onChange={e => void importFile(e.target.files?.[0])} /></div>
      <p className="hint">{t.recipeSetup.fileHint}</p>
      <div className="setup-actions"><button type="button" className="secondary-button" aria-pressed={section === 'hub'} onClick={() => setSection('hub')}>{t.recipeSetup.sectionHub}</button>
        <button type="button" className="secondary-button" aria-pressed={section === 'mam'} onClick={() => setSection('mam')}>{t.recipeSetup.sectionMam}</button>
        <button type="button" className="text-button" onClick={() => { setIds([]); setPreview(null); }}>{t.recipeSetup.clearSelection}</button></div>
      {section === 'hub' ? <>
        <HubBoard hubs={hubs} phases={phases} selected={ids} change={change} />
      </> : <>
        <p className="hint">{t.recipeSetup.mamHint}</p>
        <MamBoard catalog={catalog} selectable={selectable} selected={ids} change={change} />
      </>}
      <label>{t.recipeSetup.alternativesLabel}<select value={alternatives} onChange={e => { setAlternatives(e.target.value as AlternativeMode); setPreview(null); }}>
        <option value="none">{t.recipeSetup.alternatives.none}</option><option value="keep">{t.recipeSetup.alternatives.keep}</option><option value="all">{t.recipeSetup.alternatives.all}</option>
      </select></label>
      <p className="hint">{t.recipeSetup.alternativesHint}</p>
      <div className="setup-actions"><button type="button" className="secondary-button" onClick={e => prepare('replace', e.currentTarget)}>{t.recipeSetup.replaceSet}</button>
        <button type="button" className="primary-button" onClick={e => prepare('add', e.currentTarget)}>{t.recipeSetup.addToCurrent}</button>
        <button type="button" className="text-button" onClick={e => prepare('add', e.currentTarget, true)}>{t.recipeSetup.addAllAlternatives}</button></div>
      <p className="hint">{t.recipeSetup.alternativesButtonHint}</p>
      <p className="hint">{t.recipeSetup.replaceHint}</p>
    </fieldset>
    {preview && !behind && <section className="setup-preview" tabIndex={-1} ref={previewRegion} aria-label={t.recipeSetup.previewLabel}>
      <h2>{preview.importedFrom ? t.recipeSetup.importTitle(preview.importedFrom.name) : preview.operation === 'replace' ? t.recipeSetup.replaceTitle : t.recipeSetup.addTitle}</h2>
      {preview.importedFrom && <p>{t.recipeSetup.importStats(preview.plan.recipeProgress?.unlockIds.length ?? 0, preview.plan.settings.clock, Object.keys(preview.plan.settings.buildingLimits ?? {}).length)}
        {preview.importedFrom.catalogVersion !== catalog.version && t.recipeSetup.importVersionNote(preview.importedFrom.catalogVersion, catalog.version)}</p>}
      {preview.importedFrom && plan.world && <p className="hint">{t.recipeSetup.importWorldHint}</p>}
      {diff(plan.settings.enabledRecipeIds, preview.plan.settings.enabledRecipeIds, recipeName, t.recipeSetup.diffRecipes)}
      {diff(plan.settings.enabledBuildingIds, preview.plan.settings.enabledBuildingIds, buildingName, t.recipeSetup.diffBuildings)}
      {preview.importedFrom && diff(enabledExtractors(plan), enabledExtractors(preview.plan), buildingName, t.recipeSetup.diffExtractors)}
      <p>{t.recipeSetup.transport(transportName('belt', preview.plan.settings.beltId), transportName('pipe', preview.plan.settings.pipeId))}</p>
      {preview.plan.world && plan.world && <>
        {diff(plan.world.unlockedRecipeIds, preview.plan.world.unlockedRecipeIds, recipeName, t.recipeSetup.diffWorldRecipes)}
        {diff(plan.world.unlockedBuildingIds, preview.plan.world.unlockedBuildingIds, buildingName, t.recipeSetup.diffWorldBuildings)}
        <p>{t.recipeSetup.worldOverclock(preview.plan.world.overclockUnlocked)}</p>
        {world && <p>{t.recipeSetup.worldScope(world.name, !!activeFactoryId, others)}</p>}
      </>}
      {preview.alternatives === 'all' && <p>{t.recipeSetup.eligibleAlternatives(preview.eligibleAlternatives.length)}</p>}
      {!!preview.unknownAlternatives.length && <details><summary>{t.recipeSetup.unknownAlternatives(preview.unknownAlternatives.length)}</summary><p>{preview.unknownAlternatives.map(recipeName).join(', ')}</p></details>}
      {!!plan.lines?.length && <p className="hint">{t.recipeSetup.existingLinesHint}</p>}
      {stale && <p role="status">{t.recipeSetup.stalePreview}</p>}
      <div className="setup-actions"><button type="button" className="primary-button" disabled={stale || saving || store.busy} onClick={() => void apply()}>{t.recipeSetup.apply}</button>
        <button type="button" className="secondary-button" disabled={saving} onClick={() => { setPreview(null); trigger.current?.focus(); }}>{t.recipeSetup.cancelPreview}</button></div>
    </section>}
    {error && !behind && <p role="alert" className="form-error">{error.render(t)}</p>}{message && <p role="status">{message.render(t)}</p>}
  </details></>;
}
