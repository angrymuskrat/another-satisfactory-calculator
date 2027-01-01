import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { createFactory, type Factory, type Workspace } from '../../../packages/domain/worlds';
import { expectsFactory, rememberedFactory, rememberFactory } from './activeFactory';
import { createFactoryAutosave, type SaveState } from './factoryAutosave';
import { messages } from './i18n';
import { LocalizedError } from './i18n/localized';
import { randomId } from './randomId';
import { canonicalJson, reportCacheScope } from './reportCache';
import { browserStorage } from './scopedStorage';
import { clearUnsaved, readUnsaved, writeUnsaved } from './unsavedPlan';
import type { useWorldWorkspace } from './useWorldWorkspace';
import { rebaseFactory, samePlan } from './workspaceSave';

interface Session {
  owner: string | null;
  scope: string;
  /** Сохранённая фабрика, от которой идёт правка: с ней сравнивается хранилище при записи. */
  base: Factory;
  sent: Plan[];
  /** Последний план, попавший в копию: если следующий не поместился, в браузере лежит этот. */
  copied?: Plan;
  /** Пользователь отказался от правок: ответ на начатую запись не должен вернуть их копию. */
  discarded?: boolean;
  /** Последний учтённый план; отличие от него — новая правка. */
  handled: Plan;
  saver: ReturnType<typeof createFactoryAutosave>;
}
/** `kept` — не записано, но есть читаемая копия в браузере; `lost` — правки только на странице. */
export type LeaveState = 'saved' | 'kept' | 'lost';
const NAME_LIMIT = 100;
/** Сколько уход ждёт записи: зависший сервер не должен его задерживать. */
const LEAVE_WAIT_MS = 2000;
/** Перед отправкой другого плана хранилище перечитано, поэтому неизвестна судьба только последних. */
const withSent = (sent: Plan[], plan: Plan) => [...sent.filter(known => known !== plan), plan].slice(-2);
function copyName(name: string): string {
  const { copyName: label } = messages().saveStatus;
  return label(name.trim().slice(0, NAME_LIMIT - label('').length));
}

export function useFactoryAutosave({ catalog, store, factoryId, setFactoryId, plan, setPlan, enabled, loadDraft, onMissing }: {
  catalog: Catalog; store: ReturnType<typeof useWorldWorkspace>;
  factoryId: string | null; setFactoryId: (id: string | null) => void;
  plan: Plan; setPlan: Dispatch<SetStateAction<Plan>>;
  enabled: boolean; loadDraft: () => Plan; onMissing: () => void;
}) {
  const [state, setState] = useState<SaveState>({ kind: 'saved', at: null });
  /** Сбой остаётся на экране, пока идёт повтор: иначе полоса мигала бы на каждой правке. */
  const [problem, setProblem] = useState<SaveState | null>(null);
  const [copyKept, setCopyKept] = useState(true);
  const [restoredLoad, setRestoredLoad] = useState(0);
  const session = useRef<Session | null>(null);
  /** Кто открывал каждую фабрику последним: поздний ответ прежней сессии не должен затирать копию следующей. */
  const newest = useRef(new Map<string, Session>());
  const storeRef = useRef(store);
  storeRef.current = store;
  // Пока фабрику меняет другое действие, запись ждёт: иначе она сравнила бы хранилище со старой основой.
  const hold = useRef<Promise<void> | null>(null);

  const keepCopy = (current: Session) => {
    if (current.discarded || newest.current.get(current.scope) !== current) return false;
    const kept = writeUnsaved(browserStorage(), { scope: current.scope, base: current.base.plan, plan: current.handled, at: new Date().toISOString(), ...(current.sent.length && { sent: current.sent }) });
    if (kept) current.copied = current.handled;
    if (session.current === current) setCopyKept(kept);
    return kept;
  };
  const dropCopy = (current: Session, saved: Plan) => {
    for (const plan of new Set([saved, current.copied ?? saved])) clearUnsaved(browserStorage(), current.scope, plan);
  };
  const discard = (current: Session) => { current.discarded = true; dropCopy(current, current.handled); };

  async function persist(current: Session, mine: Plan) {
    await hold.current;
    const { base } = current;
    let written = false;
    const outcome = await storeRef.current.saveFactory(base, { ...base, name: mine.name, plan: mine }, current.sent, over => {
      written = true;
      current.base = over; current.sent = withSent(current.sent, mine);
      keepCopy(current);
    });
    if (outcome.kind === 'invalid') { current.sent = current.sent.filter(plan => plan !== mine); keepCopy(current); }
    if (outcome.kind !== 'saved') return outcome;
    // Без записи прежняя отправка ещё может дойти до хранилища: она останется своей, а не чужой правкой.
    current.base = outcome.factory; current.sent = written ? [] : current.sent.filter(plan => !samePlan(plan, mine));
    if (current.handled === mine) dropCopy(current, mine);
    else keepCopy(current);
    return outcome;
  }

  const dispose = () => { session.current?.saver.dispose(); session.current = null; };
  /** `copy: false` — открыть сохранённую версию, не предлагая прежние правки. */
  const attach = (factory: Factory, owner: string | null, copy = true) => {
    dispose();
    const scope = reportCacheScope(owner, factory.id);
    const current: Session = { owner, scope, base: factory, sent: [], handled: factory.plan, saver: createFactoryAutosave({
      savedAt: null, save: mine => persist(current, mine), onState: next => {
        if (session.current !== current) return;
        setState(next);
        if (next.kind !== 'saving') setProblem(next.kind === 'saved' ? null : next);
      },
    }) };
    session.current = current; newest.current.set(scope, current);
    setState({ kind: 'saved', at: null }); setProblem(null); setCopyKept(true);
    const unsaved = copy ? readUnsaved(browserStorage(), scope, catalog) : null;
    const edited = unsaved && [unsaved.plan, ...unsaved.sent ?? []].some(plan => !samePlan(plan, unsaved.base));
    if (unsaved && edited && !samePlan(unsaved.plan, factory.plan)) {
      current.base = { ...factory, name: unsaved.base.name, plan: unsaved.base };
      current.sent = unsaved.sent ?? [];
      current.handled = unsaved.plan;
      current.copied = unsaved.plan;
      keepCopy(current);
      current.saver.change(current.handled);
      void current.saver.flush();
    } else if (unsaved) dropCopy(current, unsaved.plan);
    rememberFactory(owner, factory.id);
    setFactoryId(factory.id); setPlan(structuredClone(current.handled));
  };

  // До отрисовки: иначе на кадр показался бы черновик, а `useSolver` прочитал бы отчёт его области.
  useLayoutEffect(() => {
    if (!store.loads) return;
    setRestoredLoad(store.loads);
    const id = rememberedFactory(store.ownerId), factory = store.workspace.factories.find(f => f.id === id);
    if (factory) { attach(factory, store.ownerId); return; }
    dispose();
    rememberFactory(store.ownerId, null);
    if (factoryId) { setFactoryId(null); setPlan(loadDraft()); }
    if (id) onMissing();
  }, [store.loads]);
  useEffect(() => { if (!enabled) dispose(); }, [enabled]);
  useEffect(() => () => session.current?.saver.dispose(), []);
  // Загрузка не удалась, а записывать фабрику некуда: показывается черновик, её запомненный ID остаётся для повтора.
  useEffect(() => {
    if (enabled && store.error && !store.ready && factoryId && !session.current) { setFactoryId(null); setPlan(loadDraft()); }
  }, [enabled, store.error, store.ready, factoryId]);
  useEffect(() => {
    const current = session.current;
    if (!enabled || !current || current.base.id !== factoryId || samePlan(plan, current.handled)) return;
    current.handled = plan;
    keepCopy(current);
    current.saver.change(plan);
  }, [plan, factoryId, enabled]);

  const flush = async (): Promise<SaveState> => session.current ? session.current.saver.flush() : { kind: 'saved', at: null };
  /** Правка пространства, которая может изменить и открытую фабрику: сначала записываются её правки, затем результат становится основой. */
  const transact = async (change: (current: Workspace) => Workspace): Promise<Workspace> => {
    if ((await flush()).kind !== 'saved') throw new LocalizedError(m => m.saveStatus.notSavedYet);
    const current = session.current, base = current?.base;
    const adopt = (saved: Workspace) => {
      const factory = saved.factories.find(f => f.id === base?.id);
      if (current && factory) { current.base = factory; current.sent = []; current.handled = factory.plan; }
    };
    const content = ({ worlds, factories }: Workspace) => canonicalJson(base
      ? [factories.find(f => f.id === base.id) ?? null, worlds.find(w => w.id === base.worldId) ?? null] : [worlds, factories]);
    let release = () => {}, foreign: { remote: Factory | null } | null = null, attempted: Workspace | undefined;
    hold.current = new Promise(resolve => { release = resolve; });
    try {
      const saved = await storeRef.current.update(latest => {
        const found = current && base ? rebaseFactory(latest, base, base, current.sent) : null;
        if (found?.kind === 'conflict') { foreign = found; throw new LocalizedError(m => found.remote ? m.saveStatus.changedElsewhere : m.saveStatus.deletedElsewhere); }
        return attempted = change(latest);
      });
      adopt(saved);
      return saved;
    } catch (error) {
      if (foreign || !attempted) throw error;
      // Ответ мог потеряться после записи.
      const latest = await storeRef.current.refresh().catch(() => null);
      if (latest && content(latest) === content(attempted)) { adopt(latest); return latest; }
      const plan = attempted.factories.find(f => f.id === base?.id)?.plan;
      if (current && plan) current.sent = withSent(current.sent, plan);
      throw error;
    } finally {
      hold.current = null; release();
      // Полосу конфликта показывает само автосохранение: его запись встретит ту же чужую версию.
      if (current && foreign) { current.saver.change(current.handled); void current.saver.flush(); }
    }
  };
  const open = async (id: string, { withoutEdits = false } = {}): Promise<'opened' | 'blocked'> => {
    if (!withoutEdits && (await flush()).kind !== 'saved') return 'blocked';
    const factory = storeRef.current.current().factories.find(f => f.id === id);
    if (!factory) throw new LocalizedError(m => m.saveStatus.factoryMissing);
    if (withoutEdits && session.current) discard(session.current);
    attach(factory, storeRef.current.ownerId);
    return 'opened';
  };
  const secure = async (waitMs = LEAVE_WAIT_MS): Promise<LeaveState> => {
    await hold.current;
    const current = session.current;
    if (!current) return 'saved';
    const state = await Promise.race([flush(), new Promise<null>(resolve => setTimeout(resolve, waitMs, null))]);
    if (state?.kind === 'saved') return 'saved';
    // План, не прошедший проверку, записывается в браузер, но назад не читается.
    return keepCopy(current) && readUnsaved(browserStorage(), current.scope, catalog) ? 'kept' : 'lost';
  };
  /** Перед заменой плана черновиком: `false`, если правки остались только на странице. */
  const close = async (): Promise<boolean> => {
    const current = session.current;
    if (!current) return true;
    if (await secure() === 'lost') return false;
    dispose();
    rememberFactory(current.owner, null);
    return true;
  };
  const saveCopy = async (): Promise<Factory> => {
    const current = session.current, mine = current?.handled ?? plan, id = randomId();
    const name = copyName(mine.name.trim() || current?.base.name || '');
    // Метку пересчёта расчёт снимает мимо сессии: пока сохранённый план тот же, что в основе, верна запись хранилища, при чужой правке — основа.
    const saved = await storeRef.current.update(workspace => {
      const stored = workspace.factories.find(f => f.id === current?.base.id);
      const source = stored && current && samePlan(stored.plan, current.base.plan) ? stored : current?.base;
      return { ...workspace, factories: [...workspace.factories, createFactory({ ...mine, name }, id, workspace.worlds.find(w => w.id === current?.base.worldId), source)] };
    });
    if (current) discard(current);
    const factory = saved.factories.find(f => f.id === id)!;
    attach(factory, storeRef.current.ownerId);
    return factory;
  };
  const loadFresh = async (): Promise<void> => {
    const current = session.current;
    if (!current) return;
    const fresh = (await storeRef.current.refresh()).factories.find(f => f.id === current.base.id);
    discard(current);
    if (fresh) { attach(fresh, current.owner, false); return; }
    dispose();
    rememberFactory(current.owner, null);
    setFactoryId(null); setPlan(loadDraft());
  };

  /** Открытую фабрику удалили здесь же: читать её заново незачем, а её правки и копия в браузере больше не нужны. */
  const detach = (): void => {
    const current = session.current;
    if (!current) return;
    discard(current);
    dispose();
    rememberFactory(current.owner, null);
    setFactoryId(null); setPlan(loadDraft());
  };

  const settled = store.ready && restoredLoad === store.loads;
  return {
    state, problem, copyKept, settled,
    /** Запомненная фабрика ещё читается: правка черновика на её месте пропала бы. */
    loading: enabled && !settled && !store.error && (!!factoryId || expectsFactory()),
    flush, retry: flush, secure, open, transact, close, saveCopy, loadFresh, detach,
    /** Смена аккаунта: область прежнего владельца больше не записывается. */
    release: dispose,
  };
}
export type FactoryAutosave = ReturnType<typeof useFactoryAutosave>;
