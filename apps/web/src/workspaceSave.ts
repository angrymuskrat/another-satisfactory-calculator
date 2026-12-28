import { ZodError } from 'zod';
import { DomainError } from '../../../packages/domain/messages';
import type { Plan } from '../../../packages/domain/types';
import { diffWorkspace, sameRecord, type RecordRevisions, type RecordTimes, type WorkspaceChanges } from '../../../packages/domain/workspaceChanges';
import { snapshotWorld, type Factory, type Workspace } from '../../../packages/domain/worlds';
import type { SaveOutcome } from './factoryAutosave';
import type { Messages } from './i18n';
import { LocalizedError } from './i18n/localized';
import { StaleWorkspaceError } from './planStorage';
import { canonicalJson } from './reportCache';

export class ApiError extends LocalizedError {
  constructor(readonly status: number, readonly code: string | undefined, render: (t: Messages) => string) { super(render); }
}

/** Снимок мира не сравнивается: он меняется правкой мира, а не фабрики. */
export function samePlan(a: Plan, b: Plan): boolean {
  return canonicalJson({ ...a, world: undefined }) === canonicalJson({ ...b, world: undefined });
}

/**
 * `base` — фабрика, от которой начата правка; её хранит вызывающий, а не хранилище.
 * `sent` — наши планы, отправленные раньше, но не подтверждённые: запись могла пройти, а ответ — потеряться.
 */
export function rebaseFactory(latest: Workspace, base: Factory, mine: Factory, sent: Plan[] = []):
  | { kind: 'apply'; workspace: Workspace } | { kind: 'done' } | { kind: 'conflict'; remote: Factory | null } {
  const named = (plan: Plan): Plan => ({ ...plan, name: plan.name.trim() || base.name });
  const current = latest.factories.find(f => f.id === base.id);
  if (!current) return { kind: 'conflict', remote: null };
  const plan = named(mine.plan);
  const ours = [base.plan, ...sent.map(named)];
  if (current.worldId !== base.worldId) return { kind: 'conflict', remote: current };
  if (samePlan(current.plan, plan)) return { kind: 'done' };
  if (!ours.some(known => samePlan(current.plan, known))) return { kind: 'conflict', remote: current };
  const world = latest.worlds.find(w => w.id === current.worldId);
  const { world: _stale, ...own } = plan;
  const next: Factory = { ...current, name: plan.name, plan: { ...own, ...(world && { world: snapshotWorld(world) }) } };
  return { kind: 'apply', workspace: { ...latest, factories: latest.factories.map(f => f.id === next.id ? next : f) } };
}

export function createQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return task => {
    const result = last.then(task, task);
    last = result.catch(() => undefined);
    return result;
  };
}

export interface WorkspaceIo {
  latest(): Workspace;
  /** Перечитывает хранилище, не сбрасывая экран; после него `latest` отдаёт свежую версию. */
  reread(): Promise<void>;
  check(next: Workspace): Workspace;
  /** Бросает `StaleWorkspaceError`, если хранилище уже новее `latest`. */
  write(checked: Workspace): Promise<void>;
}

/** `change` вызывается заново для перечитанной версии; `null` — записывать нечего. */
export async function writeOverLatest(io: WorkspaceIo, change: (current: Workspace) => Workspace | null): Promise<void> {
  for (let retried = false; ; retried = true) {
    const next = change(io.latest());
    if (!next) return;
    let checked;
    try { checked = io.check(next); }
    catch (error) {
      // Проверка смотрит и на чужие записи, а их копия здесь могла устареть: отказ верен только для свежей.
      if (retried) throw error;
      await io.reread().catch(() => { throw error; });
      continue;
    }
    try { await io.write(checked); return; }
    catch (error) { if (retried || !(error instanceof StaleWorkspaceError)) throw error; }
    await io.reread();
  }
}

export interface StoredRecords { workspace: Workspace; revisions: RecordRevisions; savedAt: RecordTimes }
export interface RecordsApi {
  read(): Promise<StoredRecords>;
  /** Отвечает только изменёнными записями; конфликт записи — `StaleWorkspaceError`. */
  write(changes: WorkspaceChanges): Promise<Pick<StoredRecords, 'revisions' | 'savedAt'>>;
}
const merged = <T>(records: { id: string }[], known: Record<string, T>, fresh: Record<string, T>): Record<string, T> =>
  Object.fromEntries(records.map(({ id }) => [id, id in fresh ? fresh[id]! : known[id]!]));

/** `written` — время записей, которые только что записал этот клиент. */
export function recordsIo(api: RecordsApi, state: { get(): StoredRecords; set(next: StoredRecords, written?: RecordTimes): void }, check: (next: Workspace) => Workspace): WorkspaceIo {
  return {
    latest: () => state.get().workspace,
    reread: async () => state.set(await api.read()),
    check,
    write: async checked => {
      const current = state.get();
      const changes = diffWorkspace(current.workspace, checked, current.revisions);
      if (!changes.worlds.length && !changes.factories.length && !changes.removedWorlds.length && !changes.removedFactories.length && changes.locale === undefined) return;
      let answer;
      try { answer = await api.write(changes); }
      catch (error) {
        if (!(error instanceof ApiError) || error.status !== 400) throw error;
        // Сервер проверяет набор вместе с чужими записями: отказ мог вызвать их свежий вид, которого здесь ещё нет.
        const fresh = await api.read();
        if (sameRecord(fresh.revisions, current.revisions)) throw error;
        throw new StaleWorkspaceError(m => m.useWorldWorkspace.saveFailed);
      }
      state.set({ workspace: checked,
        revisions: { worlds: merged(checked.worlds, current.revisions.worlds, answer.revisions.worlds), factories: merged(checked.factories, current.revisions.factories, answer.revisions.factories) },
        savedAt: { worlds: merged(checked.worlds, current.savedAt.worlds, answer.savedAt.worlds), factories: merged(checked.factories, current.savedAt.factories, answer.savedAt.factories) } }, answer.savedAt);
    },
  };
}

/** `own` — время последних собственных записей: запись мира переписывает снимки его фабрик, и её время не говорит о чужой правке. */
export function foreignSavedAt(savedAt: RecordTimes, own: Record<string, string | null>, factoryId: string): string | null {
  const at = savedAt.factories[factoryId] ?? null;
  return at !== null && own[factoryId] === at ? null : at;
}

/** Нечитаемый или неполный ключ времени не ошибка: времени просто нет. */
export function parseGuestTimes(raw: string | null): RecordTimes {
  const times = (value: unknown) => Object.fromEntries(Object.entries(value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {})
    .filter(([, at]) => typeof at === 'string' && !Number.isNaN(Date.parse(at)))) as Record<string, string>;
  try {
    const stored: unknown = JSON.parse(raw ?? '');
    const { worlds, factories } = (stored !== null && typeof stored === 'object' ? stored : {}) as Partial<RecordTimes>;
    return { worlds: times(worlds), factories: times(factories) };
  } catch { return { worlds: {}, factories: {} }; }
}

/** У гостя время записей хранится отдельно от пространства: формат `ficsit-workspace-v1` не меняется. */
export function guestTimesAfter(times: RecordTimes, before: Workspace, after: Workspace, now: string): RecordTimes {
  const changes = diffWorkspace(before, after, { worlds: {}, factories: {} });
  const list = (records: { id: string }[], known: Record<string, string | null>, changed: string[]) =>
    Object.fromEntries(records.map(({ id }) => [id, changed.includes(id) ? now : known[id] ?? null]));
  return { worlds: list(after.worlds, times.worlds, changes.worlds.map(c => c.world.id)), factories: list(after.factories, times.factories, changes.factories.map(c => c.factory.id)) };
}

export type FactorySaveOutcome = Exclude<SaveOutcome, { kind: 'saved' }> | { kind: 'saved'; at: string; factory: Factory };

const rejected = (error: unknown) => error instanceof DomainError || error instanceof ZodError
  || error instanceof ApiError && (error.status === 400 || error.status === 413);

/** `onSend` — перед самой отправкой, с фабрикой, поверх которой пишется план: до неё в хранилище ничего уйти не могло. */
export async function saveFactoryOver(io: WorkspaceIo, base: Factory, mine: Factory, sent?: Plan[], onSend?: (over: Factory) => void): Promise<FactorySaveOutcome> {
  let conflict: { remote: Factory | null } | null = null;
  try {
    // Прошла ли прежняя отправка, известно только хранилищу: по устаревшей `latest` отмена правки выглядела бы уже сохранённой.
    if (sent?.some(plan => !samePlan(plan, mine.plan))) await io.reread();
    const saved = () => io.latest().factories.find(f => f.id === base.id)!;
    await writeOverLatest({ ...io, write: checked => { onSend?.(saved()); return io.write(checked); } }, latest => {
      const result = rebaseFactory(latest, base, mine, sent);
      if (result.kind === 'conflict') conflict = result;
      return result.kind === 'apply' ? result.workspace : null;
    });
  } catch (error) { return { kind: rejected(error) ? 'invalid' : 'failed', error }; }
  if (conflict) return { kind: 'conflict', remote: (conflict as { remote: Factory | null }).remote };
  return { kind: 'saved', at: new Date().toISOString(), factory: io.latest().factories.find(f => f.id === base.id)! };
}
