import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { randomId } from './randomId';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { applyWorldUpdate, createWorld, mergeWorkspace, snapshotWorld, type Factory, type World, type Workspace } from '../../../packages/domain/worlds';
import { factoryLag, newFactoryPlan, prepareDefaultWorld, prepareFactoryMove, prepareFactoryUpdate, sameSnapshotContent, sharedQuotaExcess, type SnapshotDiff } from '../../../packages/domain/factoryWorld';
import { sameRecord } from '../../../packages/domain/workspaceChanges';
import { msg } from '../../../packages/domain/messages';
import { parseCatalogWorkspace, WORKSPACE_KEY } from './planStorage';
import { samePlan } from './workspaceSave';
import type { useWorldWorkspace } from './useWorldWorkspace';
import type { FactoryAutosave } from './useFactoryAutosave';
import { downloadJson as download } from './controls';
import { useLocale, useT } from './i18n';
import { errorText } from './i18n/errorText';
import { lazyText, LocalizedError, type LazyText } from './i18n/localized';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';
import { SnapshotDiffLines } from './FactoryUpdate';
import { FactoryRow } from './FactoryRow';
import { WorldCard } from './WorldCard';
import { WorldEditor, type WorldPreview } from './WorldEditor';
import { factorySaved, goalSummary, lagText, savedWhen, worldFacts } from './worldsPage';

type Store = ReturnType<typeof useWorldWorkspace>;
interface Props {
  catalog: Catalog; plan: Plan; store: Store;
  activeFactoryId: string | null; autosave: FactoryAutosave; exclusive: <T>(action: () => Promise<T>) => Promise<T>; draftUnsaved: boolean;
  onSaveDraft: () => void; onGoToPlan: () => void; onSignIn: () => void;
}
type Next = { kind: 'open'; id: string } | { kind: 'new'; worldId: string; name: string };
type Ask = { kind: 'world' } | { kind: 'adopt' } | { kind: 'new' | 'delete-world'; worldId: string }
  | { kind: 'delete' | 'move' | 'update'; factoryId: string };
const LOOSE = 'loose';

function RowAsk({ label, onCancel, children }: { label: string; onCancel: () => void; children: ReactNode }) {
  const region = useRef<HTMLElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    (region.current?.querySelector<HTMLElement>('input:not(:disabled), select') ?? region.current)?.focus();
    // Страница остаётся в документе под другим экраном и под диалогом: их Escape этот вопрос не закрывает.
    // Диалог к этому моменту уже закрыт своим обработчиком, поэтому он узнаётся по цели события.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || region.current?.closest('[hidden], [inert]')) return;
      if (!(event.target instanceof Element && event.target.closest('dialog, [role="dialog"]'))) cancel.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return <section className="row-ask" ref={region} tabIndex={-1} aria-label={label}>{children}</section>;
}

export function Worlds({ catalog, plan, store, activeFactoryId, autosave, exclusive, draftUnsaved, onSaveDraft, onGoToPlan, onSignIn }: Props) {
  const t = useT(), { tag } = useLocale();
  const { workspace, ready, busy } = store;
  const account = !!store.ownerId, place = account ? t.saveStatus.inAccount : t.saveStatus.inBrowser;
  const [editing, setEditing] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [leave, setLeave] = useState<Next | null>(null);
  const [worldName, setWorldName] = useState<string | null>(null);
  const [factoryName, setFactoryName] = useState<string | null>(null);
  const [adoptName, setAdoptName] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [message, setMessage] = useState<LazyText | null>(null);
  const [error, setError] = useState<LazyText | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const focusNext = useRef<string | null>(null);
  const focusTrigger = useRef(false);
  // Пока идёт действие, страница заблокирована (`inert`) и фокус не примет: он ставится, когда блокировка снята.
  useEffect(() => {
    // Кнопка, открывшая редактор, недоступна, пока он открыт: фокус вернётся к ней после отрисовки.
    if (focusTrigger.current && trigger.current && !trigger.current.disabled) { focusTrigger.current = false; trigger.current.focus(); }
    if (!focusNext.current) return;
    const target = document.getElementById(focusNext.current) ?? document.getElementById('worlds-top');
    if (!target || target.closest('[inert]')) return;
    focusNext.current = null;
    target.focus();
  });
  // Сбой могли решить кнопкой в верхней полосе: вопрос о правках, которым ничто не грозит, был бы неправдой.
  const nothingAtStake = activeFactoryId ? autosave.state.kind === 'saved' : !draftUnsaved;
  useEffect(() => setLeave(null), [activeFactoryId, nothingAtStake]);
  // Редактор живёт в карточке своего мира: без мира его негде показать, а страница осталась бы заблокированной.
  useEffect(() => {
    if (!editing || !ready || workspace.worlds.some(w => w.id === editing)) return;
    setEditing(null); setMessage(null); setError(lazyText(m => m.worlds.worldGone));
  }, [editing, ready, workspace]);
  const locked = !ready || busy || !!editing;
  const active = workspace.factories.find(f => f.id === activeFactoryId);
  const worldOf = (factory: Factory) => workspace.worlds.find(w => w.id === factory.worldId);
  const loose = workspace.factories.filter(f => !worldOf(f));
  const excess = useMemo(() => sharedQuotaExcess(workspace), [workspace]);
  // Список изменений строится копированием плана, поэтому считается один раз на версию пространства и только для отставших.
  const lags = useMemo(() => new Map(workspace.factories.flatMap((factory): [string, SnapshotDiff][] => {
    const world = workspace.worlds.find(w => w.id === factory.worldId);
    if (!world || factory.plan.world?.id !== world.id || sameSnapshotContent(factory.plan.world, snapshotWorld(world))) return [];
    return [[factory.id, factoryLag(catalog, factory, world)]];
  })), [workspace, catalog]);
  const now = new Date();
  // Вопрос мог потерять свой предмет: фабрику обновили или удалили в другом месте. Без сброса он держал бы главную кнопку выключенной.
  const askAlive = !ask || (ask.kind === 'world' ? true : ask.kind === 'adopt' ? !!loose.length : 'worldId' in ask ? workspace.worlds.some(w => w.id === ask.worldId)
    : ask.kind === 'update' ? lags.has(ask.factoryId) : workspace.factories.some(f => f.id === ask.factoryId));
  useEffect(() => {
    if (askAlive) return;
    setAsk(null);
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('.row-ask')) focusNext.current = 'worlds-top';
  }, [askAlive]);

  const run = async (action: () => Promise<unknown>) => {
    setError(null); setMessage(null);
    try { await action(); } catch (e) { setError(lazyText(m => errorText(e, m, m.worlds.saveFailed))); }
  };
  const openAsk = (next: Ask, button?: HTMLButtonElement) => { if (button) trigger.current = button; setLeave(null); setAsk(next); };
  const cancelAsk = () => { setAsk(null); setLeave(null); trigger.current?.focus(); };
  const done = (focusId: string, notice: LazyText) => { setAsk(null); setLeave(null); focusNext.current = focusId; setMessage(notice); };
  /** Правка, которая меняет и открытую фабрику: сначала записываются её правки, затем экран получает сохранённый план. */
  const change = async (touchesOpen: boolean, apply: (current: Workspace) => Workspace) => {
    if (!touchesOpen || !activeFactoryId) { await store.update(apply); return; }
    await exclusive(async () => {
      await autosave.transact(apply);
      await autosave.open(activeFactoryId, { withoutEdits: true });
    });
  };

  const addWorld = (name: string) => run(async () => {
    const created = createWorld(catalog, name, randomId());
    await store.update(current => ({ ...current, worlds: [...current.worlds, created] }));
    setWorldName(null);
    done(`world-${created.id}`, lazyText(m => m.worlds.worldCreated(created.name)));
  });
  const openNow = async (id: string, discard: boolean) => {
    if (await autosave.open(id, { withoutEdits: discard }) === 'blocked') throw new LocalizedError(m => m.saveStatus.notSavedYet);
  };
  const proceed = async (next: Next, discard: boolean) => {
    if (next.kind === 'new') {
      const id = randomId();
      await store.update(current => {
        const world = current.worlds.find(w => w.id === next.worldId);
        if (!world) throw new LocalizedError(m => m.worlds.worldGone);
        return { ...current, factories: [...current.factories, { id, name: next.name, worldId: world.id, plan: newFactoryPlan(catalog, world, next.name) }] };
      });
      await openNow(id, discard);
      setFactoryName(null);
      done(`factory-${id}`, lazyText(m => m.worlds.factoryCreated(next.name)));
    } else {
      await openNow(next.id, discard);
      const name = store.current().factories.find(f => f.id === next.id)?.name ?? '';
      done(`factory-${next.id}`, lazyText(m => m.worlds.factoryOpened(name)));
    }
  };
  /** `false` — правки не записаны: задан вопрос, что с ними делать. */
  const leaveTo = async (next: Next) => {
    if (activeFactoryId ? (await autosave.flush()).kind !== 'saved' : draftUnsaved) { setLeave(next); return false; }
    await exclusive(() => proceed(next, false));
    return true;
  };
  const saveAndLeave = async (next: Next) => { if (!await leaveTo(next)) throw new LocalizedError(m => m.saveStatus.notSavedYet); };
  const copyOpen = () => run(() => exclusive(async () => {
    if ((await autosave.flush()).kind !== 'saved') throw new LocalizedError(m => m.saveStatus.notSavedYet);
    const copy = await autosave.saveCopy();
    done(`factory-${copy.id}`, lazyText(m => m.worlds.copySaved(copy.name)));
  }));
  const stored = (current: Workspace, factoryId: string) => {
    const factory = current.factories.find(f => f.id === factoryId);
    if (!factory) throw new LocalizedError(m => m.worlds.factoryGone);
    return factory;
  };
  // Показанный список должен совпасть с тем, что будет записано: мир или фабрику могли изменить после просмотра.
  const reviewed = (shown: unknown, fresh: unknown) => { if (!sameRecord(shown, fresh)) throw new LocalizedError(m => m.worlds.changedMeanwhile); };
  const replaceFactory = (current: Workspace, next: Factory): Workspace => ({ ...current, factories: current.factories.map(f => f.id === next.id ? next : f) });
  const updateFactory = (factoryId: string, shown: SnapshotDiff) => run(async () => {
    let result: Factory | undefined;
    await change(factoryId === activeFactoryId, current => {
      const factory = stored(current, factoryId), world = current.worlds.find(w => w.id === factory.worldId);
      if (!world) throw new LocalizedError(m => m.worlds.worldGone);
      const updated = prepareFactoryUpdate(catalog, factory, world);
      reviewed(shown, updated.diff);
      result = updated.factory;
      return replaceFactory(current, updated.factory);
    });
    const { name, recalculate } = result!;
    done(`factory-${factoryId}`, lazyText(m => m.worlds.factoryUpdated(name, !!recalculate)));
  });
  const moveFactory = (factoryId: string, targetId: string, shown: SnapshotDiff) => run(async () => {
    let result: Factory | undefined, worldTitle = '';
    await change(factoryId === activeFactoryId, current => {
      const factory = stored(current, factoryId), target = current.worlds.find(w => w.id === targetId);
      if (!target) throw new LocalizedError(m => m.worlds.worldGone);
      const moved = prepareFactoryMove(catalog, factory, target);
      reviewed(shown, moved.diff);
      result = moved.factory; worldTitle = target.name;
      return replaceFactory(current, moved.factory);
    });
    const { name, recalculate } = result!;
    done(`factory-${factoryId}`, lazyText(m => m.worlds.factoryMoved(name, worldTitle, !!recalculate)));
  });
  const deleteFactory = (factory: Factory) => run(async () => {
    // У открытой фабрики сохранённый план мог только что измениться записью её же правок: тогда он равен плану на экране.
    const remove = (screen?: Plan) => store.update(current => {
      const fresh = current.factories.find(f => f.id === factory.id);
      if (fresh && !(screen && fresh.worldId === factory.worldId && samePlan(fresh.plan, screen))) reviewed(factory, fresh);
      return { ...current, factories: current.factories.filter(f => f.id !== factory.id) };
    });
    // Запись правок открытой фабрики страницу сама не блокирует: без `exclusive` за это время успели бы отменить вопрос или открыть другую фабрику.
    if (factory.id === activeFactoryId) await exclusive(async () => {
      if ((await autosave.flush()).kind === 'conflict') throw new LocalizedError(m => m.worlds.deleteConflict);
      await remove({ ...plan, name: plan.name.trim() || factory.name });
      autosave.detach();
    });
    else await remove();
    done(factory.worldId && workspace.worlds.some(w => w.id === factory.worldId) ? `world-${factory.worldId}` : `world-${LOOSE}`, lazyText(m => m.worlds.factoryDeleted(factory.name)));
  });
  const deleteWorld = (world: World) => run(async () => {
    await store.update(current => ({ ...current, worlds: current.worlds.filter(w => w.id !== world.id) }));
    done('worlds-top', lazyText(m => m.worlds.worldDeleted(world.name)));
  });
  const adopt = (name: string, shown: World, shownIds: string[]) => run(async () => {
    const id = randomId();
    await change(!!active && !worldOf(active), current => {
      const { world, factories } = prepareDefaultWorld(catalog, current.factories.filter(f => !current.worlds.some(w => w.id === f.worldId)), id, name);
      reviewed({ world: { ...shown, id, name }, ids: shownIds }, { world, ids: factories.map(f => f.id) });
      return { ...current, worlds: [...current.worlds, world], factories: current.factories.map(f => factories.find(moved => moved.id === f.id) ?? f) };
    });
    setAdoptName(null);
    done(`world-${id}`, lazyText(m => m.worlds.adopted(name)));
  });
  const saveWorld = async (preview: WorldPreview) => {
    setMessage(null); setError(null);
    await store.update(current => applyWorldUpdate(current, preview));
    setEditing(null);
    done(`world-${preview.after.id}`, lazyText(m => m.worlds.progressApplied));
  };
  const reload = () => run(async () => {
    if (await autosave.secure() === 'lost') throw new LocalizedError(m => m.saveStatus.leaveBlocked);
    await exclusive(store.load);
  });
  const importWorkspace = async (file?: File) => {
    if (!file) return;
    await run(async () => {
      if (file.size > 8 * 1024 * 1024) throw new LocalizedError(m => m.worlds.workspaceTooLarge);
      const imported = parseCatalogWorkspace(JSON.parse(await file.text()), catalog);
      await store.update(current => mergeWorkspace(current, imported, () => randomId()));
      setMessage(lazyText(m => m.worlds.workspaceImported));
    });
    if (input.current) input.current.value = '';
  };

  const leaveAsk = (next: Next) => <RowAsk label={t.worlds.unsavedRegion} onCancel={cancelAsk}>
    <h4>{activeFactoryId ? t.worlds.unsavedFactory(plan.name.trim() || active?.name || '') : t.worlds.unsavedDraft(plan.name)}</h4>
    <p>{activeFactoryId ? t.worlds.unsavedFactoryHint : t.worlds.unsavedDraftHint}</p>
    <div className="row-ask-actions"><button type="button" className="secondary-button" onClick={cancelAsk}>{t.app.cancel}</button>
      {!activeFactoryId ? <button type="button" className="secondary-button" onClick={() => { setLeave(null); onSaveDraft(); }}>{t.draftNotice.save}</button>
        : autosave.state.kind === 'conflict' ? <button type="button" className="secondary-button" onClick={() => void run(async () => { await exclusive(autosave.saveCopy); await saveAndLeave(next); })}>{t.saveStatus.saveMineAsCopy}</button>
          : <button type="button" className="secondary-button" onClick={() => void run(() => saveAndLeave(next))}>{t.worlds.saveAndContinue}</button>}
      <button type="button" className="danger-button" onClick={() => void run(() => exclusive(() => proceed(next, true)))}>{activeFactoryId ? t.worlds.continueWithoutEdits : next.kind === 'new' ? t.worlds.createAndReplace : t.worlds.openAndReplace}</button></div>
  </RowAsk>;
  const cancelButton = <button type="button" className="secondary-button" onClick={cancelAsk}>{t.app.cancel}</button>;
  const transportName = (kind: 'belt' | 'pipe', id: string) => { const found = (kind === 'belt' ? catalog.belts : catalog.pipes).find(entry => entry.id === id); return found ? gameName(kind, found.id, found.name) : id; };

  const factoryAsk = (factory: Factory, world: World | undefined) => {
    if (leave?.kind === 'open' && leave.id === factory.id) return leaveAsk(leave);
    if (!ask || !('factoryId' in ask) || ask.factoryId !== factory.id) return null;
    if (ask.kind === 'update') {
      const diff = lags.get(factory.id);
      return diff ? <RowAsk label={t.worlds.updateRegion} onCancel={cancelAsk}>
        <h4>{t.worlds.updateTitle(factory.name)}</h4>
        <SnapshotDiffLines catalog={catalog} diff={diff} nothing={t.factoryUpdate.nothing} />
        <p>{t.worlds.updateNote}</p>
        <div className="row-ask-actions">{cancelButton}<button type="button" className="secondary-button" disabled={busy} onClick={() => void updateFactory(factory.id, diff)}>{t.worlds.updateApply}</button></div>
      </RowAsk> : null;
    }
    if (ask.kind === 'delete') return <RowAsk label={t.worlds.deleteFactoryRegion} onCancel={cancelAsk}>
      <h4>{t.worlds.deleteFactoryTitle(factory.name)}</h4>
      <p>{t.worlds.deleteFactoryText(factory.id === activeFactoryId)}</p>
      <div className="row-ask-actions">{cancelButton}<button type="button" className="danger-button" disabled={busy} onClick={() => void deleteFactory(factory)}>{t.worlds.deleteFactory}</button></div>
    </RowAsk>;
    const targets = workspace.worlds.filter(w => w.id !== world?.id);
    if (!targets.length) return <RowAsk label={t.worlds.moveRegion} onCancel={cancelAsk}>
      <h4>{t.worlds.moveNowhereTitle}</h4><p>{t.worlds.moveNowhereText(!!workspace.worlds.length)}</p><div className="row-ask-actions">{cancelButton}</div>
    </RowAsk>;
    const target = targets.find(w => w.id === moveTo) ?? targets[0];
    const { diff } = prepareFactoryMove(catalog, factory, target);
    return <RowAsk label={t.worlds.moveRegion} onCancel={cancelAsk}>
      <h4>{t.worlds.moveTitle(factory.name)}</h4>
      <label className="row-ask-field">{t.worlds.moveTo}<select value={target.id} onChange={e => setMoveTo(e.target.value)}>{targets.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      <SnapshotDiffLines catalog={catalog} diff={diff} nothing={t.worlds.moveNothing} />
      <div className="row-ask-actions">{cancelButton}<button type="button" className="secondary-button" disabled={busy} onClick={() => void moveFactory(factory.id, target.id, diff)}>{t.worlds.moveApply}</button></div>
    </RowAsk>;
  };
  const factoryRow = (factory: Factory) => {
    const world = worldOf(factory), open = factory.id === activeFactoryId;
    const diff = lags.get(factory.id) ?? null;
    return <FactoryRow key={factory.id} titleId={`factory-${factory.id}`} name={factory.name} goal={goalSummary(catalog, factory.plan, t)} open={open} disabled={locked}
      saved={factorySaved({ state: open ? autosave.state : undefined, at: store.savedAt.factories[factory.id] ?? null, account, now, tag, t })}
      lag={diff && lagText(diff, t)} recalculate={!!factory.recalculate}
      onUpdate={diff ? button => openAsk({ kind: 'update', factoryId: factory.id }, button) : undefined}
      onOpen={button => { trigger.current = button; setAsk(null); void run(() => leaveTo({ kind: 'open', id: factory.id })); }}
      onGoToPlan={onGoToPlan} onCopy={open ? () => void copyOpen() : undefined}
      onMove={button => openAsk({ kind: 'move', factoryId: factory.id }, button)} onDelete={button => openAsk({ kind: 'delete', factoryId: factory.id }, button)}>
      {factoryAsk(factory, world)}
    </FactoryRow>;
  };
  const worldForm = (primary: boolean) => {
    const name = worldName ?? t.worlds.newWorldName;
    return <form className="world-form" onSubmit={e => { e.preventDefault(); if (name.trim()) void addWorld(name.trim()); }}>
      <label className="row-ask-field">{t.worlds.worldNameLabel}<input aria-label={t.worlds.worldNameLabel} value={name} maxLength={120} required onChange={e => setWorldName(e.target.value)} /></label>
      <button type="submit" className={primary ? 'primary-button' : 'secondary-button'} disabled={!ready || busy || !name.trim()}>{t.worlds.createWorld}</button>
    </form>;
  };
  const newFactoryForm = (world: World) => {
    if (ask?.kind !== 'new' || ask.worldId !== world.id) return null;
    const name = factoryName ?? t.worlds.newFactoryDefault, facts = worldFacts(catalog, world);
    const pending = leave?.kind === 'new' && leave.worldId === world.id ? leave : null;
    return <RowAsk label={t.worlds.newFactoryTitle(world.name)} onCancel={cancelAsk}>
      <form onSubmit={e => { e.preventDefault(); if (name.trim()) void run(() => leaveTo({ kind: 'new', worldId: world.id, name: name.trim() })); }}>
        <h3>{t.worlds.newFactoryTitle(world.name)}</h3>
        <label className="row-ask-field">{t.worlds.factoryNameLabel}<input value={name} maxLength={100} required disabled={!!pending} onChange={e => setFactoryName(e.target.value)} /></label>
        <p>{t.worlds.newFactoryHint(facts.recipes[0], facts.alternates[0])}</p>
        {!pending && <div className="row-ask-actions">{cancelButton}<button type="submit" className="secondary-button" disabled={busy || !name.trim()}>{t.worlds.createAndOpen}</button></div>}
      </form>
      {pending && leaveAsk(pending)}
    </RowAsk>;
  };
  const worldAsk = (world: World, own: Factory[]) => {
    if (ask?.kind !== 'delete-world' || ask.worldId !== world.id) return null;
    return own.length ? <RowAsk label={t.worlds.deleteWorldRegion} onCancel={cancelAsk}>
      <h3>{t.worlds.deleteWorldBlockedTitle(world.name)}</h3>
      <p>{t.worlds.deleteWorldBlockedText(t.worlds.factoriesCount(own.length, 0), own.map(f => t.worlds.quoted(f.name)).join(', '))}</p>
      <div className="row-ask-actions"><button type="button" className="secondary-button" onClick={cancelAsk}>{t.worlds.understood}</button></div>
    </RowAsk> : <RowAsk label={t.worlds.deleteWorldRegion} onCancel={cancelAsk}>
      <h3>{t.worlds.deleteWorldTitle(world.name)}</h3><p>{t.worlds.deleteWorldText}</p>
      <div className="row-ask-actions">{cancelButton}<button type="button" className="danger-button" disabled={busy} onClick={() => void deleteWorld(world)}>{t.worlds.deleteWorld}</button></div>
    </RowAsk>;
  };
  const hereId = active ? active.worldId : workspace.worlds[0]?.id;
  const worldCard = (world: World) => {
    const own = workspace.factories.filter(f => f.worldId === world.id);
    const behind = own.filter(f => lags.has(f.id)).length;
    const at = store.savedAt.worlds[world.id];
    return <div className="world-slot" key={world.id}>
      <WorldCard catalog={catalog} world={world} factories={own.length} behind={behind} primary={!editing && !ask && world.id === hereId} disabled={locked}
        saved={t.worlds.worldSavedIn(place, at ? savedWhen(at, now, tag, t) : null)}
        excess={excess.filter(entry => entry.worldId === world.id).map(entry => t.worlds.quotaExcess(
          renderMessage(msg('sharedResources.workspaceQuotasExceed', { node: entry.node.name, allocated: entry.allocated, limit: entry.node.limit }), t),
          entry.factoryIds.map(id => workspace.factories.find(f => f.id === id)?.name ?? id).join(', ')))}
        onEdit={button => { trigger.current = button; setAsk(null); setEditing(world.id); }}
        onNew={button => openAsk({ kind: 'new', worldId: world.id }, button)} onDelete={button => openAsk({ kind: 'delete-world', worldId: world.id }, button)}
        form={newFactoryForm(world)} ask={worldAsk(world, own)}>
        {own.map(factoryRow)}
      </WorldCard>
      {editing === world.id && <WorldEditor catalog={catalog} workspace={workspace} world={world} busy={busy} onSave={saveWorld} onClose={() => { focusTrigger.current = true; setEditing(null); }} />}
    </div>;
  };
  const looseCard = () => {
    const preview = ask?.kind === 'adopt' ? prepareDefaultWorld(catalog, loose, 'preview', 'preview').world : null;
    const name = adoptName ?? t.worlds.defaultWorldName;
    return <section className="panel world-card is-loose" aria-labelledby={`world-${LOOSE}`}>
      <div className="world-head">
        <div><h2 id={`world-${LOOSE}`} tabIndex={-1}>{t.worlds.looseTitle}</h2><p className="world-sub">{t.worlds.factoriesCount(loose.length, 0)}</p></div>
        <div className="world-actions"><button type="button" className="secondary-button" disabled={locked} onClick={e => openAsk({ kind: 'adopt' }, e.currentTarget)}>{t.worlds.adoptAll}</button></div>
      </div>
      <p className="world-note">{t.worlds.looseText}</p>
      {preview && <RowAsk label={t.worlds.adoptTitle(loose.length)} onCancel={cancelAsk}>
        <form onSubmit={e => { e.preventDefault(); if (name.trim()) void adopt(name.trim(), preview, loose.map(f => f.id)); }}>
          <h3>{t.worlds.adoptTitle(loose.length)}</h3>
          <label className="row-ask-field">{t.worlds.worldNameLabel}<input value={name} maxLength={120} required onChange={e => setAdoptName(e.target.value)} /></label>
          <p>{t.worlds.adoptHint(preview.unlockedRecipeIds.length, preview.unlockedBuildingIds.length, transportName('belt', preview.beltId), transportName('pipe', preview.pipeId))}</p>
          <div className="row-ask-actions">{cancelButton}<button type="submit" className="secondary-button" disabled={busy || !name.trim()}>{t.worlds.adoptApply}</button></div>
        </form>
      </RowAsk>}
      <ul className="factory-list">{loose.map(factoryRow)}</ul>
    </section>;
  };

  const empty = ready && !workspace.worlds.length && !workspace.factories.length;
  return <div className="worlds-view" id="worlds-top" tabIndex={-1}>
    <div className="worlds-head">
      <button type="button" className="text-button" disabled={locked} onClick={() => input.current?.click()}>{t.worlds.importWorkspace}</button>
      {!empty && <button type="button" className="text-button" disabled={!ready} onClick={() => download(JSON.stringify({ ...workspace, locale: undefined }, null, 2), 'ficsit-workspace.json')}>{t.worlds.exportWorkspace}</button>}
      {!empty && <button type="button" className="secondary-button" disabled={locked} onClick={e => openAsk({ kind: 'world' }, e.currentTarget)}>{t.worlds.newWorld}</button>}
      <input ref={input} hidden type="file" accept=".json,application/json" aria-label={t.worlds.workspaceFileLabel} onChange={e => void importWorkspace(e.target.files?.[0])} />
    </div>
    {store.error && <div className="worlds-problem" role="alert"><p className="form-error">{store.error} {t.worlds.dataNotOverwritten}</p>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void reload()}>{t.worlds.reloadWorkspace}</button>
      {!account && <button type="button" className="secondary-button" onClick={() => { const raw = localStorage.getItem(WORKSPACE_KEY); if (raw) download(raw, 'ficsit-workspace-recovery.json'); }}>{t.worlds.exportRawGuest}</button>}</div>}
    <div className={`worlds-notice${error || message ? '' : ' is-idle'}`}>
      {error && <p role="alert" className="form-error">{error.render(t)}</p>}
      <div role="status">{message && <p className="form-success">{message.render(t)}</p>}</div>
      {(error || message) && <button type="button" className="text-button" onClick={() => { setError(null); setMessage(null); }}>{t.worlds.dismiss}</button>}
    </div>
    {ready && !account && <section className="panel world-info"><p>{t.worlds.guestInfo}</p><button type="button" className="secondary-button" onClick={onSignIn}>{t.worlds.signIn}</button></section>}
    {empty ? <section className="panel world-empty"><h2>{t.worlds.emptyTitle}</h2><p>{t.worlds.emptyLead}</p>
      <ol>{t.worlds.emptySteps.map(step => <li key={step}>{step}</li>)}</ol>{worldForm(true)}</section> : <>
      {ask?.kind === 'world' && <section className="panel world-new"><RowAsk label={t.worlds.newWorld} onCancel={cancelAsk}>{worldForm(false)}<div className="row-ask-actions">{cancelButton}</div></RowAsk></section>}
      {!!loose.length && looseCard()}
      {workspace.worlds.map(worldCard)}
    </>}
  </div>;
}
