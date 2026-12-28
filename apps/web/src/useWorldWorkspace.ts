import { useCallback, useEffect, useRef, useState } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { emptyWorkspace, parseWorkspace, validateWorkspaceCatalog, type Factory, type Workspace } from '../../../packages/domain/worlds';
import { legacyCleanupMessage, removeLegacyFactories } from '../../../packages/domain/plannerCompatibility';
import { lastOwner } from './activeFactory';
import { browserLocale, messages, storedLocale, useLocale, useT, type Messages } from './i18n';
import { apiErrorText, errorText } from './i18n/errorText';
import { lazyText, LocalizedError, type LazyText } from './i18n/localized';
import { accountLocale, LOCALES, type LocaleId } from './i18n/locales';
import { renderMessage } from './i18n/renderMessage';
import { parseCatalogWorkspace, saveGuestWorkspace, StaleWorkspaceError, WORKSPACE_KEY } from './planStorage';
import { ApiError, createQueue, saveFactoryOver, writeOverLatest, type FactorySaveOutcome, type WorkspaceIo } from './workspaceSave';

interface WorkspaceState { workspace: Workspace; revision: number; ownerId: string | null; raw: string | null }
interface AccountWorkspace { workspace: unknown; ownerId: string; revision: number }
const REQUEST_LIMIT_MS = 30_000;
async function request<T>(path: string, body?: unknown): Promise<T> {
  // Без срока зависший сервер навсегда оставил бы «Сохраняется» и недоступный экран.
  const abort = new AbortController(), limit = setTimeout(() => abort.abort(), REQUEST_LIMIT_MS);
  try { return await answered<T>(path, body, abort.signal); } finally { clearTimeout(limit); }
}
async function answered<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', signal, method: body ? 'PUT' : 'GET',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.ok) return response.json();
  const data: unknown = await response.json().catch(() => null);
  const code = typeof data === 'object' && data !== null && 'code' in data && typeof data.code === 'string' ? data.code : undefined;
  const text = (t: Messages) => apiErrorText(data, t, body ? t.useWorldWorkspace.saveFailed : t.useWorldWorkspace.loadFailed);
  if (code === 'api.workspaceConflict') throw new StaleWorkspaceError(text);
  throw new ApiError(response.status, code, text);
}
async function readAccount(ownerId: string, catalog: Catalog): Promise<WorkspaceState> {
  const data = await request<AccountWorkspace>('/workspace');
  if (data.ownerId !== ownerId) throw new LocalizedError(t => t.useWorldWorkspace.accountChangedLoading);
  return { ...data, workspace: parseCatalogWorkspace(data.workspace, catalog), raw: null };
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
  return { state: { workspace: raw ? parseCatalogWorkspace(JSON.parse(raw), catalog) : emptyWorkspace(catalog.version), ownerId: null, revision: 0, raw }, removedLegacy };
}
const legacyNotice = lazyText(t => renderMessage(legacyCleanupMessage, t));
export function useWorldWorkspace(catalog: Catalog, enabled = true) {
  const t = useT();
  const { adopt } = useLocale();
  const [state, showState] = useState<WorkspaceState>(() => ({ workspace: emptyWorkspace(catalog.version), revision: 0, ownerId: null, raw: null }));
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
  const load = useCallback(async () => {
    const generation = ++epoch.current;
    setReady(false); setError(null); setNotice(null);
    // Не оставляем данные другого аккаунта на экране во время загрузки.
    setState({ workspace: emptyWorkspace(catalog.version), ownerId: null, revision: 0, raw: null });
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
    return {
      latest: () => latest.current.workspace,
      reread: async () => put(latest.current.ownerId ? await readAccount(latest.current.ownerId, catalog) : readGuest(catalog).state),
      check: next => parseCatalogWorkspace(next, catalog),
      write: async checked => {
        const { ownerId, revision, raw } = latest.current;
        if (!ownerId) { put({ workspace: checked, ownerId, revision, raw: saveGuestWorkspace(localStorage, checked, raw, messages()) }); return; }
        const data = await request<AccountWorkspace>('/workspace', { expectedOwnerId: ownerId, revision, workspace: checked });
        put({ ...data, workspace: parseCatalogWorkspace(data.workspace, catalog), raw: null });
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
    try { return await saveFactoryOver(opened(), base, mine, sent, onSend); } catch (error) { return { kind: 'failed', error }; }
  });
  const refresh = (): Promise<Workspace> => queue(async () => { await opened().reread(); return latest.current.workspace; });
  return { ...state, workspace: enabled ? state.workspace : emptyWorkspace(catalog.version), ready: enabled && ready, busy, loads,
    error: error?.render(t) ?? '', notice: notice?.render(t) ?? '', load, update, saveFactory, refresh, current: () => latest.current.workspace };
}
