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

it('«Дальше строим» называет компенсатор скважины, а не показывает его идентификатор', () => {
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
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, onMark: () => undefined, onShow: () => undefined }));
  expect(html.match(/<p class="board-next-name">([^<]*)/)![1]).toBe('Компенсатор скважины');
  expect(html).not.toContain('resource-well');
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
  const html = renderToStaticMarkup(createElement(ResultBoard, { catalog, plan, result, model, order, built: {}, progress, step, onMark: () => undefined, onShow: () => undefined }));
  const panel = html.match(/<div class="board-panel board-built">.*?<\/div><\/div>/s)![0];
  expect(panel).toContain('role="group"');
  const buttons = [...panel.matchAll(/<button[^>]*>/g)].map(m => m[0]);
  expect(buttons).toHaveLength(groups.length);
  for (const button of buttons) expect(button).toMatch(/aria-label="[^"]+: построено 0 из \d+, показать на схеме"/);
  expect(buttons.filter(b => b.includes('tabindex="0"'))).toHaveLength(1);
  expect(buttons.filter(b => b.includes('tabindex="-1"'))).toHaveLength(groups.length - 1);
});
