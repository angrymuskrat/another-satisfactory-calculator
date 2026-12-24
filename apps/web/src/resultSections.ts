import { useCallback, useMemo, useRef, useState } from 'react';
import { browserStorage, readScopedEntries, writeScopedEntry } from './scopedStorage';

export type ResultSectionId = 'build' | 'summary' | 'products' | 'exports' | 'sources' | 'energy' | 'alternates' | 'diagnostics';
export const RESULT_SECTIONS_KEY = 'satisfactory:result-sections:v1';
export const DEFAULT_OPEN: readonly ResultSectionId[] = ['build'];
const SECTION_IDS: readonly ResultSectionId[] = ['build', 'summary', 'products', 'exports', 'sources', 'energy', 'alternates', 'diagnostics'];
type Entry = { scope: string; open: ResultSectionId[] };

const isSectionId = (value: unknown): value is ResultSectionId => SECTION_IDS.includes(value as ResultSectionId);
const parse = (e: { scope: string; open?: unknown }): Entry | null => Array.isArray(e.open) ? { scope: e.scope, open: [...new Set<ResultSectionId>(e.open.filter(isSectionId))] } : null;

export function readOpenSections(storage: Storage | null, scope: string): ResultSectionId[] {
  return readScopedEntries(storage, RESULT_SECTIONS_KEY, parse).find(e => e.scope === scope)?.open ?? [...DEFAULT_OPEN];
}

export function writeOpenSections(storage: Storage | null, scope: string, open: ResultSectionId[]): void {
  writeScopedEntry(storage, RESULT_SECTIONS_KEY, { scope, open }, parse);
}

export type OpenSections = { isOpen: (id: ResultSectionId) => boolean; setOpen: (id: ResultSectionId, open: boolean) => void };

export function useOpenSections(scope: string): OpenSections {
  const [state, setState] = useState(() => ({ scope, open: readOpenSections(browserStorage(), scope) }));
  const current = state.scope === scope ? state.open : readOpenSections(browserStorage(), scope);
  if (state.scope !== scope) setState({ scope, open: current });
  // Several sections can toggle before the next render; each change builds on the previous one.
  const latest = useRef(current);
  latest.current = current;
  const setOpen = useCallback((id: ResultSectionId, open: boolean) => {
    const previous = latest.current;
    if (previous.includes(id) === open) return;
    const next = open ? [...previous, id] : previous.filter(x => x !== id);
    latest.current = next;
    setState({ scope, open: next });
    writeOpenSections(browserStorage(), scope, next);
  }, [scope]);
  return useMemo(() => ({ isOpen: id => current.includes(id), setOpen }), [current, setOpen]);
}
