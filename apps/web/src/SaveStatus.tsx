import { useState } from 'react';
import { ZodError } from 'zod';
import type { SaveState } from './factoryAutosave';
import { useLocale, useT } from './i18n';
import { errorText } from './i18n/errorText';
import { LocalizedError } from './i18n/localized';
import { ApiError } from './workspaceSave';

function useTime() {
  const { tag } = useLocale();
  return (at: string) => new Date(at).toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' });
}

export function SaveStatus({ open, state, account, loading, onPlan }: {
  open: { name: string; world: string | null } | null; state: SaveState; account: boolean; loading: boolean; onPlan?: () => void;
}) {
  const t = useT().saveStatus, time = useTime();
  if (loading) return <div className="save-status" data-state="saving"><span className="save-status-what" role="status">{t.loading}</span></div>;
  if (!open) return <div className="save-status" data-state="draft"><span className="save-status-what">{account ? t.draftAccount : t.draftGuest}</span>{onPlan && <button type="button" className="text-button" onClick={onPlan}>{t.goToPlan}</button>}</div>;
  const place = account ? t.inAccount : t.inBrowser, world = open.world ?? t.noWorld;
  const calm = state.kind === 'saving' || state.kind === 'saved';
  return <div className="save-status" data-state={state.kind}>
    <span className="save-status-who" title={`${world} / ${open.name}`}><span className="save-status-world">{world}</span><span className="save-status-separator"> / </span><span className="save-status-name">{open.name}</span></span>
    <span className="save-status-what" role={calm ? 'status' : undefined} aria-busy={state.kind === 'saving' || undefined}>{state.kind === 'saving' ? t.saving(place)
      : state.kind === 'saved' ? <span>{t.saved(place)}{state.at && <>, <span className="save-status-time">{time(state.at)}</span></>}</span>
        : state.kind === 'conflict' ? t.stopped : t.notSaved(place)}</span>
  </div>;
}

export function SaveProblem({ state, account, copyKept, busy, onRetry, onCopy, onFresh }: {
  state: SaveState; account: boolean; copyKept: boolean; busy: boolean; onRetry: () => Promise<unknown>; onCopy: () => void; onFresh: () => void;
}) {
  const messages = useT(), t = messages.saveStatus, time = useTime();
  const [retries, setRetries] = useState(0);
  if (state.kind === 'saving' || state.kind === 'saved') return null;
  if (state.kind === 'conflict') return <div className="save-problem" role="alert">
    <p><strong>{!state.remote ? t.deletedElsewhere : state.at ? t.changedElsewhereAt(<span className="save-status-time">{time(state.at)}</span>) : t.changedElsewhere}</strong> {state.remote ? t.chooseVersion : t.chooseDeleted}</p>
    <button type="button" className="secondary-button" disabled={busy} onClick={onCopy}>{t.saveMineAsCopy}</button>
    <button type="button" className="secondary-button" disabled={busy} onClick={onFresh}>{state.remote ? t.loadFresh : t.closeMine}</button>
  </div>;
  const { error, lastSavedAt } = state;
  const reason = state.kind === 'invalid' ? t.invalid(error instanceof ZodError ? t.invalidData : errorText(error, messages, t.invalidData))
    : error instanceof LocalizedError && !(error instanceof ApiError && error.status >= 500) ? errorText(error, messages, t.noAnswer)
      : account ? t.noAnswer : t.browserRefused;
  // Повтор с тем же исходом не меняет текста, и программа чтения промолчала бы: новый абзац объявляется снова.
  return <div className="save-problem" role="alert">
    <p key={retries}><strong>{reason}</strong>{lastSavedAt && <> {t.lastSaved} <span className="save-status-time">{time(lastSavedAt)}</span>.</>} {copyKept && state.kind === 'failed' ? t.copyKept(!!lastSavedAt) : t.onlyHere(!!lastSavedAt)}{state.kind === 'invalid' && ` ${t.fixPlan}`}</p>
    {state.kind === 'failed' && <button type="button" className="secondary-button" onClick={() => void onRetry().then(() => setRetries(count => count + 1))}>{t.retry}</button>}
  </div>;
}
