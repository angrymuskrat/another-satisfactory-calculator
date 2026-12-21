import { readScopedEntries, writeScopedEntry } from './scopedStorage';

export type ResultView = 'review' | 'build';
export const RESULT_VIEW_KEY = 'satisfactory:result-view:v1';
type Entry = { scope: string; view: ResultView };

const isView = (value: unknown): value is ResultView => value === 'review' || value === 'build';
const parse = (e: { scope: string; view?: unknown }): Entry | null => isView(e.view) ? { scope: e.scope, view: e.view } : null;

export function readResultView(storage: Storage | null, scope: string): ResultView | null {
  return readScopedEntries(storage, RESULT_VIEW_KEY, parse).find(e => e.scope === scope)?.view ?? null;
}

export function writeResultView(storage: Storage | null, scope: string, view: ResultView): void {
  writeScopedEntry(storage, RESULT_VIEW_KEY, { scope, view }, parse);
}

export const defaultResultView = (hasMarks: boolean): ResultView => hasMarks ? 'build' : 'review';
