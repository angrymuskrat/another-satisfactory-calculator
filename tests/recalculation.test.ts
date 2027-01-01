import { describe, expect, it } from 'vitest';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog, ProductionVariants, Result } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createFactory, createWorld, emptyWorkspace } from '../packages/domain/worlds';
import { calculationSucceeded, recalculationDone, withoutRecalculate } from '../apps/web/src/recalculation';

const catalog = catalogJson as Catalog;
const plan = createDefaultPlan(catalog);
const report = (...statuses: Result['status'][]): ProductionVariants => ({ equivalent: false,
  variants: statuses.map((status, index) => ({ id: `v${index}`, plan, result: { status } })) as unknown as ProductionVariants['variants'] });
const solver = (patch: Partial<Parameters<typeof calculationSucceeded>[0]>) => ({ running: false, error: null, stale: false, report: report('optimal'), ...patch });

describe('метка «нужен пересчёт» снимается только удавшимся расчётом', () => {
  it('оптимальный и приближённый план — расчёт удался', () => {
    expect(calculationSucceeded(solver({}))).toBe(true);
    expect(calculationSucceeded(solver({ report: report('infeasible', 'approximate') }))).toBe(true);
  });
  it('невыполнимость, тайм-аут, ошибка, отмена, идущий и устаревший расчёт — нет', () => {
    for (const status of ['infeasible', 'unbounded', 'timeout', 'error'] as const) expect(calculationSucceeded(solver({ report: report(status) }))).toBe(false);
    expect(calculationSucceeded(solver({ error: 'Расчёт отменён.' }))).toBe(false);
    expect(calculationSucceeded(solver({ running: true }))).toBe(false);
    expect(calculationSucceeded(solver({ stale: true }))).toBe(false);
    expect(calculationSucceeded(solver({ report: null }))).toBe(false);
    expect(calculationSucceeded(solver({ report: { ...report('timeout'), workingPlans: report('approximate').variants } }))).toBe(false);
  });
  it('расчёт снимает метку, только если посчитан именно сохранённый план фабрики', () => {
    const world = createWorld(catalog, 'Мир', 'w', plan);
    const marked = { ...createFactory(plan, 'a', world), recalculate: true as const };
    const state = { factory: marked, plan: marked.plan, saved: true, solver: solver({}) };
    expect(recalculationDone(state)).toBe(true);
    expect(recalculationDone({ ...state, plan: { ...marked.plan, name: 'Правка без сохранения' } })).toBe(false);
    expect(recalculationDone({ ...state, saved: false })).toBe(false);
    expect(recalculationDone({ ...state, plan: { ...marked.plan, name: `${marked.plan.name} ` } })).toBe(true);
    expect(recalculationDone({ ...state, solver: solver({ report: report('infeasible') }) })).toBe(false);
    expect(recalculationDone({ ...state, factory: createFactory(plan, 'a', world) })).toBe(false);
    expect(recalculationDone({ ...state, factory: undefined })).toBe(false);
  });
  it('копия фабрики с меткой тоже ждёт пересчёта', () => {
    const world = createWorld(catalog, 'Мир', 'w', plan);
    const marked = { ...createFactory(plan, 'a', world), recalculate: true as const };
    expect(createFactory(marked.plan, 'copy', world, marked).recalculate).toBe(true);
    expect(createFactory(plan, 'copy', world, createFactory(plan, 'a', world))).not.toHaveProperty('recalculate');
  });
  it('метка снимается у одной фабрики; без метки пространство не меняется', () => {
    const world = createWorld(catalog, 'Мир', 'w', plan);
    const marked = { ...createFactory(plan, 'a', world), recalculate: true as const }, other = { ...createFactory(plan, 'b', world), recalculate: true as const };
    const workspace = { ...emptyWorkspace(catalog.version), worlds: [world], factories: [marked, other] };
    const cleared = withoutRecalculate(workspace, 'a');
    expect(cleared.factories[0]).not.toHaveProperty('recalculate');
    expect(cleared.factories[0].plan).toEqual(marked.plan);
    expect(cleared.factories[1]).toBe(other);
    expect(withoutRecalculate(cleared, 'a')).toBe(cleared);
    expect(withoutRecalculate(workspace, 'missing')).toBe(workspace);
  });
});
