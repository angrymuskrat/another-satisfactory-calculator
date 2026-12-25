import { useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { Catalog, Plan, Result } from '../../../packages/domain/types';
import { buildConstruction, type ConstructionGroup, type ConstructionModel } from '../../../packages/domain/construction';
import { builtCount, excessMarks, type BuiltRanges } from '../../../packages/domain/constructionProgress';
import type { Message } from '../../../packages/domain/messages';
import { applyMachineMultiples, isMultiple, multipleBlock, MULTIPLE_MAX, MULTIPLE_MIN, sameMultiples, withMultiple, type MachineMultiples, type MultipleTarget } from '../../../packages/solver/machineMultiples';
import { filterScope, focusBuildFilter } from './BuildFilter';
import { format } from './controls';
import { displayClock } from './displayNumber';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

/** N shared by the forms of all blocks; outside React state, so that typing does not redraw the whole instruction. */
export function multipleField(value: string) {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: string) => { value = next; listeners.forEach(listener => listener()); },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export interface MultipleEdit {
  catalog: Catalog; plan: Plan;
  /** The solver's model and result; `shown` is the model with the current edit. */
  base: ConstructionModel; result: Result; shown: ConstructionModel; current: MachineMultiples;
  field: ReturnType<typeof multipleField>;
  onApply: (target: MultipleTarget, multiple: number | null) => void;
}
export interface EditedModel { model: ConstructionModel; result: Result; errors: Message[] }
export interface Reclocked { id: string; name: string; count: number; clock: string }

/** An edit that fails the check leaves the solver's plan in place and names the reason. */
export function editedModel(catalog: Catalog, plan: Plan, base: ConstructionModel, result: Result, multiples: MachineMultiples): EditedModel {
  if (!Object.keys(multiples).length) return { model: base, result, errors: [] };
  const edited = applyMachineMultiples(catalog, plan, result, multiples);
  if (!edited.result) return { model: base, result, errors: edited.errors };
  return { model: { ...buildConstruction(catalog, plan, edited.result), fingerprint: base.fingerprint }, result: edited.result, errors: [] };
}

const machines = (groups: ConstructionGroup[]) => groups.reduce((sum, group) => sum + group.count, 0);
const marked = (built: BuiltRanges, id: string, count: number) => builtCount(built, [{ id, first: 0, count }]);

/** Marks that survive the change on machines with a new clock, and marks dropped with the removed machines. */
export function markChanges(from: ConstructionModel, to: ConstructionModel, built: BuiltRanges) {
  const kept = to.production.flatMap(group => {
    const before = from.production.find(g => g.id === group.id)!;
    const count = marked(built, group.id, Math.min(before.count, group.count));
    return count && before.clock !== group.clock ? [{ group, count }] : [];
  });
  const removed = excessMarks(built, Object.fromEntries(to.production.map(group => [group.id, group.count])));
  return { kept, reclocked: kept.reduce((sum, entry) => sum + entry.count, 0), removed };
}

interface FormProps { edit: MultipleEdit; group: ConstructionGroup; built: BuiltRanges }
export function MultipleForm(props: FormProps) {
  const text = useT().machineMultiple;
  const block = multipleBlock(props.edit.plan, props.group);
  return block ? <p className="hint">{text.unavailable[block]}</p> : <MultipleEditor {...props} />;
}

function MultipleEditor({ edit, group, built }: FormProps) {
  const t = useT(), text = t.machineMultiple;
  const { catalog, plan, base, result, shown, current, field } = edit;
  const hintId = useId(), restoreId = useId(), input = useRef<HTMLInputElement>(null);
  const value = useSyncExternalStore(field.subscribe, field.get, field.get);
  const trimmed = value.trim();
  const multiple = /^\d+$/.test(trimmed) && isMultiple(Number(trimmed)) ? Number(trimmed) : null;
  const calculated = base.production.find(g => g.id === group.id)!.count;
  const { one, all, restoreErrors } = useMemo(() => {
    const preview = (target: MultipleTarget) => {
      if (multiple === null) return null;
      const next = withMultiple(plan, base, current, target, multiple);
      const refused = shown === base && Object.keys(current).length > 0;
      if (sameMultiples(next, current) && !refused) return null;
      const { model, errors } = editedModel(catalog, plan, base, result, next);
      return { model, errors, ...markChanges(shown, model, built) };
    };
    return { one: preview({ groupId: group.id }), all: preview({ buildingId: group.buildingId }),
      restoreErrors: calculated === group.count ? [] : editedModel(catalog, plan, base, result, withMultiple(plan, base, current, { groupId: group.id }, null)).errors };
  }, [catalog, plan, base, result, shown, current, built, multiple, calculated, group.id, group.buildingId, group.count]);
  const sameBuilding = shown.production.filter(g => g.buildingId === group.buildingId);
  const editable = sameBuilding.filter(g => !multipleBlock(plan, g)), skipped = sameBuilding.length - editable.length;
  const restoreRemoves = calculated === group.count ? 0 : excessMarks(built, { [group.id]: calculated });
  const building = gameName('building', group.buildingId, catalog.buildings.find(b => b.id === group.buildingId)?.name ?? group.buildingId);
  const target = one && !one.errors.length ? one.model.production.find(g => g.id === group.id)! : null;
  const clock = (value: number) => displayClock(value, plan.settings.clock);
  // The pressed button disables itself, and under a filter the whole block may leave the list: both would drop the keyboard focus.
  const apply = (to: MultipleTarget, multiple: number | null) => {
    const own = input.current, scope = filterScope(own);
    flushSync(() => edit.onApply(to, multiple));
    if (own?.isConnected) own.focus(); else focusBuildFilter(scope);
  };
  const reasons = (errors: Message[]) => errors.map(error => renderMessage(error, t)).join(' ');
  return <div className="machine-multiple-form" role="group" aria-label={`${text.title}: ${renderMessage(group.name, t)}`}>
    <label><span>{text.field}</span><span className="number-field"><input ref={input} type="text" inputMode="numeric" value={value} aria-invalid={multiple === null} aria-describedby={hintId} onChange={event => field.set(event.target.value)} /></span></label>
    <div id={hintId} role="status">
      {multiple === null ? <p className="is-refused">{text.range(MULTIPLE_MIN, MULTIPLE_MAX)}</p>
        : target ? <>
          <p>{text.change(group.count, target.count, clock(group.clock), clock(target.clock), format(group.averagePower), format(target.averagePower))}</p>
          {target.activeDuty < 1 - 1e-6 && <p>{text.idle(clock(target.clock), format(target.activeDuty * 100))}</p>}
          {!!one!.reclocked && <p className="is-warning">{text.builtReclocked(one!.reclocked, clock(target.clock))}</p>}
          {!!one!.removed && <p className="is-warning">{text.marksRemoved(one!.removed)}</p>}
        </> : one ? <p className="is-refused">{text.refused(reasons(one.errors))}</p>
          : <p>{text.already(multiple)}</p>}
      {all && editable.length > 1 && (all.errors.length ? <p className="is-refused">{text.refusedAll(reasons(all.errors))}</p>
        : <p>{text.changeAll(machines(editable), machines(all.model.production.filter(g => editable.some(e => e.id === g.id))))}{!!all.reclocked && ` ${text.builtReclockedAll(all.reclocked)}`}{!!all.removed && ` ${text.marksRemoved(all.removed)}`}</p>)}
      {!!skipped && <p>{text.skippedLines(skipped)}</p>}
      {restoreErrors.length ? <p id={restoreId} className="is-refused">{text.restoreRefused(reasons(restoreErrors))}</p>
        : !!restoreRemoves && <p id={restoreId} className="is-warning">{text.restoreRemoves(restoreRemoves)}</p>}
    </div>
    <div className="machine-multiple-actions">
      <button type="button" className="secondary-button" disabled={!one || !!one.errors.length} onClick={() => apply({ groupId: group.id }, multiple)}>{text.onlyThis}</button>
      <button type="button" className="secondary-button" disabled={!all || !!all.errors.length} onClick={() => apply({ buildingId: group.buildingId }, multiple)}>{text.all(Object.hasOwn(text.allOf, group.buildingId) ? text.allOf[group.buildingId] : text.allOther(building), editable.length)}</button>
      {calculated !== group.count && <button type="button" className="text-button" disabled={!!restoreErrors.length} aria-describedby={restoreRemoves || restoreErrors.length ? restoreId : undefined} onClick={() => apply({ groupId: group.id }, null)}>{text.restore(calculated)}</button>}
    </div>
  </div>;
}

export function MachineMultiple({ edit, group, built }: { edit: MultipleEdit; group: ConstructionGroup; built: BuiltRanges }) {
  const text = useT().machineMultiple;
  const [open, setOpen] = useState(false);
  const multiple = edit.shown === edit.base ? undefined : edit.current[group.id];
  return <details className="machine-multiple full-width" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{text.title}{multiple !== undefined && <>{' '}<span className="machine-multiple-set">{text.applied(multiple)}</span></>}</summary>
    {open && <MultipleForm edit={edit} group={group} built={built} />}
  </details>;
}

export function MultipleNotice({ base, shown, current, errors, reclocked, removed = 0, onReset }: {
  base: ConstructionModel; shown: ConstructionModel; current: MachineMultiples; errors: Message[]; reclocked: Reclocked[]; removed?: number; onReset: () => void;
}) {
  const t = useT(), text = t.machineMultiple;
  const region = useRef<HTMLDivElement>(null);
  const [wasReset, setWasReset] = useState(false);
  const reset = () => { onReset(); setWasReset(true); region.current?.focus(); };
  const edited = Object.keys(current).length > 0;
  const changed = base.production.filter(group => shown.production.find(g => g.id === group.id)!.count !== group.count);
  const after = shown.production.filter(group => changed.some(g => g.id === group.id));
  return <div className="machine-multiple-notice" ref={region} tabIndex={-1}>
    {!!errors.length && <div className="alert error" role="alert"><p>{text.broken(errors.map(error => renderMessage(error, t)).join(' '))}{!!removed && ` ${text.resetRemoves(removed)}`}</p><button type="button" className="secondary-button" onClick={reset}>{text.discard}</button></div>}
    <div role="status">{!errors.length && (edited || wasReset || !!reclocked.length) && <div className="alert warning">
      <div><p>{edited ? text.edited(changed.length, machines(changed), machines(after)) : text.restored}</p>
        {!!reclocked.length && <><p>{text.reclockedTitle}</p><ul>{reclocked.map(entry => <li key={entry.id}>{text.reclocked(entry.name, entry.count, entry.clock)}</li>)}</ul></>}
        {!!removed && <p>{text.resetRemoves(removed)}</p>}
      </div>
      {edited && <button type="button" className="secondary-button" onClick={reset}>{text.reset}</button>}
    </div>}</div>
  </div>;
}
