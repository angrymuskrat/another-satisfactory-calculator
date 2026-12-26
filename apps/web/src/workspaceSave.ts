import { ZodError } from 'zod';
import { DomainError } from '../../../packages/domain/messages';
import type { Plan } from '../../../packages/domain/types';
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
    try { await io.write(io.check(next)); return; }
    catch (error) { if (retried || !(error instanceof StaleWorkspaceError)) throw error; }
    await io.reread();
  }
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
