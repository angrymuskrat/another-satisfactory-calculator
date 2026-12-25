import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildConstruction } from '../packages/domain/construction';
import { constructionDependencies, nextBuildStep } from '../packages/domain/constructionProgress';
import { createDefaultPlan } from '../packages/domain/defaults';
import { plainText } from '../packages/domain/messages';
import { buildSchematic } from '../packages/domain/schematic';
import type { Catalog, Result } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';
import { buildOrder, ResultBoard } from '../apps/web/src/ResultBoard';

const catalog = gameCatalog as unknown as Catalog;

it('«Дальше строим» называет нагнетатель скважины, а не показывает его идентификатор', () => {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'water', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 10 }];
  const result: Result = { status: 'optimal', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: null, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, view: 'review', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  expect(html.match(/<p class="board-next-name">([^<]*)/)![1]).toBe('Нагнетатель давления скважины');
  let withoutIconPaths = html;
  for (const id of ['resource-well-pressurizer', 'resource-well-extractor']) {
    const src = `src="/icons/${id}.png"`;
    expect(html).toContain(src);
    withoutIconPaths = withoutIconPaths.replaceAll(src, '');
  }
  expect(withoutIconPaths).not.toContain('resource-well');
});

it('«Построено» — группа с кнопкой на каждую группу зданий, одна в порядке Tab', () => {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'water', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 10 }];
  const result: Result = { status: 'optimal', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: null, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const groups = order.filter(e => e.group);
  expect(groups.length).toBeGreaterThan(0);
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, view: 'review', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  expect(html).toContain('role="group" aria-labelledby');
  const buttons = [...html.matchAll(/<button[^>]*aria-label="[^"]+: построено 0 из \d+, показать на схеме"[^>]*>/g)].map(m => m[0]);
  expect(buttons).toHaveLength(groups.length);
  expect(buttons.filter(b => b.includes('tabindex="0"'))).toHaveLength(1);
  expect(buttons.filter(b => b.includes('tabindex="-1"'))).toHaveLength(groups.length - 1);
});

it('«Стройка»: строка состояния называет отклонения словами, под ней «Построено», «Дальше строим», «Завод по типам»; панели проверки внутри строки', () => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'water', rate: 20, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: 5, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 10 }];
  const result: Result = { status: 'optimal', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: 5, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result: { ...result, surplus: [{ itemId: 'water', rate: 1 }] }, model, order, built: {}, progress, step, view: 'build', variantTitle: 'Вариант А', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  const summary = html.match(/<summary>(.*?)<\/summary>/)![1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(summary).toContain('Вариант А');
  expect(summary).toContain('не хватает: Вода 10');
  expect(summary).toContain('сырьё выше лимита: Вода');
  expect(summary).toContain('избыток: Вода 1');
  expect(html).toContain('class="plan-status-item is-short"');
  const position = (marker: string) => html.indexOf(marker);
  expect(position('class="plan-status"')).toBeLessThan(position('board-built'));
  expect(position('board-built')).toBeLessThan(position('board-next'));
  expect(position('board-next')).toBeLessThan(position('board-types'));
  for (const panel of ['board-goal', 'board-energy', 'board-raw']) expect(position(panel), panel).toBeGreaterThan(position('plan-status-body'));
  expect(position('board-built')).toBeGreaterThan(position('</details>'));
});

it('«Стройка» для партии: время партии и остановившийся предмет словами, без сравнения с целями', () => {
  const plan = createDefaultPlan(catalog);
  plan.mode = 'target';
  plan.targets = [{ itemId: 'water', rate: 500, weight: 1, scale: 1 }];
  plan.batch = { minutes: 30, items: [{ itemId: 'water', required: 100, stock: 40 }, { itemId: 'wire', required: 10, stock: 0 }] };
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 4 }];
  const result: Result = { status: 'optimal', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 4, limit: null, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, view: 'build', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  const summary = html.match(/<summary>(.*?)<\/summary>/)![1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  expect(summary).toContain('партия: 15 мин');
  expect(summary).toContain('нет выпуска: Проволока');
  expect(summary).not.toContain('не хватает');
  expect(summary).not.toContain('выпуск по заказу');
  expect(summary).toContain(' · ');
});

it('«Стройка»: обычный статус «оптимально» — обычный текст, без класса статуса', () => {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'water', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 10 }];
  const result: Result = { status: 'optimal', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: null, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, view: 'build', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  expect(html.match(/<summary>(.*?)<\/summary>/)![1]).not.toMatch(/is-(met|warn|short)/);
});

it('«Стройка»: неоптимальный статус решателя назван словами и сохраняет класс статуса', () => {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'water', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 10 }];
  const result: Result = { status: 'timeout', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: null, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, view: 'build', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  const summary = html.match(/<summary>(.*?)<\/summary>/)![1];
  expect(summary.match(/<span class="plan-status-item is-warn">([^<]*)<\/span>/)?.[1]).toBe('Время расчёта истекло');
});

it('заголовки «Цель», «Энергия» и «Сырьё» остаются заголовками и названы как кнопки раздела', () => {
  const plan = createDefaultPlan(catalog);
  plan.targets = [{ itemId: 'water', rate: 10, weight: 1, scale: 1 }];
  plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 1, count: 2 }] } }];
  const products = [{ itemId: 'water', rate: 10 }];
  const result: Result = { status: 'optimal', message: plainText(''), products, steps: [],
    resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: null, power: 150 }], surplus: [],
    power: 150, productionPower: 0, extractionPower: 150, sinkPower: 0, installedPower: 150, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 };
  const model = buildConstruction(catalog, plan, result);
  const graph = buildSchematic(catalog, model, { products }, 'configurations');
  const order = buildOrder(model, graph), progress = constructionDependencies(graph), step = nextBuildStep(order, progress, {});
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, view: 'review', onMark: () => undefined, onShow: () => undefined, onOpenSection: () => undefined }));
  const headings = [...html.matchAll(/<h3><button type="button" aria-label="([^"]+)">([^<]+)<\/button><\/h3>/g)].map(m => [m[2], m[1]]);
  expect(headings).toEqual([['Цель', 'Цель: открыть раздел'], ['Энергия', 'Энергия: открыть раздел'], ['Сырьё', 'Сырьё: открыть раздел']]);
});
