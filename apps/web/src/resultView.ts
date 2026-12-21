import { setUserItem } from './reportCache';

export type ResultView = 'review' | 'build';
export const RESULT_VIEW_KEY = 'satisfactory:result-view:v1';
const MAX_ENTRIES = 20;
type Entry = { scope: string; view: ResultView };

const isView = (value: unknown): value is ResultView => value === 'review' || value === 'build';

function readEntries(storage: Storage | null): Entry[] {
  try {
    const raw = storage?.getItem(RESULT_VIEW_KEY);
    if (!raw) return [];
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== 'object' || !('entries' in stored) || !Array.isArray(stored.entries)) return [];
    return stored.entries.filter((e): e is Entry => !!e && typeof e === 'object' && typeof e.scope === 'string' && isView(e.view));
  } catch { return []; }
}

export function readResultView(storage: Storage | null, scope: string): ResultView | null {
  return readEntries(storage).find(e => e.scope === scope)?.view ?? null;
}

export function writeResultView(storage: Storage | null, scope: string, view: ResultView): void {
  if (!storage) return;
  const entries = [...readEntries(storage).filter(e => e.scope !== scope), { scope, view }].slice(-MAX_ENTRIES);
  try { setUserItem(storage, RESULT_VIEW_KEY, JSON.stringify({ entries })); } catch { /* Закрытое хранилище: выбор живёт до перезагрузки. */ }
}

export const defaultResultView = (hasMarks: boolean): ResultView => hasMarks ? 'build' : 'review';
