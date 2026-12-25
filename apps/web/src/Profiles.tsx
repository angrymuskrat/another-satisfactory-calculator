import { useEffect, useRef, useState } from 'react';
import { FolderOpen, LogOut, Save, Trash2, UserRound } from 'lucide-react';
import type { Plan } from '../../../packages/domain/types';
import { parseCatalogPlan } from './planStorage';
import { clearOwnerReports } from './reportCache';
import { legacyCleanupMessage } from '../../../packages/domain/plannerCompatibility';
import type { PlanProps } from './Planner';
import type { LeaveState } from './useFactoryAutosave';
import { useLocale, useT, type Messages } from './i18n';
import { apiErrorText, errorText } from './i18n/errorText';
import { renderMessage } from './i18n/renderMessage';
import { lazyText, LocalizedError, type LazyText } from './i18n/localized';
const unreadable = Symbol('unreadable');
interface User { id: string; username: string }
interface Profile { id: string; name: string; revision: number; updatedAt: string; data: Plan }
function failureText(t: Messages, path: string, status: number, data: unknown): string {
  const auth = path === '/auth/register' || path === '/auth/login';
  let message = apiErrorText(data, t, t.profiles.requestFailedRetry);
  if (status === 400 && auth) message = t.profiles.authBadInput;
  if (status === 401) message = auth
    ? t.profiles.authBadCredentials
    : t.profiles.sessionExpired;
  if (status === 403) message = t.profiles.forbidden;
  if (status === 404 && auth) message = t.profiles.authServiceMissing;
  if (status === 409 && path === '/auth/register') message = t.profiles.loginTaken;
  if (status === 413) message = t.profiles.payloadTooLarge;
  if (status === 429) message = t.profiles.tooManyAttempts;
  if (status >= 500) message = t.profiles.serverError;
  return t.profiles.withHttpStatus(message, status);
}
async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch {
    throw new LocalizedError(t => t.profiles.serverUnreachable);
  }
  const data: unknown = await response.json().catch(() => unreadable);
  if (!response.ok) {
    const status = response.status;
    throw new LocalizedError(t => failureText(t, path, status, data === unreadable ? { error: t.profiles.badResponse } : data));
  }
  return data as T;
}
async function clearReports(owner: string) {
  try { await clearOwnerReports(localStorage, owner); } catch { /* Закрытое хранилище не мешает выходу. */ }
}
/** Выход дольше ждёт записи: после него правки останутся только в этом браузере. */
const LOGOUT_WAIT_MS = 10_000;
export function Profiles({ catalog, plan, openPlan, beforeSessionChange, editsSaved, onSessionChange, onOpenWorlds }: Omit<PlanProps, 'setPlan'> & {
  /** `false` — план не заменён: правки открытой фабрики не удалось сохранить нигде. */
  openPlan: (plan: Plan) => Promise<boolean>;
  beforeSessionChange: (waitMs?: number) => Promise<LeaveState>; editsSaved: boolean;
  onSessionChange?: () => void; onOpenWorlds?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const api = request;
  const [user, setUser] = useState<User | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LazyText | null>(null);
  const [notice, setNotice] = useState<LazyText | null>(null);
  const [register, setRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState(plan.name);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [unsavedLogout, setUnsavedLogout] = useState<LeaveState | null>(null);
  const unsavedAsk = useRef<HTMLDivElement>(null);
  const logoutButton = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const saveName = useRef<HTMLInputElement>(null);
  const wasDeleting = useRef(false);
  useEffect(() => {
    if (!pendingDelete && wasDeleting.current) {
      if (deleteTrigger.current?.isConnected) deleteTrigger.current.focus(); else saveName.current?.focus();
    }
    wasDeleting.current = !!pendingDelete;
  }, [pendingDelete]);
  const refresh = async () => setProfiles((await api<{ profiles: Profile[] }>('/profiles')).profiles);
  useEffect(() => { let active = true; api<{ user: User | null; removedLegacyPlans?: number }>('/session').then(async data => { if (data.removedLegacyPlans) setNotice(lazyText(m => renderMessage(legacyCleanupMessage, m))); if (!active) return; setUser(data.user); if (data.user) await refresh(); }).catch(e => active && setError(lazyText(m => errorText(e, m, m.profiles.connectFailed)))).finally(() => active && setLoading(false)); return () => { active = false; }; }, []);
  const run = async (action: () => Promise<void>) => { setLoading(true); setError(null); setNotice(null); try { await action(); } catch (e) { setError(lazyText(m => errorText(e, m, m.profiles.requestFailed))); } finally { setLoading(false); } };
  const logout = (force: boolean) => run(async () => {
    if (!user) return;
    const left = force ? 'saved' : await beforeSessionChange(LOGOUT_WAIT_MS);
    if (left !== 'saved') { setUnsavedLogout(left); return; }
    await api('/auth/logout', 'POST'); await clearReports(user.id); setUnsavedLogout(null); setUser(null); setProfiles([]); onSessionChange?.();
  });
  useEffect(() => {
    if (!editsSaved || !unsavedLogout || loading) return;
    const focused = document.activeElement;
    // Поле, в котором печатают, фокус не теряет: иначе следующий пробел нажал бы «Выйти».
    if (focused === document.body || unsavedAsk.current?.contains(focused)) cancelLogout(); else setUnsavedLogout(null);
  }, [editsSaved, unsavedLogout, loading]);
  const cancelLogout = () => { setUnsavedLogout(null); logoutButton.current?.focus(); };
  return <div className="profiles-view"><section className="panel profile-account"><div className="account-icon"><UserRound size={28} /></div>{user ? <><h2>{user.username}</h2><p className="hint">{t.profiles.accountHint}</p><button ref={logoutButton} className="secondary-button" disabled={loading} onClick={() => logout(false)}><LogOut size={16} />{t.profiles.logout}</button>
    {unsavedLogout && <div ref={unsavedAsk} className="unsaved-ask" role="group" aria-label={t.profiles.unsavedLogoutLabel} onKeyDown={e => { if (e.key === 'Escape') cancelLogout(); }}><p role="alert">{unsavedLogout === 'kept' ? t.profiles.unsavedLogout : t.profiles.unsavedLogoutLost}</p>
      <div className="toolbar-actions"><button autoFocus className="secondary-button" onClick={cancelLogout}>{t.profiles.cancel}</button><button className="secondary-button" disabled={loading} onClick={() => logout(false)}>{t.saveStatus.retry}</button><button className="danger-button" disabled={loading} onClick={() => logout(true)}>{t.profiles.logoutAnyway}</button></div></div>}</> : <><h2>{register ? t.profiles.createAccount : t.profiles.signInTitle}</h2><p>{t.profiles.guestHeading}</p><p className="hint">{t.profiles.guestHint}</p><form onSubmit={e => { e.preventDefault(); void run(async () => { if (await beforeSessionChange() === 'lost') throw new LocalizedError(m => m.saveStatus.leaveBlocked); const data = await api<{ user: User }>(register ? '/auth/register' : '/auth/login', 'POST', { username, password }); setUser(data.user); setPassword(''); onSessionChange?.(); await refresh(); }); }}><label><span className="field-label">{t.profiles.login}</span><input aria-label={t.profiles.login} aria-describedby="account-username-hint" required minLength={3} maxLength={40} autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} /><small id="account-username-hint" className="hint">{t.profiles.usernameHint}</small></label><label><span className="field-label">{t.profiles.password}</span><input aria-label={t.profiles.password} aria-describedby="account-password-hint" required minLength={8} maxLength={128} type="password" autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} /><small id="account-password-hint" className="hint">{t.profiles.passwordHint}</small></label><button className="primary-button" disabled={loading} type="submit">{loading ? t.profiles.connecting : register ? t.profiles.signUp : t.profiles.signIn}</button></form><button className="text-button" onClick={() => { setRegister(!register); setError(null); }}>{register ? t.profiles.haveAccount : t.profiles.createAccount}</button></>}{error && <p role="alert" className="form-error">{error.render(t)}</p>}{notice && <p role="status" className="form-success">{notice.render(t)}</p>}</section><section className="panel saved-profiles"><div className="section-heading"><div><h2>{t.profiles.savedPlans}</h2></div><span className="count-badge">{profiles.length}</span></div>{user ? <><form className="save-profile-form" onSubmit={e => { e.preventDefault(); void run(async () => { await api('/profiles', 'POST', { name: name.trim(), data: { ...plan, name: name.trim() } }); await refresh(); setNotice(lazyText(m => m.profiles.planSaved)); }); }}><input ref={saveName} aria-label={t.profiles.saveNameLabel} required maxLength={100} placeholder={t.profiles.saveNamePlaceholder} value={name} onChange={e => setName(e.target.value)} /><button className="primary-button" type="submit" disabled={loading || !name.trim()}><Save size={16} />{t.profiles.saveCurrent}</button></form><div className="profile-list">{profiles.map(profile => <article className="saved-profile" key={profile.id}><div><h3>{profile.name}</h3><small>{t.profiles.savedVersion(new Date(profile.updatedAt).toLocaleString(locale.tag), profile.revision)}</small><p>{t.profiles.planSummary(profile.data.targets.length, profile.data.sources.length, profile.data.mode === 'target' ? t.profiles.modeTarget : t.profiles.modeMaximize)}</p></div><div className="profile-actions"><button disabled={loading} className="secondary-button" onClick={() => run(async () => {
      let next: Plan;
      try { next = parseCatalogPlan(profile.data, catalog); } catch (e) { setError(lazyText(m => errorText(e, m, m.profiles.invalidPlan))); return; }
      if (await openPlan(next)) { setName(profile.name); setNotice(lazyText(m => m.profiles.planRestored(profile.name))); }
    })}><FolderOpen size={15} />{t.profiles.open}</button><button disabled={loading} className="secondary-button" title={t.profiles.updateTitle} onClick={() => run(async () => { await api(`/profiles/${profile.id}`, 'PUT', { name: profile.name, data: { ...plan, name: profile.name }, revision: profile.revision }); await refresh(); setNotice(lazyText(m => m.profiles.profileUpdated)); })}>{t.profiles.update}</button><button className="icon-button danger" disabled={loading} aria-label={t.profiles.deleteProfile(profile.name)} onClick={e => { deleteTrigger.current = e.currentTarget; setPendingDelete(profile.id); }}><Trash2 size={16} /></button></div>{pendingDelete === profile.id && <div className="delete-confirm" role="group" aria-label={t.profiles.deletingProfile(profile.name)} onKeyDown={e => { if (e.key === 'Escape') setPendingDelete(null); }}><span>{t.profiles.confirmDelete(profile.name)}</span><button className="danger text-button" disabled={loading} onClick={() => run(async () => { await api(`/profiles/${profile.id}`, 'DELETE'); await refresh(); setPendingDelete(null); setNotice(lazyText(m => m.profiles.profileDeleted(profile.name))); })}>{t.profiles.delete}</button><button autoFocus className="text-button" onClick={() => setPendingDelete(null)}>{t.profiles.cancel}</button></div>}</article>)}</div>{!profiles.length && <div className="empty-panel"><FolderOpen size={35} /><h3>{t.profiles.emptyTitle}</h3><p>{t.profiles.emptyHint}</p></div>}</> : <div className="empty-panel"><FolderOpen size={40} /><h3>{t.profiles.guestEmptyTitle}</h3><p>{t.profiles.guestEmptyHint()}</p>{onOpenWorlds && <button type="button" className="text-button" onClick={onOpenWorlds}>{t.profiles.openWorlds}</button>}</div>}</section></div>;
}
