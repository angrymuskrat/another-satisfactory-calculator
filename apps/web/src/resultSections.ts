import { useCallback, useMemo, useState } from 'react';
import { setUserItem } from './reportCache';

export type ResultSectionId = 'build' | 'summary' | 'products' | 'exports' | 'sources' | 'energy' | 'alternates' | 'diagnostics';
export const RESULT_SECTIONS_KEY = 'satisfactory:result-sections:v1';
export const DEFAULT_OPEN: readonly ResultSectionId[] = ['build'];
const SECTION_IDS: readonly ResultSectionId[] = ['build', 'summary', 'products', 'exports', 'sources', 'energy', 'alternates', 'diagnostics'];
const MAX_ENTRIES = 20;
type Entry = { scope: string; open: ResultSectionId[] };

const isSectionId = (value: unknown): value is ResultSectionId => SECTION_IDS.includes(value as ResultSectionId);

function readEntries(storage: Storage | null): Entry[] {
  try {
    const raw = storage?.getItem(RESULT_SECTIONS_KEY);
    if (!raw) return [];
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== 'object' || !('entries' in stored) || !Array.isArray(stored.entries)) return [];
    return stored.entries.flatMap((e): Entry[] => !!e && typeof e === 'object' && typeof e.scope === 'string' && Array.isArray(e.open) ? [{ scope: e.scope, open: [...new Set<ResultSectionId>(e.open.filter(isSectionId))] }] : []);
  } catch { return []; }
}

export function readOpenSections(storage: Storage | null, scope: string): ResultSectionId[] {
  return readEntries(storage).find(e => e.scope === scope)?.open ?? [...DEFAULT_OPEN];
}

export function writeOpenSections(storage: Storage | null, scope: string, open: ResultSectionId[]): void {
  if (!storage) return;
  const entries = [...readEntries(storage).filter(e => e.scope !== scope), { scope, open }].slice(-MAX_ENTRIES);
  try { setUserItem(storage, RESULT_SECTIONS_KEY, JSON.stringify({ entries })); } catch { /* Закрытое хранилище: выбор живёт до перезагрузки. */ }
}

export type OpenSections = { isOpen: (id: ResultSectionId) => boolean; setOpen: (id: ResultSectionId, open: boolean) => void };

function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** Состояние открытых разделов области; при смене области читается её запись. */
export function useOpenSections(scope: string): OpenSections {
  const [state, setState] = useState(() => ({ scope, open: readOpenSections(browserStorage(), scope) }));
  const current = state.scope === scope ? state.open : readOpenSections(browserStorage(), scope);
  if (state.scope !== scope) setState({ scope, open: current });
  const setOpen = useCallback((id: ResultSectionId, open: boolean) => setState(previous => {
    if (previous.open.includes(id) === open) return previous;
    const next = open ? [...previous.open, id] : previous.open.filter(x => x !== id);
    writeOpenSections(browserStorage(), previous.scope, next);
    return { scope: previous.scope, open: next };
  }), []);
  return useMemo(() => ({ isOpen: id => current.includes(id), setOpen }), [current, setOpen]);
}
