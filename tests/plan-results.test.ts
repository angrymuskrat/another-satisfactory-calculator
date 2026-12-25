import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHighs as loadHighs } from '../packages/solver/highs';
import { solveVariants } from '../packages/solver/variants';
import { attachSupplyDiagnosis } from '../packages/solver/diagnoseSupply';
import { attachResidueDiagnosis } from '../packages/solver/diagnoseResidues';
import { createDefaultPlan } from '../packages/domain/defaults';
import { hasSolution, type Catalog, type Plan, type ProductionVariants } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { PlanResults } from '../apps/web/src/PlanResults';
import { AlternatesProvider } from '../apps/web/src/AlternatesProvider';
import { readCachedReport, writeCachedReport } from '../apps/web/src/reportCache';
import type { useSolver } from '../apps/web/src/useSolver';

let highs: Awaited<ReturnType<typeof loadHighs>>;
beforeAll(async () => { highs = await loadHighs(); });
const catalog = gameCatalog as unknown as Catalog;

function fuelFromOil(allowSink: boolean): Plan {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'fuel', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 300, count: 1, purity: 1, minerId: 'oil-pump', clock: 100 }];
  plan.settings.allowSink = allowSink;
  return plan;
}

function calculate(plan: Plan): ProductionVariants {
  const report = solveVariants(catalog, plan, highs, performance.now() + 20000);
  attachSupplyDiagnosis(catalog, plan, highs, report);
  attachResidueDiagnosis(catalog, plan, highs, report);
  return report;
}

function render(plan: Plan, report = calculate(plan), edited?: Plan) {
  const first = report.variants[0], selected = hasSolution(first.result) ? first : null;
  const solver = {
    report, pending: [], selected, baseline: null, choosing: !selected, stale: !!edited, solvedPlan: plan, running: false, answered: true, accepted: false,
    error: null, startedAt: 0, result: first.result,
    calculate: () => undefined, choose: () => null, preview: () => undefined, showChoices: () => undefined,
  } as unknown as ReturnType<typeof useSolver>;
  return { html: renderToStaticMarkup(createElement(AlternatesProvider, { catalog, solver, scope: '', children: createElement(PlanResults, { catalog, plan: edited ?? plan, setPlan: () => undefined, solver, constructionScope: 'test' }) })), output: first.result.products[0]?.rate };
}

describe('экран результата при остатке без назначения', () => {
  it('при нулевом выпуске сначала показывает, что мешает выпуску, а затем пустой результат', () => {
    const { html, output } = render(fuelFromOil(false));
    expect(output).toBe(0);
    const blocks = html.indexOf('Что мешает выпуску?'), empty = html.indexOf('В этом плане выпуск нулевой');
    expect(empty).toBeGreaterThan(-1);
    expect(blocks).toBeGreaterThan(-1);
    expect(blocks).toBeLessThan(empty);
  }, 60000);

  it('при положительном выпуске назначение остатка остаётся под результатом', () => {
    const { html, output } = render(fuelFromOil(true));
    expect(output).toBeCloseTo(200, 6);
    const residue = html.indexOf('Назначение побочных продуктов'), title = html.indexOf('variant-title');
    expect(title).toBeGreaterThan(-1);
    if (residue > -1) expect(residue).toBeGreaterThan(title);
  }, 60000);

  it('единственный остаток называет строкой с потоком, в том числе после восстановления отчёта из кеша', async () => {
    const plan = fuelFromOil(false), report = calculate(plan);
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const identity = { scope: 'guest', planJson: JSON.stringify(plan), catalogVersion: catalog.version, solverBuild: 'build' };
    await writeCachedReport(storage, { ...identity, report, savedAt: '2026-12-19T10:00:00Z' });
    const cached = await readCachedReport(storage, identity);
    if (cached.kind !== 'hit') throw new Error(cached.kind);
    for (const shown of [report, cached.report]) {
      const { html } = render(plan, shown);
      expect(html).toContain('Остаётся без назначения: Полимерная смола 150 шт/мин');
      expect(html).not.toContain('Побочный продукт<select');
    }
  }, 60000);

  it('несколько остатков оставляет списком без посторонних предметов, а дробный поток округляет до трёх знаков', () => {
    const plan = fuelFromOil(false), report = calculate(plan);
    const options = (blockedResidues: ProductionVariants['blockedResidues']) => [...render(plan, { ...report, blockedResidues }).html
      .matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
    expect(options([{ itemId: 'polymer-resin', rate: 30 }, { itemId: 'heavy-oil-residue', rate: 10 }])).toEqual(['polymer-resin', 'heavy-oil-residue']);
    expect(render(plan, { ...report, blockedResidues: [{ itemId: 'polymer-resin', rate: 100 / 3 }] }).html).toContain('Полимерная смола 33,333 шт/мин');
  }, 60000);

  it('отчёт без списка остатков или с пустым списком показывает прежний выбор', () => {
    const plan = fuelFromOil(false), { blockedResidues, ...old } = calculate(plan);
    expect(blockedResidues).toHaveLength(1);
    for (const report of [old, { ...old, blockedResidues: [] }]) {
      const { html } = render(plan, report);
      expect(html).toContain('Побочный продукт<select');
      expect(html).toContain('<option value="polymer-resin"');
      expect(html).toContain('<option value="crude-oil"');
      expect(html).not.toContain('Остаётся без назначения');
    }
  }, 60000);
});

describe('план изменён после расчёта', () => {
  const ironPlates = () => {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.targets = [{ itemId: 'iron-plate', rate: 20, weight: 1, scale: 1 }];
    plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 240, count: 1, purity: 1, minerId: 'miner-mk2', clock: 100 }];
    return plan;
  };
  const edit = (plan: Plan, change: (plan: Plan) => void) => { const next = structuredClone(plan); change(next); return next; };
  const textOf = (html: string) => html.replace(/<[^>]+>/g, '').replaceAll('&nbsp;', ' ');
  const button = (html: string, name: string) => html.match(new RegExp('<button[^>]*>(?:<svg.*?</svg>)?' + name))?.[0];

  it('прежний отчёт остаётся на месте под плашкой, предел источника — из рассчитанного плана', () => {
    const plan = ironPlates(), report = calculate(plan);
    const { html } = render(plan, report, edit(plan, p => { p.sources[0].limit = 300; }));
    expect(textOf(html)).toContain('План рассчитан для прежних настроек. Изменено: источник «Железная руда» 240 → 300. Числа ниже — до правки.');
    expect(button(html, 'Пересчитать')).toBeDefined();
    expect(html.indexOf('План рассчитан для прежних настроек')).toBeLessThan(html.indexOf('Табло результата'));
    for (const title of ['Построить', 'Загрузка источников', 'Этапы производства']) expect(html).toContain(title);
    expect(html).toContain('/ 240');
    expect(html).not.toContain('/ 300');
    expect(html).toContain('class="status-badge stale"');
    expect(html).not.toContain('class="status-badge optimal"');
    expect(html).not.toContain('class="status-badge approximate"');
  }, 60000);

  it('без правки плашки нет', () => {
    const { html } = render(ironPlates());
    expect(html).not.toContain('прежних настроек');
    expect(button(html, 'Пересчитать')).toBeUndefined();
  }, 60000);

  it('больше трёх изменений сокращаются, а ненайденные не выдумываются', () => {
    const plan = ironPlates(), report = calculate(plan);
    const many = render(plan, report, edit(plan, p => { p.sources[0].limit = 300; p.targets[0].rate = 30; p.settings.beltId = 'belt5'; p.settings.clock = 150; p.name = 'Другой'; }));
    expect(textOf(many.html)).toContain('240 → 300, цель «Железная пластина» 20 → 30, Конвейерная лента ур. 3 → Конвейерная лента ур. 5 и ещё 2. Числа ниже — до правки.');
    const none = render(plan, report, edit(plan, p => { p.settings.enabledRecipeIds.reverse(); }));
    expect(textOf(none.html)).toContain('План рассчитан для прежних настроек. Числа ниже — до правки.');
    expect(none.html).not.toContain('Изменено:');
  }, 60000);

  it('принять вариант по старому расчёту нельзя, а проверка альтернатив ждёт пересчёта', () => {
    const plan = ironPlates(), report = calculate(plan);
    const fresh = render(plan, report).html, stale = render(plan, report, edit(plan, p => { p.sources[0].limit = 300; })).html;
    expect(button(fresh, 'Принять вариант')).not.toContain('disabled');
    expect(button(stale, 'Принять вариант')).toContain('disabled');
    expect(fresh).toContain('Проверка альтернатив начнётся сама');
    expect(fresh).not.toContain('После пересчёта альтернативы');
    expect(stale).toContain('После пересчёта альтернативы проверятся заново');
    expect(stale).not.toContain('Проверка альтернатив начнётся сама');
  }, 60000);

  it('помощь с побочными продуктами и ссылки на неё скрыты', () => {
    const plan = fuelFromOil(false);
    plan.exports = [{ itemId: 'polymer-resin', limit: 1000, name: 'Склад' }];
    const report = calculate(plan);
    const fresh = render(plan, report).html, stale = render(plan, report, edit(plan, p => { p.sources[0].limit = 100; })).html;
    expect(fresh).toContain('href="#residue-polymer-resin"');
    expect(fresh).toContain('id="residue-polymer-resin"');
    expect(stale).toContain('Отгрузки');
    expect(stale).not.toContain('residue-polymer-resin');
  }, 60000);

  it('невыполнимый расчёт остаётся невыполнимым, а не «рассчитанным планом»', () => {
    const plan = ironPlates();
    plan.sources[0].limit = 1;
    const report = calculate(plan);
    expect(report.variants[0].result.status).toBe('infeasible');
    const { html } = render(plan, report, edit(plan, p => { p.sources[0].limit = 300; }));
    expect(textOf(html)).toContain('Расчёт выполнен для прежних настроек. Изменено: источник «Железная руда» 1 → 300. Результат ниже — до правки.');
    expect(html).toContain('Заказ невыполним');
    expect([...html.matchAll(/role="status"[^>]*>([^<]*)/g)].filter(m => m[1].includes('Требуется пересчёт'))).toHaveLength(1);
    expect(html).not.toContain('План рассчитан');
  }, 60000);

  it('правка, включившая обзор Парето, не превращает прежний отчёт в обзор', () => {
    const plan = ironPlates(), report = calculate(plan);
    const { html } = render(plan, report, edit(plan, p => { p.settings.pareto = true; }));
    expect(html).not.toContain('Приближённый обзор Парето');
    expect(html).toContain('Табло результата');
  }, 60000);
});

describe('разделы результата', () => {
  const ironPlates = () => {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.targets = [{ itemId: 'iron-plate', rate: 20, weight: 1, scale: 1 }];
    plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 240, count: 1, purity: 1, minerId: 'miner-mk2', clock: 100 }];
    return plan;
  };
  const block = (html: string, open: string) => html.match(new RegExp('<details class="' + open + '"[\\s\\S]*?</details>'))?.[0] ?? '';

  it('«О модели» стоит внутри «Диагностики», отдельного раскрытия на экране нет', () => {
    const { html } = render(ironPlates());
    const note = 'Стационарная модель средних потоков установившегося режима';
    expect(block(html, 'diagnostics')).toContain(note);
    expect(html.split(note)).toHaveLength(2);
  }, 60000);

  it('постоянное пояснение о линиях лежит в справке, а не в тексте раздела', () => {
    const { html } = render(ironPlates());
    const hint = 'Число линий — для суммарного потока через границу фабрики';
    expect(html.split(hint)).toHaveLength(2);
    const help = html.match(/<div class="field-help-body">[\s\S]*?<\/div>/g)?.find(part => part.includes(hint));
    expect(help).toBeDefined();
  }, 60000);
});

it('пока «Компактный» не решён, карточка сырья не сравнивается с ним', () => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.settings.enabledRecipeIds = ['iron-ingot'];
  plan.targets = [{ itemId: 'iron-ingot', rate: 30, scale: 1, weight: 1 }];
  plan.sources = [{ id: 'ore', itemId: 'iron-ore', kind: 'flow', limit: 120, count: 1, purity: 1, clock: 100, minerId: '' }];
  const partials: { report: ProductionVariants; pending: string[] }[] = [];
  solveVariants(catalog, plan, highs, performance.now() + 20000, (report, pending) => { partials.push({ report, pending }); });
  expect(partials[0].pending[0]).toBe('maximum');
  const { html } = render(plan, partials[0].report);
  expect(html).toContain('Экономия редкого сырья');
  expect(html).not.toContain('к максимальному варианту');
}, 60000);
