import type { Plan } from '../../../packages/domain/types';
import type { Factory } from '../../../packages/domain/worlds';

export type SaveOutcome =
  | { kind: 'saved'; at: string }
  /** `remote: null` — фабрику удалили; `at` — когда записана чужая версия, если это известно. */
  | { kind: 'conflict'; remote: Factory | null; at?: string | null }
  | { kind: 'invalid' | 'failed'; error: unknown };
export type SaveState =
  | { kind: 'saved'; at: string | null } | { kind: 'saving' }
  | { kind: 'failed' | 'invalid'; error: unknown; lastSavedAt: string | null }
  | { kind: 'conflict'; remote: Factory | null; at?: string | null };

export const AUTOSAVE_DELAY = 1500, AUTOSAVE_MAX_WAIT = 10_000;

export function createFactoryAutosave({ save, onState, savedAt }: {
  save: (plan: Plan) => Promise<SaveOutcome>; onState: (state: SaveState) => void; savedAt: string | null;
}) {
  let state: SaveState = { kind: 'saved', at: savedAt };
  let lastSavedAt = savedAt;
  let pending: Plan | null = null;
  let inFlight: Promise<void> | null = null;
  let dueAfterFlight = false;
  let disposed = false;
  let pause: ReturnType<typeof setTimeout> | undefined, limit: ReturnType<typeof setTimeout> | undefined;

  const show = (next: SaveState) => {
    if (disposed || next.kind === 'saving' && state.kind === 'saving') return;
    state = next;
    onState(next);
  };
  const clearTimers = () => { clearTimeout(pause); clearTimeout(limit); pause = limit = undefined; };
  const due = () => {
    clearTimers();
    if (inFlight) dueAfterFlight = true;
    else void send();
  };

  function send(): Promise<void> {
    clearTimers();
    const plan = pending!;
    pending = null; dueAfterFlight = false;
    show({ kind: 'saving' });
    const flight = attempt(plan).then(outcome => {
      inFlight = null;
      if (outcome.kind === 'saved') lastSavedAt = outcome.at;
      if (outcome.kind === 'conflict') { clearTimers(); pending = null; show(outcome); return; }
      if (pending) { if (dueAfterFlight && !disposed) void send(); return; }
      if (outcome.kind === 'saved') { show(outcome); return; }
      pending = plan;
      show({ ...outcome, lastSavedAt });
    });
    inFlight = flight;
    return flight;
  }
  async function attempt(plan: Plan): Promise<SaveOutcome> {
    try { return await save(plan); } catch (error) { return { kind: 'failed', error }; }
  }

  async function flush(): Promise<SaveState> {
    while (!disposed && state.kind !== 'conflict' && (inFlight || pending)) {
      await (inFlight ?? send());
      if (state.kind === 'failed' || state.kind === 'invalid') break;
    }
    return state;
  }

  return {
    change(plan: Plan): void {
      if (disposed || state.kind === 'conflict') return;
      pending = plan;
      show({ kind: 'saving' });
      clearTimeout(pause);
      pause = setTimeout(due, AUTOSAVE_DELAY);
      limit ??= setTimeout(due, AUTOSAVE_MAX_WAIT);
    },
    flush,
    /** Неудавшийся план остаётся ожидающим, поэтому повтор — та же немедленная запись. */
    retry: flush,
    dispose(): void { disposed = true; clearTimers(); },
  };
}
