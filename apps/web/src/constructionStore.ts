import type { ConstructionModel } from '../../../packages/domain/construction';
import { clipBuilt, markBuilt, type BuiltRanges } from '../../../packages/domain/constructionProgress';
import { isMultiple, roundUp, type MachineMultiples } from '../../../packages/solver/machineMultiples';
import { setUserItem } from './reportCache';

export const storageKey = 'satisfactory:construction:v1';
export const defaultScope = JSON.stringify(['guest', null]);
export interface SavedState { ranges: BuiltRanges; multiples: MachineMultiples }
type SavedMarks = { fingerprint: string; scope?: string; ids: string[]; ranges?: BuiltRanges; multiples?: MachineMultiples };

function readHistory(storage: Pick<Storage, 'getItem'>): SavedMarks[] {
  const raw = storage.getItem(storageKey);
  if (!raw) return [];
  const stored: unknown = JSON.parse(raw);
  const valid = (entry: unknown): entry is SavedMarks => !!entry && typeof entry === 'object'
    && 'fingerprint' in entry && typeof entry.fingerprint === 'string'
    && 'ids' in entry && Array.isArray(entry.ids) && entry.ids.every(id => typeof id === 'string')
    && (!('ranges' in entry) || !!entry.ranges && typeof entry.ranges === 'object' && !Array.isArray(entry.ranges)
      && Object.values(entry.ranges).every(ranges => Array.isArray(ranges) && ranges.every((r, i) =>
        Array.isArray(r) && r.length === 2 && r.every(Number.isSafeInteger) && r[0] >= 0 && r[1] > r[0] && (!i || ranges[i - 1][1] <= r[0]))))
    && (!('multiples' in entry) || !!entry.multiples && typeof entry.multiples === 'object' && !Array.isArray(entry.multiples)
      && Object.values(entry.multiples).every(isMultiple));
  // Migrate the initial one-configuration format on the next write.
  if (valid(stored)) return [stored];
  if (!stored || typeof stored !== 'object' || !('entries' in stored) || !Array.isArray(stored.entries) || !stored.entries.every(valid)) throw new Error('Invalid marks');
  return stored.entries;
}

const KEPT = 20;
/** Marked and unmarked entries have separate limits: trying out edits must not push out marks of another factory. */
function recent(entries: SavedMarks[]) {
  const marked = (entry: SavedMarks) => entry.ids.length > 0 || Object.keys(entry.ranges ?? {}).length > 0;
  const kept = new Set([...entries.filter(marked).slice(-KEPT), ...entries.filter(entry => !marked(entry)).slice(-KEPT)]);
  return entries.filter(entry => kept.has(entry));
}

function restored(model: ConstructionModel, scope: string, entries: SavedMarks[]): SavedState {
  const matching = entries.filter(entry => entry.fingerprint === model.fingerprint);
  // Old entries had no factory identity and applied to this exact configuration.
  const saved = matching.find(entry => entry.scope === scope) ?? matching.find(entry => entry.scope === undefined);
  const legacy = new Set(saved?.ids);
  const groups = [...model.extraction, ...model.production, ...model.sinks].filter(g => legacy.has(g.id));
  return { ranges: markBuilt(saved?.ranges ?? {}, groups.map(g => ({ id: g.id, first: 0, count: g.count })), true), multiples: saved?.multiples ?? {} };
}

/** `model` is always the solver's model: its fingerprint names the entry, and an edited machine count must not rename it. */
export const readState = (storage: Pick<Storage, 'getItem'>, model: ConstructionModel, scope: string): SavedState => restored(model, scope, readHistory(storage));

/** Another tab may mark machines of an edit already undone here: such marks would resurface with the next edit. */
export const withoutExcess = (model: ConstructionModel, { ranges, multiples }: SavedState): SavedState => ({
  ranges: clipBuilt(ranges, Object.fromEntries(model.production.map(({ id, count }) => [id, multiples[id] ? roundUp(count, multiples[id]) : count]))), multiples });

/** Edits from two tabs can break a limit together, so the merged edit is checked, not the one on the screen. */
export const changeMultiples = (change: (current: MachineMultiples) => MachineMultiples, accepts: (next: MachineMultiples) => boolean) => (state: SavedState): SavedState => {
  const multiples = change(state.multiples);
  return accepts(multiples) ? { ...state, multiples } : state;
};

/** Applies `change` to what is stored now, so another tab's edits survive. */
export function updateState(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, model: ConstructionModel, scope: string, change: (state: SavedState) => SavedState): SavedState {
  const history = readHistory(storage);
  const state = withoutExcess(model, change(restored(model, scope, history)));
  const entries = recent([...history.filter(entry => entry.fingerprint !== model.fingerprint || (entry.scope ?? defaultScope) !== scope),
    { fingerprint: model.fingerprint, scope, ids: [], ranges: state.ranges, ...(Object.keys(state.multiples).length ? { multiples: state.multiples } : {}) }]);
  setUserItem(storage, storageKey, JSON.stringify({ entries }));
  return state;
}
