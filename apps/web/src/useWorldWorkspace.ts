import { useCallback, useEffect, useRef, useState } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { emptyWorkspace, parseWorkspace, validateWorkspaceCatalog, type Factory, type Workspace } from '../../../packages/domain/worlds';
import type { RecordRevisions, RecordTimes } from '../../../packages/domain/workspaceChanges';
import { legacyCleanupMessage, removeLegacyFactories } from '../../../packages/domain/plannerCompatibility';
import { lastOwner } from './activeFactory';
import { browserLocale, messages, storedLocale, useLocale, useT, type Messages } from './i18n';
import { apiErrorText, errorText } from './i18n/errorText';
import { lazyText, LocalizedError, type LazyText } from './i18n/localized';
import { accountLocale, LOCALES, type LocaleId } from './i18n/locales';
import { renderMessage } from './i18n/renderMessage';
import { parseCatalogWorkspace, saveGuestWorkspace, StaleWorkspaceError, WORKSPACE_KEY } from './planStorage';
import { ApiError, createQueue, foreignSavedAt, guestTimesAfter, parseGuestTimes, recordsIo, saveFactoryOver, writeOverLatest, type FactorySaveOutcome, type StoredRecords, type WorkspaceIo } from './workspaceSave';

interface WorkspaceState extends StoredRecords { ownerId: string | null; raw: string | null }
interface AccountWorkspace { workspace: unknown; ownerId: string; revisions?: RecordRevisions; savedAt?: RecordTimes }
export const GUEST_SAVED_AT_KEY = 'planovy-otdel:guest-saved-at:v1';
const noRecords = () => ({ revisions: { worlds: {}, factories: {} }, savedAt: { worlds: {}, factories: {} } });
const guestTimes = () => parseGuestTimes(localStorage.getItem(GUEST_SAVED_AT_KEY));
const REQUEST_LIMIT_MS = 30_000;
async function request<T>(path: string, body?: unknown): Promise<T> {
  // Без срока зависший сервер навсегда оставил бы «Сохраняется» и недоступный экран.
  const abort = new AbortController(), limit = setTimeout(() => abort.abort(), REQUEST_LIMIT_MS);
  try { return await answered<T>(path, body, abort.signal); } finally { clearTimeout(limit); }
}
async function answered<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', signal, method: body ? 'POST' : 'GET',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.ok) return response.json();
  const data: unknown = await response.json().catch(() => null);
  const code = typeof data === 'object' && data !== null && 'code' in data && typeof data.code === 'string' ? data.code : undefined;
  const text = (t: Messages) => apiErrorText(data, t, body ? t.useWorldWorkspace.saveFailed : t.useWorldWorkspace.loadFailed);
  if (code === 'api.recordConflict') throw new StaleWorkspaceError(text);
  throw new ApiError(response.status, code, text);
}
async function readAccount(ownerId: string, catalog: Catalog): Promise<WorkspaceState> {
  const data = await request<AccountWorkspace>('/workspace');
  if (data.ownerId !== ownerId) throw new LocalizedError(t => t.useWorldWorkspace.accountChangedLoading);
  // Сервер прежней версии после отката деплоя отвечает без ревизий записей: писать в него этим клиентом нельзя.
  if (!data.revisions || !data.savedAt) throw new LocalizedError(t => t.useWorldWorkspace.loadFailed);
  return { ownerId, revisions: data.revisions, savedAt: data.savedAt, workspace: parseCatalogWorkspace(data.workspace, catalog), raw: null };
}
function readGuest(catalog: Catalog): { state: WorkspaceState; removedLegacy: boolean } {
  let raw = localStorage.getItem(WORKSPACE_KEY);
  let removedLegacy = false;
  if (raw) {
    const original = parseWorkspace(JSON.parse(raw));
    validateWorkspaceCatalog(original, catalog);
    const cleaned = removeLegacyFactories(original);
    if (cleaned.removed) {
      raw = saveGuestWorkspace(localStorage, parseCatalogWorkspace(cleaned.workspace, catalog), raw, messages());
      removedLegacy = true;
    }
  }
  return { state: { ...noRecords(), savedAt: guestTimes(), workspace: raw ? parseCatalogWorkspace(JSON.parse(raw), catalog) : emptyWorkspace(catalog.version), ownerId: null, raw }, removedLegacy };
}
const legacyNotice = lazyText(t => renderMessage(legacyCleanupMessage, t));
export function useWorldWorkspace(catalog: Catalog, enabled = true) {
  const t = useT();
  const { adopt } = useLocale();
  const [state, showState] = useState<WorkspaceState>(() => ({ ...noRecords(), workspace: emptyWorkspace(catalog.version), ownerId: null, raw: null }));
  // Очередь записей работает между отрисовками, поэтому последняя версия нужна ей сразу, а не после рендера.
  const latest = useRef(state);
  const setState = useCallback((next: WorkspaceState) => { latest.current = next; showState(next); }, []);
  const [ready, showReady] = useState(false);
  const readyRef = useRef(false);
  const setReady = useCallback((next: boolean) => { readyRef.current = next; showReady(next); }, []);
  const [loads, setLoads] = useState(0);
  const [queue] = useState(createQueue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LazyText | null>(null);
  const [notice, setNotice] = useState<LazyText | null>(null);
  const epoch = useRef(0);
  const adopted = useRef(false);
  const ownWrites = useRef<Record<string, string | null>>({});
  const load = useCallback(async () => {
    const generation = ++epoch.current;
    setReady(false); setError(null); setNotice(null);
    // Не оставляем данные другого аккаунта на экране во время загрузки.
    setState({ ...noRecords(), workspace: emptyWorkspace(catalog.version), ownerId: null, raw: null });
    try {
      let user: { id: string } | null;
      try {
        const session = await request<{ user: { id: string } | null; removedLegacyPlans?: number }>('/session');
        user = session.user;
        if (session.removedLegacyPlans) setNotice(legacyNotice);
      }
      catch {
        // Иначе вместо фабрик аккаунта открылись бы гостевые, и правки ушли бы в чужое хранилище.
        if (lastOwner() !== null) throw new LocalizedError(t => t.useWorldWorkspace.sessionUnknown);
        user = null;
      }
      if (generation !== epoch.current) return;
      let next: WorkspaceState;
      if (user) next = await readAccount(user.id, catalog);
      else {
        const guest = readGuest(catalog);
        next = guest.state;
        if (guest.removedLegacy) setNotice(legacyNotice);
      }
      if (generation === epoch.current) {
        setState(next); setReady(true); setLoads(count => count + 1);
        const locale = next.ownerId ? accountLocale(storedLocale(), next.workspace.locale, LOCALES.map(l => l.id)) : null;
        if (locale) { adopted.current = true; adopt(locale as LocaleId); }
        else if (adopted.current) { adopted.current = false; adopt(browserLocale()); }
      }
    } catch (e) { if (generation === epoch.current) setError(lazyText(t => errorText(e, t, t.useWorldWorkspace.loadFailed))); }
  }, [catalog, adopt]);
  useEffect(() => { if (enabled) void load(); return () => { epoch.current++; }; }, [load, enabled]);
  // Проверка поколения обязательна: ответ прежнего аккаунта не должен попасть в уже загруженный новый.
  const io = (generation: number): WorkspaceIo => {
    const put = (next: WorkspaceState) => {
      if (generation !== epoch.current) throw new LocalizedError(t => t.useWorldWorkspace.accountChangedSaving);
      setState(next);
    };
    const check = (next: Workspace) => parseCatalogWorkspace(next, catalog);
    const { ownerId } = latest.current;
    if (ownerId) return recordsIo({
      read: () => readAccount(ownerId, catalog),
      write: changes => request<Required<Pick<AccountWorkspace, 'revisions' | 'savedAt'>>>('/workspace/changes', { expectedOwnerId: ownerId, changes }),
    }, { get: () => latest.current, set: (next, written) => { put({ ...next, ownerId, raw: null }); Object.assign(ownWrites.current, written?.factories); } }, check);
    return {
      latest: () => latest.current.workspace,
      reread: async () => put(readGuest(catalog).state),
      check,
      write: async checked => {
        const { workspace, savedAt, raw } = latest.current;
        const written = saveGuestWorkspace(localStorage, checked, raw, messages());
        const times = guestTimesAfter(savedAt, workspace, checked, new Date().toISOString());
        try { localStorage.setItem(GUEST_SAVED_AT_KEY, JSON.stringify(times)); } catch { /* пространство записано; без этого ключа времени просто нет */ }
        put({ ...noRecords(), savedAt: times, workspace: checked, ownerId: null, raw: written });
        for (const [id, at] of Object.entries(times.factories)) if (at !== savedAt.factories[id]) ownWrites.current[id] = at;
      },
    };
  };
  const opened = () => {
    if (!enabled || !readyRef.current) throw new LocalizedError(t => t.useWorldWorkspace.waitForWorkspace);
    return io(epoch.current);
  };
  /** Записи идут по одной, `change` получает последнюю версию, а не ту, что была на экране. */
  const update = async (change: (current: Workspace) => Workspace): Promise<Workspace> => {
    // До `setError(null)`: иначе отказ незагруженного пространства стёр бы ошибку загрузки вместе с «Повторить».
    opened();
    setBusy(true); setError(null);
    return queue(async () => {
      await writeOverLatest(opened(), change);
      return latest.current.workspace;
    }).finally(() => setBusy(false));
  };
  /** Не ставит `busy`: при автосохранении поля и кнопки не должны мигать. */
  const saveFactory = (base: Factory, mine: Factory, sent?: Plan[], onSend?: (over: Factory) => void): Promise<FactorySaveOutcome> => queue(async () => {
    try {
      const outcome = await saveFactoryOver(opened(), base, mine, sent, onSend);
      return outcome.kind === 'conflict' ? { ...outcome, at: foreignSavedAt(latest.current.savedAt, ownWrites.current, base.id) } : outcome;
    } catch (error) { return { kind: 'failed', error }; }
  });
  const refresh = (): Promise<Workspace> => queue(async () => { await opened().reread(); return latest.current.workspace; });
  return { ...state, workspace: enabled ? state.workspace : emptyWorkspace(catalog.version), ready: enabled && ready, busy, loads,
    error: error?.render(t) ?? '', notice: notice?.render(t) ?? '', load, update, saveFactory, refresh, current: () => latest.current.workspace };
}
