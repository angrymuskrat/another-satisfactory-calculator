import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { createFactory, type Factory, type Workspace } from '../../../packages/domain/worlds';
import { expectsFactory, rememberedFactory, rememberFactory } from './activeFactory';
import { createFactoryAutosave, type SaveState } from './factoryAutosave';
import { messages } from './i18n';
import { LocalizedError } from './i18n/localized';
import { randomId } from './randomId';
import { reportCacheScope } from './reportCache';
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
  /** Последний учтённый план; отличие от него — новая правка. */
  handled: Plan;
  saver: ReturnType<typeof createFactoryAutosave>;
}
/** `kept` — не записано, но есть читаемая копия в браузере; `lost` — правки только на странице. */
export type LeaveState = 'saved' | 'kept' | 'lost';
const NAME_LIMIT = 100;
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
  const [copyKept, setCopyKept] = useState(true);
  const [restoredLoad, setRestoredLoad] = useState(0);
  const session = useRef<Session | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;
  // Пока фабрику меняет другое действие, запись ждёт: иначе она сравнила бы хранилище со старой основой.
  const hold = useRef<Promise<void> | null>(null);

  const keepCopy = (current: Session) => {
    const kept = writeUnsaved(browserStorage(), { scope: current.scope, base: current.base.plan, plan: current.handled, at: new Date().toISOString(), ...(current.sent.length && { sent: current.sent }) });
    if (session.current === current) setCopyKept(kept);
    return kept;
  };
  const dropCopy = (current: Session, saved: Plan) => clearUnsaved(browserStorage(), current.scope, saved);

  async function persist(current: Session, mine: Plan) {
    await hold.current;
    const { base } = current;
    if (current.sent.at(-1) !== mine) current.sent.push(mine);
    keepCopy(current);
    const outcome = await storeRef.current.saveFactory(base, { ...base, name: mine.name, plan: mine }, current.sent);
    if (outcome.kind === 'invalid') { current.sent = current.sent.filter(plan => plan !== mine); keepCopy(current); }
    if (outcome.kind !== 'saved') return outcome;
    current.base = outcome.factory; current.sent = [];
    if (current.handled === mine) dropCopy(current, mine);
    else keepCopy(current);
    const { world } = outcome.factory.plan;
    if (session.current === current) setPlan(shown => JSON.stringify(shown.world) === JSON.stringify(world) ? shown : { ...shown, world });
    return outcome;
  }

  const dispose = () => { session.current?.saver.dispose(); session.current = null; };
  /** `copy: false` — открыть сохранённую версию, не предлагая прежние правки. */
  const attach = (factory: Factory, owner: string | null, copy = true) => {
    dispose();
    const scope = reportCacheScope(owner, factory.id);
    const current: Session = { owner, scope, base: factory, sent: [], handled: factory.plan, saver: createFactoryAutosave({
      savedAt: null, save: mine => persist(current, mine), onState: next => { if (session.current === current) setState(next); },
    }) };
    session.current = current;
    setState({ kind: 'saved', at: null }); setCopyKept(true);
    const unsaved = copy ? readUnsaved(browserStorage(), scope, catalog) : null;
    const edited = unsaved && [unsaved.plan, ...unsaved.sent ?? []].some(plan => !samePlan(plan, unsaved.base));
    if (unsaved && edited && !samePlan(unsaved.plan, factory.plan)) {
      current.base = { ...factory, name: unsaved.base.name, plan: unsaved.base };
      current.sent = unsaved.sent ?? [];
      current.handled = { ...unsaved.plan, world: factory.plan.world };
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
  const adopt = (factory: Factory) => {
    const current = session.current;
    if (current?.base.id !== factory.id) return;
    current.base = factory; current.sent = []; current.handled = factory.plan;
  };
  /** Правка пространства, которая может изменить и открытую фабрику: сначала записываются её правки, затем результат становится основой. */
  const transact = async (change: (current: Workspace) => Workspace): Promise<Workspace> => {
    if ((await flush()).kind !== 'saved') throw new LocalizedError(m => m.saveStatus.notSavedYet);
    const current = session.current;
    if (!current) return storeRef.current.update(change);
    const { base } = current;
    let release = () => {}, foreign: { remote: Factory | null } | null = null, attempted: Plan | undefined;
    hold.current = new Promise(resolve => { release = resolve; });
    try {
      const saved = await storeRef.current.update(latest => {
        const found = rebaseFactory(latest, base, base, current.sent);
        if (found.kind === 'conflict') { foreign = found; throw new LocalizedError(m => found.remote ? m.saveStatus.changedElsewhere : m.saveStatus.deletedElsewhere); }
        const next = change(latest);
        attempted = next.factories.find(f => f.id === base.id)?.plan;
        return next;
      });
      const factory = saved.factories.find(f => f.id === base.id);
      if (factory) adopt(factory);
      return saved;
    } catch (error) {
      if (!foreign && attempted) current.sent.push(attempted);
      throw error;
    } finally {
      hold.current = null; release();
      // Полосу конфликта показывает само автосохранение: его запись встретит ту же чужую версию.
      if (foreign) { current.saver.change(current.handled); void current.saver.flush(); }
    }
  };
  const open = async (id: string, { discard = false } = {}): Promise<'opened' | 'blocked'> => {
    const current = session.current;
    if (discard) { if (current) dropCopy(current, current.handled); }
    else if ((await flush()).kind !== 'saved') return 'blocked';
    const factory = storeRef.current.current().factories.find(f => f.id === id);
    if (!factory) throw new LocalizedError(m => m.saveStatus.factoryMissing);
    attach(factory, storeRef.current.ownerId);
    return 'opened';
  };
  /** `wait` — сколько ждать записи: зависший сервер не должен держать уход со страницы. */
  const secure = async (wait?: number): Promise<LeaveState> => {
    const current = session.current;
    if (!current) return 'saved';
    const state = await (wait === undefined ? flush() : Promise.race([flush(), new Promise<null>(resolve => setTimeout(resolve, wait, null))]));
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
    const saved = await storeRef.current.update(workspace => ({ ...workspace, factories: [...workspace.factories,
      createFactory({ ...mine, name }, id, workspace.worlds.find(w => w.id === current?.base.worldId))] }));
    if (current) dropCopy(current, mine);
    const factory = saved.factories.find(f => f.id === id)!;
    attach(factory, storeRef.current.ownerId);
    return factory;
  };
  const loadFresh = async (): Promise<void> => {
    const current = session.current;
    if (!current) return;
    const fresh = (await storeRef.current.refresh()).factories.find(f => f.id === current.base.id);
    dropCopy(current, current.handled);
    if (fresh) { attach(fresh, current.owner, false); return; }
    dispose();
    rememberFactory(current.owner, null);
    setFactoryId(null); setPlan(loadDraft());
  };

  const settled = store.ready && restoredLoad === store.loads;
  return {
    state, copyKept, settled,
    /** Запомненная фабрика ещё читается: правка черновика на её месте пропала бы. */
    loading: enabled && !settled && !store.error && (!!factoryId || expectsFactory()),
    flush, retry: flush, secure, open, adopt, transact, close, saveCopy, loadFresh,
    /** Смена аккаунта: область прежнего владельца больше не записывается. */
    release: dispose,
  };
}
export type FactoryAutosave = ReturnType<typeof useFactoryAutosave>;
