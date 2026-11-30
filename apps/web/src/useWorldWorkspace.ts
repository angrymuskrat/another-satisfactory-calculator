import { useCallback, useEffect, useRef, useState } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import { emptyWorkspace, parseWorkspace, validateWorkspaceCatalog, type Workspace } from '../../../packages/domain/worlds';
import { legacyCleanupMessage, removeLegacyFactories } from '../../../packages/domain/plannerCompatibility';
import { browserLocale, messages, storedLocale, useLocale, useT } from './i18n';
import { apiErrorText, errorText } from './i18n/errorText';
import { lazyText, LocalizedError, type LazyText } from './i18n/localized';
import { accountLocale, LOCALES, type LocaleId } from './i18n/locales';
import { renderMessage } from './i18n/renderMessage';
import { parseCatalogWorkspace, saveGuestWorkspace, WORKSPACE_KEY } from './planStorage';

interface WorkspaceState { workspace: Workspace; revision: number; ownerId: string | null; raw: string | null }
async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', method: body ? 'PUT' : 'GET',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new LocalizedError(t => apiErrorText(data, t, t.useWorldWorkspace.saveFailed));
  return data;
}
const legacyNotice = lazyText(t => renderMessage(legacyCleanupMessage, t));
export function useWorldWorkspace(catalog: Catalog, enabled = true) {
  const t = useT();
  const { adopt } = useLocale();
  const [state, setState] = useState<WorkspaceState>(() => ({ workspace: emptyWorkspace(catalog.version), revision: 0, ownerId: null, raw: null }));
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LazyText | null>(null);
  const [notice, setNotice] = useState<LazyText | null>(null);
  const epoch = useRef(0);
  const saving = useRef(false);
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
      catch { user = null; }
      if (generation !== epoch.current) return;
      let next: WorkspaceState;
      if (user) {
        const data = await request<{ workspace: unknown; ownerId: string; revision: number }>('/workspace');
        if (data.ownerId !== user.id) throw new LocalizedError(t => t.useWorldWorkspace.accountChangedLoading);
        next = { ...data, workspace: parseCatalogWorkspace(data.workspace, catalog), raw: null };
      } else {
        let raw = localStorage.getItem(WORKSPACE_KEY);
        if (raw) {
          const original = parseWorkspace(JSON.parse(raw));
          validateWorkspaceCatalog(original, catalog);
          const cleaned = removeLegacyFactories(original);
          if (cleaned.removed) {
            const checked = parseCatalogWorkspace(cleaned.workspace, catalog);
            raw = saveGuestWorkspace(localStorage, checked, raw, messages());
            setNotice(legacyNotice);
          }
        }
        next = { workspace: raw ? parseCatalogWorkspace(JSON.parse(raw), catalog) : emptyWorkspace(catalog.version), ownerId: null, revision: 0, raw };
      }
      if (generation === epoch.current) {
        setState(next); setReady(true);
        const locale = next.ownerId ? accountLocale(storedLocale(), next.workspace.locale, LOCALES.map(l => l.id)) : null;
        if (locale) { adopted.current = true; adopt(locale as LocaleId); }
        else if (adopted.current) { adopted.current = false; adopt(browserLocale()); }
      }
    } catch (e) { if (generation === epoch.current) setError(lazyText(t => errorText(e, t, t.useWorldWorkspace.loadFailed))); }
  }, [catalog, adopt]);
  useEffect(() => { if (enabled) void load(); return () => { epoch.current++; }; }, [load, enabled]);
  const save = async (workspace: Workspace) => {
    if (!enabled || !ready || saving.current) throw new LocalizedError(t => t.useWorldWorkspace.waitForWorkspace);
    const generation = epoch.current;
    saving.current = true; setBusy(true); setError(null);
    try {
      const checked = parseCatalogWorkspace(workspace, catalog);
      let next: WorkspaceState;
      if (state.ownerId) {
        const data = await request<{ workspace: unknown; ownerId: string; revision: number }>('/workspace', {
          expectedOwnerId: state.ownerId, revision: state.revision, workspace: checked,
        });
        next = { ...data, workspace: parseCatalogWorkspace(data.workspace, catalog), raw: null };
      } else {
        next = { ...state, workspace: checked, raw: saveGuestWorkspace(localStorage, checked, state.raw, messages()) };
      }
      if (generation !== epoch.current) throw new LocalizedError(t => t.useWorldWorkspace.accountChangedSaving);
      setState(next);
    } finally { saving.current = false; setBusy(false); }
  };
  return { ...state, workspace: enabled ? state.workspace : emptyWorkspace(catalog.version), ready: enabled && ready, busy,
    error: error?.render(t) ?? '', notice: notice?.render(t) ?? '', load, save };
}
