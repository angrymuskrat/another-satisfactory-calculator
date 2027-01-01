import { beforeAll, describe, expect, it } from 'vitest';
import catalogData from '../packages/game-data/catalog.json';
import { createDefaultPlan } from '../packages/domain/defaults';
import { DomainError, errorString, messageOf, msg, plainText, type Message, type MessageCode } from '../packages/domain/messages';
import { parsePlan } from '../packages/domain/validation';
import { parseCatalogPlan } from '../packages/domain/worldPlanValidation';
import { createFactory, createWorld, emptyWorkspace, parseWorkspace, snapshotWorld } from '../packages/domain/worlds';
import { sharedQuotaExcess } from '../packages/domain/factoryWorld';
import { exportRecipeSettings, parseRecipeSettings } from '../packages/domain/recipeSettingsFile';
import { effectivePlan } from '../packages/domain/availability';
import { productionConfigurations } from '../packages/domain/production';
import { sourceCapacity } from '../packages/domain/sourceCapacity';
import { validateBeltNetwork } from '../packages/domain/beltNetwork';
import { DistributionSearch, validateDistribution } from '../packages/domain/beltRouting';
import { rendered } from './renderError';
import type { Catalog, Plan, Result } from '../packages/domain/types';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';
import { analyze, constraintCandidates } from '../packages/solver/analysis';
import { solveVariants } from '../packages/solver/variants';
import { attachSupplyDiagnosis } from '../packages/solver/diagnoseSupply';
import { buildConstruction } from '../packages/domain/construction';
import { buildSchematic } from '../packages/domain/schematic';
import { constructionDependencies } from '../packages/domain/constructionProgress';
import { sourceLabel } from '../packages/domain/sourceLabel';
import { recipeResearchReasons, researchDescription } from '../packages/domain/research';
import { buildRecipeProgress } from '../packages/domain/recipeProgress';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import { en } from '../apps/web/src/i18n/en';
import { ore, samples } from './coreMessageSamples';

const catalog = catalogData as Catalog;
const render = (message: Message) => renderMessage(message, ru);
const conditionalReceiver = 'Условный получатель для проверки';

describe('тексты кодов ядра', () => {
  it('раздел core содержит ровно коды MessageCode и unknown', () => {
    expect(Object.keys(ru.core).sort()).toEqual([...Object.keys(samples), 'unknown'].sort());
  });

  it.each(Object.entries(samples))('%s даёт непустой текст без следов подстановки', (code, sample) => {
    expect(sample.code).toBe(code);
    const text = render(sample);
    expect(text.trim()).not.toBe('');
    for (const leak of ['undefined', 'null', 'NaN', '[object']) expect(text).not.toContain(leak);
    expect(text).not.toBe(ru.core.unknown({ code }));
  });

  it('параметры подставляются в прежнем виде', () => {
    expect(render(samples['solve.timedOutWithPlan'])).toBe('Получен проверенный план. Время уточнения по полному набору рецептов истекло. Подтверждённый минимум для этого выпуска в полной модели — 12 машин.');
    expect(render(msg('solve.timedOutWithPlan'))).toBe('Получен проверенный план. Время уточнения по полному набору рецептов истекло.');
    expect(render(samples['solve.unprovenMachineMinimum'])).toBe('Минимум машин не доказан: бюджет до 13 машин отсчитан от найденного плана на 12 машин. Продолжение поиска может его сузить.');
    expect(render(msg('solve.unprovenMachineMinimum', { machines: 21, limit: 22 }))).toContain('до 22 машин отсчитан от найденного плана на 21 машину.');
    expect(render(msg('solve.smoothUnprovenBudget', { machines: 1, limit: 1 }))).toContain('до 1 машины, отсчитанном от найденного плана на 1 машину.');
    expect(render(msg('solve.smoothUnprovenRecipesFirst', { machines: 2, limit: 3 }))).toContain('до 3 машин, отсчитанном от найденного плана на 2 машины, минимизируется');
    expect(render(samples['pareto.itemCap'])).toBe('Железная руда ≤ 12.35/мин');
    expect(render(samples['pareto.minimumItem'])).toBe('Минимум Железная руда');
    expect(render(samples['workingPlans.resourceItem'])).toBe('Рабочий план · Железная руда');
    expect(render(samples['diagnoseSupply.missingRaw'])).toBe('Для заданного выпуска недостаточно сырья: Железная руда, Уголь.');
    expect(render(samples['build.selfSupplyRawOnly'])).toBe('Самообеспечение допускает только первичное сырьё. Измените источники: Склад, iron-plate.');
    expect(render(samples['build.itemMissing'])).toBe('Предмет no-such-item отсутствует в каталоге.');
    expect(render(samples['validate.totalLimitExceeded'])).toBe('Превышен суммарный лимит iron-ore.');
    expect(render(samples['validate.balance'])).toBe('Нарушен баланс iron-ingot.');
    expect(render(samples['validate.buildingLimitExceeded'])).toBe('Превышен лимит зданий constructor.');
    expect(render(plainText(''))).toBe('');
  });

  it('фразы анализа и остатков, которые не встречаются в сценариях ниже, повторяют прежние шаблоны', () => {
    expect(render(samples['analysis.sourceLimit'])).toBe('Медная руда · Склад: лимит 30.5 → 91 шт/мин');
    expect(render(samples['analysis.sourceAddFlow'])).toBe('Добавить Вода: внешний поток 60 м³/мин; энергия поставки неизвестна и исключена');
    expect(render(samples['analysis.buildingLimit'])).toBe('Буровая установка ур. 1: лимит зданий 2 → 3');
    expect(render(samples['analysis.joint'])).toBe('Совместно: Выключить: Железная пластина; Разрешить утилизацию принимаемых твёрдых предметов в AWESOME Sink');
    expect(render(samples['analysis.noteNoAlternates'])).toBe('Нет выключенных альтернатив, доступных миру и разрешённым зданиям, которые производят предметы этой цепочки.');
    expect(render(samples['analysis.noteAlternatesOmitted'])).toBe('Проверены первые 24 альтернатив, ещё 3 пропущены. Их можно проверить в каталоге рецептов.');
    expect(render(samples['residues.withoutCompetingProcessing'])).toBe('Отгрузка — Соседняя фабрика без конкурирующей переработки');
    expect(render(samples['residues.withSink'])).toBe('Переработка доступными рецептами с ЧУДО-утилизатором');
  });

  it('messageOf сохраняет код DomainError, текст Error и подставляет запасной вариант', () => {
    expect(messageOf(new DomainError('build.itemMissing', { id: 'x' }), msg('solve.unknownError'))).toEqual(msg('build.itemMissing', { id: 'x' }));
    expect(messageOf(new Error('Готовая фраза.'), msg('solve.unknownError'))).toEqual(plainText('Готовая фраза.'));
    expect(messageOf('строка', msg('solve.unknownError'))).toEqual(msg('solve.unknownError'));
  });
});

describe('фразы реальных расчётов совпадают с прежними', () => {
  let highs: Awaited<ReturnType<typeof createHighs>>;
  beforeAll(async () => { highs = await createHighs(); });
  const noteAverage = 'Средняя мощность рассчитана по доле времени работы на заданной частоте. Простой и пусковые процессы не учитываются; установленная мощность показана отдельно.';
  const noteMachines = 'После выпуска минимизируется число машин, затем энергия. Частоты подбираются от 1% до заданного предела. Одинаковые машины группы получают равномерную нагрузку. Закреплённые линии сохраняются; ниже минимальной частоты возможны простои. Фазы циклов и фактический график сети не моделируются.';
  const noteConservative = 'Решатель использует консервативную кусочно-линейную оценку мощности. Показанные МВт пересчитаны по нелинейной формуле и проверены с исходными лимитами. Глобальный оптимум точной нелинейной модели не доказан.';
  const noteCatalog = 'Полная сверка каталога не подтверждена. Статус рецептов, мощности, локализации и группировки указан отдельно в сведениях о данных.';
  const autoClock = 'Подобраны число машин и рабочие частоты. Допустимый план с приближённой оптимизацией энергии; точные мощности проверены.';
  function order(source: Plan['sources'][number], rate: number): Plan {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.targets = [{ itemId: 'iron-plate', rate, scale: 1, weight: 1 }];
    plan.sources = [source];
    plan.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate'];
    return plan;
  }

  it('план по умолчанию', () => {
    const result = solve(catalog, createDefaultPlan(catalog), highs);
    expect(result.status).toBe('approximate');
    expect(render(result.message)).toBe(autoClock);
    expect(result.warnings).toEqual([]);
    expect(result.modelNotes!.map(render)).toEqual([noteAverage, noteMachines, noteConservative, noteCatalog]);
    expect(result.diagnostics.map(render)).toEqual(['Исчерпан источник: Железная руда (iron-node). Это не доказывает пользу расширения — проверьте повторным расчётом.']);
    const labels = solveVariants(catalog, createDefaultPlan(catalog), highs, performance.now()).variants.map(v => render(v.label));
    expect(labels).toEqual(['Максимальный выпуск', 'Экономия энергии', 'Экономия редкого сырья', 'Проще построить']);
  });

  it('невыполнимый заказ', () => {
    const plan = order({ ...createDefaultPlan(catalog).sources[0], kind: 'flow', limit: 30 }, 40);
    const result = solve(catalog, plan, highs);
    expect(result.status).toBe('error');
    expect(render(result.message)).toBe('В консервативной модели автоподбора частот допустимый план не найден. Невыполнимость точной нелинейной модели не доказана; проверьте ресурсы и лимиты мощности.');
    const report = solveVariants(catalog, plan, highs, performance.now() + 15000);
    attachSupplyDiagnosis(catalog, plan, highs, report);
    expect(report.variants.map(v => render(v.label))).toEqual(['Компактный план', 'Экономия энергии', 'Экономия редкого сырья', 'Проще построить']);
    expect(report.variants.map(v => v.result.status)).toEqual(['infeasible', 'infeasible', 'infeasible', 'infeasible']);
    for (const variant of report.variants) expect(render(variant.result.message)).toBe('Для заданного выпуска недостаточно сырья: Железная руда.');
  }, 30000);

  it('внешняя поставка с неизвестной энергией', () => {
    const plan = order({ id: 'iron-import', name: 'Склад', itemId: 'iron-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 }, 20);
    const result = solve(catalog, plan, highs);
    expect(result.status).toBe('approximate');
    expect(render(result.message)).toBe(autoClock);
    expect(result.warnings.map(render)).toEqual(['Энергия получения внешних потоков с неизвестной стоимостью не включена в расчёт. Для учёта добычи укажите месторождения или стоимость импорта.']);
    expect(result.modelNotes!.map(render)).toEqual([noteAverage, noteMachines, noteConservative, noteCatalog]);
    expect(result.diagnostics.map(render)).toEqual(['Исчерпан источник: Железная руда (Склад). Это не доказывает пользу расширения — проверьте повторным расчётом.']);
  });

  it('предложения расширения ограничений', () => {
    const plan = createDefaultPlan(catalog);
    plan.world = { id: 'w', revision: 1, unlockedRecipeIds: plan.settings.enabledRecipeIds.slice(0, 5), unlockedBuildingIds: ['constructor', 'miner-mk1'], beltId: plan.settings.beltId, pipeId: plan.settings.pipeId, overclockUnlocked: false, unlockedMilestoneIds: [] };
    plan.sources = [
      { ...plan.sources[0], limit: 45.5 },
      { id: 'stock', name: 'Склад', itemId: 'copper-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 },
      { id: 'water1', itemId: 'water', kind: 'flow', limit: 120, count: 1, purity: 1, minerId: '', clock: 100 },
    ];
    plan.settings.powerLimit = 100; plan.settings.peakPowerLimit = 250.5;
    plan.settings.buildingLimits = { constructor: 3, 'miner-mk1': 2, 'no-such-building': 1 };
    plan.settings.resourcePolicy = 'listed-only';
    plan.settings.enabledBuildingIds = plan.settings.enabledBuildingIds.filter(id => id !== 'foundry');
    const labels = new Map(constraintCandidates(catalog, plan).map(c => [c.id, render(c.label)]));
    expect(Object.fromEntries(['source-limit:iron-node', 'source-node:iron-node', 'source-limit:stock', 'source-limit:water1', 'source-add:coal', 'source-add:crude-oil',
      'powerLimit', 'peakPowerLimit', 'building-limit:constructor', 'building-limit:miner-mk1', 'building-limit:no-such-building',
      'unlock-building:assembler', 'unlock-building:miner-mk2', 'building:foundry', 'recipe:alt-screw', 'unlock-recipe:iron-plate'].map(id => [id, labels.get(id)]))).toEqual({
      'source-limit:iron-node': 'Железная руда: лимит 45.5 → 105.5 шт/мин',
      'source-node:iron-node': 'Железная руда: добавить один добытчик (1 → 2); дополнительный лимит сохраняется',
      'source-limit:stock': 'Медная руда · Склад: лимит 30 → 90 шт/мин',
      'source-limit:water1': 'Вода: лимит 120 → 240 м³/мин',
      'source-add:coal': 'Добавить Уголь: внешний поток 60 шт/мин; энергия поставки неизвестна и исключена',
      'source-add:crude-oil': 'Добавить Сырая нефть: внешний поток 60 м³/мин; энергия поставки неизвестна и исключена',
      powerLimit: 'Средняя мощность: 100 → 200 МВт; резерв сохраняется',
      peakPowerLimit: 'Максимальная нагрузка: 250.5 → 501 МВт; резерв сохраняется',
      'building-limit:constructor': 'Конструктор: лимит зданий 3 → 4',
      'building-limit:miner-mk1': 'Буровая установка ур. 1: лимит зданий 2 → 3',
      'building-limit:no-such-building': 'no-such-building: лимит зданий 1 → 2',
      'unlock-building:assembler': 'Открыть в мире здание: Сборщик (локальный выбор сохраняется)',
      'unlock-building:miner-mk2': 'Открыть в мире здание: Буровая установка ур. 2 (локальный выбор сохраняется)',
      'building:foundry': 'Разрешить здание в плане: Литейная',
      'recipe:alt-screw': 'Разрешить рецепт в плане: Альт.: литой винт',
      'unlock-recipe:iron-plate': 'Открыть в мире рецепт: Железная пластина (локальный выбор сохраняется)',
    });
    expect(labels.size).toBe(429);
    const open = createDefaultPlan(catalog);
    open.settings.allowSink = false;
    expect(constraintCandidates(catalog, open).filter(c => c.id === 'sink').map(c => render(c.label))).toEqual(['Разрешить утилизацию принимаемых твёрдых предметов в AWESOME Sink']);
  });

  it('сравнение рецептов и исчерпанный бюджет анализа', () => {
    const plan = createDefaultPlan(catalog);
    const report = analyze(catalog, plan, highs, { kind: 'recipes', recipeIds: ['time-crystal', 'alt-dark-matter-crystal'] });
    expect(report.variants.map(v => render(v.label))).toEqual(['Выключить: Кристалл времени', 'Разрешить: Альт.: кристаллизация темной материи', 'Совместно: Выключить: Кристалл времени; Разрешить: Альт.: кристаллизация темной материи']);
    expect(report.notes.map(render)).toEqual(['Меняется только разрешение указанных рецептов. Открытия мира и здания сохраняются. Совместная польза проверяется отдельным решением.']);
    const late = analyze(catalog, plan, highs, { kind: 'constraints' }, performance.now() - 1);
    expect(render(late.baseline.message)).toBe('Бюджет времени анализа исчерпан.');
    expect(render(late.variants[0].label)).toBe('Железная руда: добавить один добытчик (1 → 2); дополнительный лимит сохраняется');
    expect(late.notes.map(render)).toEqual([
      'Заполненный источник — признак насыщения, не доказательство пользы расширения. «Нет улучшения» относится только к названному изменению и его величине. Совместный результат не доказывает необходимость каждого изменения; минимальный набор причин не установлен.',
      'Другие проверки не выполнены: 116. Выберите их отдельно. Отсутствие пользы одиночных изменений не исключает совместных ограничений или отсутствующих источников.',
      'Анализ завершён частично: тайм-аут или ошибка не доказывают отсутствие пользы.',
    ]);
    const expansion = analyze(catalog, plan, highs, { kind: 'expansion' }, performance.now() - 1);
    expect(expansion.variants.map(v => render(v.label))).toEqual(['Оставить существующее производство', 'Сохранить и добавить', 'Перестроить производство']);
    expect(render(expansion.notes[0])).toBe('Один заказ, источники и бюджет. «Оставить» использует только существующие производственные линии; «добавить» сохраняет их настройки; «перестроить» разрешает заменить все линии. Добыча и утилизация рассчитываются заново. Возврат материалов после демонтажа не моделируется.');
    const objectives = analyze(catalog, plan, highs, { kind: 'objectives' }, performance.now() - 1);
    expect(objectives.variants.map(v => render(v.label))).toEqual(['Экономия энергии', 'Ровная нагрузка с подбором частот', 'Экономия выбранного сырья', 'Меньше зданий']);
  }, 60000);

  it('маршруты побочного продукта', () => {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 30, count: 1, clock: 100, purity: 1, minerId: '' }];
    plan.targets = [{ itemId: 'plastic', rate: 20, scale: 1, weight: 1 }];
    plan.settings.enabledRecipeIds = ['plastic'];
    plan.settings.enabledBuildingIds = ['oil-refinery', 'packager', 'awesome-sink'];
    const residues = analyze(catalog, plan, highs, { kind: 'residues', itemId: 'heavy-oil-residue', receiver: 'Соседняя фабрика', conditionalReceiver, limit: 10 }, performance.now() + 55000).residues!;
    expect(residues.routes.map(r => [r.id, render(r.label)])).toEqual([['export', 'Отгрузка — Соседняя фабрика'], ['recipe:petroleum-coke:sink', 'Нефтяной кокс с ЧУДО-утилизатором']]);
    expect(residues.attempts.slice(0, 3).map(a => render(a.label))).toEqual(['Переработка доступными рецептами', 'Переработка доступными рецептами с ЧУДО-утилизатором', 'Альт.: канистра разбавленного топлива']);
    expect(render(residues.attempts[0].message)).toBe('В консервативной модели автоподбора частот допустимый план не найден. Невыполнимость точной нелинейной модели не доказана; проверьте ресурсы и лимиты мощности.');
    expect(residues.attempts.map(a => render(a.label))).toContain('Другой производственный путь без остатка');
    const anonymous = analyze(catalog, plan, highs, { kind: 'residues', itemId: 'heavy-oil-residue', receiver: '', conditionalReceiver, limit: 10 }, performance.now() + 55000).residues!;
    expect(render(anonymous.routes[0].label)).toBe('Если организовать постоянную отгрузку');
    const solid = analyze(catalog, createDefaultPlan(catalog), highs, { kind: 'residues', itemId: 'iron-ingot', receiver: '', conditionalReceiver, limit: 0 }, performance.now() + 55000).residues!;
    expect(solid.routes.map(r => render(r.label))).toEqual(['Переработка доступными рецептами']);
    expect(solid.attempts.slice(0, 2).map(a => [render(a.label), render(a.message)])).toEqual([
      ['Переработка доступными рецептами с ЧУДО-утилизатором', 'Этот расчёт не дал нужный выпуск с указанным назначением остатка.'],
      ['Передать остаток в ЧУДО-утилизатор', 'Этот расчёт не дал нужный выпуск с указанным назначением остатка.'],
    ]);
  }, 180000);

  it('ошибки запроса анализа', () => {
    const plan = createDefaultPlan(catalog);
    const thrown = (request: Parameters<typeof analyze>[3]) => {
      try { analyze(catalog, plan, highs, request, performance.now() - 1); } catch (error) { return render(messageOf(error, msg('solve.unknownError'))); }
      return null;
    };
    expect(thrown({ kind: 'recipes', recipeIds: [] })).toBe('Выберите существующие рецепты для сравнения.');
    expect(thrown({ kind: 'constraints', candidateIds: ['nope'] })).toBe('Ограничения изменились. Повторите выбор проверок.');
    expect(thrown({ kind: 'residues', itemId: 'reinforced-iron-plate', receiver: '', conditionalReceiver, limit: 1 })).toBe('Выберите побочный продукт.');
    expect(thrown({ kind: 'residues', itemId: 'no-such-item', receiver: '', conditionalReceiver, limit: 1 })).toBe('Выберите побочный продукт.');
    expect(thrown({ kind: 'residues', itemId: 'iron-ingot', receiver: '', conditionalReceiver, limit: -1 })).toBe('Укажите конечный предел отгрузки.');
  });

  describe('независимый валидатор отклоняет подделку прежними фразами', () => {
    const errorsOf = (cat: Catalog, plan: Plan, result: Result) => validateResult(cat, plan, result).errors.map(render);
    function beltFixture(): { catalog: Catalog; plan: Plan } {
      const local: Catalog = { version: 'routing-test', provenance: { source: 'test', commit: '', importedAt: '', verified: true, notes: [] },
        items: ['ore', 'a', 'b'].map(id => ({ id, name: id, nameEn: id, category: 'test', raw: id === 'ore', fluid: false, sinkable: false })),
        buildings: [{ id: 'machine', name: 'machine', nameEn: 'machine', power: 4 }],
        recipes: ['a', 'b'].map(id => ({ id, name: id, nameEn: id, category: 'test', alternate: false, buildingId: 'machine', seconds: .5, inputs: [{ itemId: 'ore', amount: 1 }], outputs: [{ itemId: id, amount: 1 }] })),
        miners: [], belts: [{ id: 'belt', name: 'belt', rate: 120 }], pipes: [{ id: 'pipe', name: 'pipe', rate: 300 }], categories: ['test'] };
      const plan: Plan = { name: 'routing', schemaVersion: 1, catalogVersion: local.version, mode: 'maximize', policy: 'weighted',
        targets: [{ itemId: 'a', rate: 1, weight: 1, scale: 1, minRate: 1, maxRate: 80 }, { itemId: 'b', rate: 1, weight: 1, scale: 1, minRate: 1, maxRate: 50 }],
        sources: [{ id: 'ore', itemId: 'ore', kind: 'flow', limit: 120, count: 1, purity: 1, minerId: '', clock: 100 }],
        settings: { enabledRecipeIds: ['a', 'b'], enabledBuildingIds: ['machine'], buildingLimits: { machine: 2 }, resourcePolicy: 'listed-only', clock: 100, objective: 'smooth-power', outputSlack: 0, powerLimit: null, resourceWeights: {}, allowSink: false, beltId: 'belt', pipeId: 'pipe', beltRouting: { enabled: true, maxDepth: 1 } } };
      return { catalog: local, plan };
    }

    it('конвейерная схема, лимиты, баланс и мощность', () => {
      const { catalog: local, plan } = beltFixture();
      const result = solve(local, plan, highs);
      expect(result.status).toBe('approximate');
      expect(errorsOf(local, plan, result)).toEqual([]);
      const forged = (change: (r: Result) => void) => { const copy = structuredClone(result); change(copy); return copy; };
      const withPlan = (change: (p: Plan) => void) => { const copy = structuredClone(plan); change(copy); return copy; };

      expect(errorsOf(local, plan, forged(r => { delete r.beltRouting; }))).toEqual(['Нет проверенной конвейерной схемы.']);
      expect(errorsOf(local, plan, forged(r => { r.beltRouting!.depth += 1; }))).toEqual(['Глубина схемы не совпадает с ограничением плана.']);
      expect(errorsOf(local, plan, forged(r => { r.beltRouting!.networks[0].edges[0].rate += 1; }))).toEqual([
        'Не сходится поток конца конвейера: ["routing","supply","external:ore",0,"ore"].',
        'Нарушен баланс устройства конвейера.',
        'Разделитель не делит поток поровну.',
      ]);
      expect(errorsOf(local, plan, forged(r => { r.power = 0; }))).toEqual(['Неверная итоговая мощность.']);
      expect(errorsOf(local, plan, forged(r => { r.sinkPower += 1; }))).toEqual(['Недостаточно утилизаторов.']);
      expect(errorsOf(local, plan, forged(r => { r.steps[0].machines = 0; }))).toEqual(['Недостаточно машин для потока.']);
      expect(errorsOf(local, plan, forged(r => { r.resources.push(structuredClone(r.resources[0])); }))).toEqual([
        'Источник повторяется в результате.', 'Нарушен баланс ore.', 'Повторяющиеся физические концы конвейера.',
      ]);
      expect(errorsOf(local, plan, forged(r => { r.steps[0].cycles *= 2; }))).toEqual([
        'Неверная рабочая частота этапа.', 'Неверная мощность этапа.', 'Подменены потоки этапа.', 'Подменены потоки этапа.',
        'Неверная итоговая мощность.', 'Нарушен баланс ore.', 'Нарушен баланс a.', 'Некорректная рабочая частота этапа.',
      ]);

      expect(errorsOf(local, withPlan(p => { p.settings.buildingLimits = { machine: 0 }; }), result)).toEqual(['Превышен лимит зданий machine.']);
      expect(errorsOf(local, withPlan(p => { p.settings.inputLimits = { ore: 0 }; }), result)).toEqual(['Превышен суммарный лимит ore.']);
      expect(errorsOf(local, withPlan(p => { p.settings.inputLimits = { nothing: 1 }; }), result)).toEqual(['Неизвестный ресурс суммарного лимита.']);
      expect(errorsOf(local, withPlan(p => { p.targets.forEach(t => { t.minRate = 1e6; }); }), result)).toEqual(['Не выполнен минимум продукта.', 'Не выполнен минимум продукта.']);
      expect(errorsOf(local, withPlan(p => { p.targets.forEach(t => { t.maxRate = 0; }); }), result)).toEqual([
        'Запрещён выпуск продукта.', 'Превышен максимум продукта.', 'Запрещён выпуск продукта.', 'Превышен максимум продукта.',
      ]);
      expect(errorsOf(local, withPlan(p => { p.mode = 'target'; p.targets.forEach(t => { t.rate = 1e4; }); }), result)).toEqual(['Заказ не выполнен.', 'Заказ не выполнен.']);
      expect(errorsOf(local, withPlan(p => { p.policy = 'proportional'; p.targets[0].rate = 3; }), result)).toEqual(['Нарушена пропорция продуктов.']);
      expect(errorsOf(local, withPlan(p => { p.settings.powerLimit = 0.001; }), result)).toEqual(['Превышен лимит мощности.']);
      expect(errorsOf(local, withPlan(p => { p.settings.peakPowerLimit = 0.001; }), result)).toEqual(['Превышен лимит максимальной нагрузки с резервом.']);
    });

    it('бюджет машин, добытчики и закреплённая линия', () => {
      const budget = beltFixture(); budget.plan.settings.beltRouting = { enabled: true, maxDepth: 2 };
      budget.plan.settings.outputSlack = 10; budget.plan.settings.smoothPowerExtraMachines = 0;
      const withBudget = solve(budget.catalog, budget.plan, highs, performance.now() + 5000);
      expect(withBudget.status).toBe('approximate');
      const overBudget = structuredClone(withBudget); overBudget.machineBudget!.used += 1;
      expect(errorsOf(budget.catalog, budget.plan, overBudget)).toEqual(['Нарушен бюджет физических машин.']);

      const mined = beltFixture();
      mined.catalog.miners = [{ id: 'miner', name: 'Miner', rate: 60, power: 5, resourceIds: ['ore'] }];
      mined.plan.sources[0] = { ...mined.plan.sources[0], kind: 'node', count: 2, minerId: 'miner' };
      const minedResult = solve(mined.catalog, mined.plan, highs, performance.now() + 4000);
      expect(minedResult.status).toBe('approximate');
      const extraMiner = structuredClone(minedResult); extraMiner.resources[0].installedMachines! += 1;
      expect(errorsOf(mined.catalog, mined.plan, extraMiner)).toEqual([
        'Недопустимое число физических добытчиков.', 'Неверная итоговая мощность.',
        'Не сходится поток конца конвейера: ["routing","supply","source:ore",0,"ore"].',
        'Не сходится поток конца конвейера: ["routing","supply","source:ore",1,"ore"].',
        'Нет физического конца конвейера: ["routing","supply","source:ore",2,"ore"].',
      ]);

      const pinned = beltFixture(); pinned.plan.settings.beltRouting = { enabled: false, maxDepth: 1 };
      pinned.plan.expansion = 'add';
      pinned.plan.lines = [{ id: 'L', name: 'L', recipeId: 'a', count: 1, clock: 100, somersloops: 0, locked: true, duty: 0.5 }];
      const pinnedResult = solve(pinned.catalog, pinned.plan, highs);
      expect(pinnedResult.status).toBe('approximate');
      const doubled = structuredClone(pinnedResult); doubled.steps[0].cycles *= 2;
      expect(errorsOf(pinned.catalog, pinned.plan, doubled)).toEqual([
        'Изменена закреплённая линия.', 'Неверная мощность этапа.', 'Недостаточно машин для потока.', 'Подменены потоки этапа.',
        'Подменены потоки этапа.', 'Неверная итоговая мощность.', 'Нарушен баланс ore.', 'Нарушен баланс a.',
      ]);
    });

    it('сертификат топлива и сводка генерации', () => {
      const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.settings.pareto = true; plan.settings.selfSupply = 'coal';
      plan.targets = [{ itemId: 'iron-ingot', rate: 30, weight: 1, scale: 1 }];
      plan.settings.enabledRecipeIds = ['iron-ingot', 'generate-coal']; plan.settings.powerReserve = 10;
      plan.sources = ['iron-ore', 'coal', 'water'].map(itemId => ({ id: itemId, itemId, kind: 'flow' as const, limit: 100, count: 1, purity: 1 as const, minerId: '', clock: 100, importPower: 10 }));
      const result = solve(catalog, plan, highs);
      expect(result.status).toBe('approximate');
      expect(errorsOf(catalog, plan, result)).toEqual([]);

      const noSources = structuredClone(result); noSources.fuelProvenance!.sources = [];
      expect(errorsOf(catalog, plan, noSources)).toEqual(['Топливо не обеспечено выбранным первичным сырьём.']);
      const repeated = structuredClone(result); repeated.fuelProvenance!.sources.push(structuredClone(repeated.fuelProvenance!.sources[0]));
      expect(errorsOf(catalog, plan, repeated)).toEqual(['Недопустимый источник топлива.']);
      const summary = structuredClone(result); summary.generation!.power += 1;
      expect(errorsOf(catalog, plan, summary)).toEqual(['Неверная сводка генерации.']);
      const noFamily = structuredClone(plan); delete noFamily.settings.selfSupply;
      expect(errorsOf(catalog, noFamily, result)).toEqual([
        'Недопустимая конфигурация производства.', 'Генерация не разрешена планом.', 'Нарушен баланс coal.', 'Нарушен баланс water.', 'Не разрешён сертификат топлива.',
      ]);
      const sunk = structuredClone(result); sunk.surplus.push({ itemId: 'iron-ingot', rate: 1 });
      expect(errorsOf(catalog, plan, sunk)).toEqual([
        'Недопустимая утилизация.', 'Поток утилизации требует физического утилизатора.', 'Недостаточно утилизаторов.', 'Нарушен баланс iron-ingot.',
      ]);
    });

    it('невыполнимые обращения к каталогу сохраняют текст ошибки', () => {
      const plan = createDefaultPlan(catalog);
      plan.world = { id: 'w', revision: 1, unlockedRecipeIds: [], unlockedBuildingIds: [], beltId: 'no-belt', pipeId: 'no-pipe', overclockUnlocked: false, unlockedMilestoneIds: [] };
      const result = solve(catalog, createDefaultPlan(catalog), highs);
      expect(errorsOf(catalog, plan, result)).toEqual(['Транспорт мира отсутствует в каталоге.']);
      expect(render(messageOf('не ошибка', msg('validate.worldUnavailable')))).toBe('Недоступные технологии мира.');
    });
  });
});

describe('ошибки домена и подписи источников совпадают с прежними фразами', () => {
  const plan = () => createDefaultPlan(catalog);
  const world = () => createWorld(catalog, 'Мой мир', 'w1', plan());
  const workspace = () => ({ ...emptyWorkspace(catalog.version), worlds: [world()], factories: [createFactory(plan(), 'f1', world())] });

  it('файл плана: Zod-текст подставляется без изменений, пустой путь — «структура файла»', () => {
    expect(rendered(() => parsePlan({ ...plan(), settings: { ...plan().settings, clock: 0 } }))).toBe('Некорректный план: settings.clock. Too small: expected number to be >=1');
    expect(rendered(() => parsePlan({ ...plan(), targets: [] }))).toBe('Некорректный план: targets. Too small: expected array to have >=1 items');
    expect(rendered(() => parsePlan(null))).toBe('Некорректный план: структура файла. Invalid input: expected object, received null');
    expect(rendered(() => parsePlan({ ...plan(), targets: [{ ...plan().targets[0], rate: 0 }] }))).toBe('Некорректный план: targets.0.rate. Нулевая скорость цели разрешена только для готовой позиции партии.');
    expect(rendered(() => parseCatalogPlan({ ...plan(), catalogVersion: 'other-build' }, catalog))).toBe('Версия каталога плана отличается от текущей. Требуется миграция профиля.');
  });

  it('файл настройки рецептов', () => {
    const file = JSON.parse(JSON.stringify(exportRecipeSettings(catalog, plan())));
    expect(rendered(() => parseRecipeSettings(plan(), catalog))).toBe('Это не файл настройки рецептов. Файл плана или рабочего пространства импортируется в другом разделе.');
    expect(rendered(() => parseRecipeSettings({ ...file, version: 2 }, catalog))).toBe('Некорректный файл настройки рецептов: version. Invalid input: expected 1');
    expect(rendered(() => parseRecipeSettings({ ...file, progress: { unlockIds: ['p1'] }, recipes: { enabledRecipeIds: ['r1', 'r2', 'r3', 'r4', 'r5'] }, technologies: { ...file.technologies, beltId: 'warp-belt' } }, catalog)))
      .toBe('Файл содержит неизвестные для каталога steam-24656030-v1 этапы HUB или исследования MAM (p1); рецепты (r1, r2, r3 и ещё 2); конвейер (warp-belt). Настройка не изменена.');
  });

  it('причина собственной проверки плана приходит кодом и переводится', () => {
    const twice = createDefaultPlan(catalog);
    twice.targets = [twice.targets[0]!, { ...twice.targets[0]! }];
    let caught: unknown;
    try { parsePlan(twice); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(DomainError);
    const message = msg((caught as DomainError).code, (caught as DomainError).params);
    expect(message.params).toEqual({ path: 'targets', detail: { code: 'validation.duplicateTarget' } });
    expect(renderMessage(message, ru)).toBe('Некорректный план: targets. Продукт указан дважды');
    expect(renderMessage(message, en)).toBe('Invalid plan: targets. A product is listed twice');
    const narrow = createDefaultPlan(catalog);
    narrow.targets[0]!.rate = -1;
    expect(rendered(() => parsePlan(narrow))).toBe('Некорректный план: targets.0.rate. Too small: expected number to be >=0');
  });

  it('рабочее пространство и мир', () => {
    const ws = workspace();
    expect(rendered(() => parseWorkspace({ ...ws, factories: [...ws.factories, ...ws.factories] }))).toBe('Повторяющиеся миры или фабрики.');
    const node = { id: 'n1', name: 'Северное железо', itemId: 'iron-ore', limit: 100 };
    const shared = structuredClone(ws); shared.worlds[0].resourceNodes = [node];
    shared.factories.push({ ...structuredClone(shared.factories[0]), id: 'f2' });
    for (const factory of shared.factories) {
      factory.plan.world!.resourceNodes = [{ ...node }];
      factory.plan.sources = [{ id: 'q', name: 'Квота', itemId: 'iron-ore', kind: 'flow', limit: 60.5, count: 1, purity: 1, minerId: '', clock: 100, sharedNodeId: 'n1' }];
    }
    const [excess] = sharedQuotaExcess(parseWorkspace(shared));
    expect(render(msg('sharedResources.workspaceQuotasExceed', { node: excess.node.name, allocated: excess.allocated, limit: excess.node.limit }))).toBe('Сумма квот общего узла «Северное железо» (121) превышает его лимит (100).');
    const overclocked = plan(); overclocked.world = snapshotWorld(world()); overclocked.settings.clock = 150; overclocked.world.overclockUnlocked = false;
    expect(rendered(() => effectivePlan(catalog, overclocked))).toBe('Разгон не открыт в мире. Откройте исследование в мире и обновите фабрику по миру или установите частоты не выше 100%.');
  });

  it('String(error) прежней ошибки сохраняет префикс «Error: »', () => {
    const lined = plan(); lined.settings.enabledRecipeIds = [];
    lined.lines = [{ id: 'L1', name: 'Цех «Север»', recipeId: 'iron-plate', count: 1, clock: 100, somersloops: 0, duty: 1, locked: true }];
    let thrown: unknown;
    try { productionConfigurations(catalog, lined); } catch (error) { thrown = error; }
    expect(render(errorString(thrown))).toBe('Error: Линия «Цех «Север»»: рецепт или здание недоступны.');
    expect(render(errorString(new TypeError('x')))).toBe('TypeError: x');
  });

  it('пояснения мощности источника', () => {
    const base = plan();
    const explain = (source: Plan['sources'][number]) => render(sourceCapacity(catalog, base, source).explanation);
    expect(explain({ ...base.sources[0], limit: 45.5, reserve: 3 })).toBe('Буровая установка ур. 2: 120 × чистота 1 × 100% = 120/мин на узел. Конвейерная лента ур. 3: 270/мин на выход. Узлов: 1. Дополнительный лимит: 45.5/мин. Выход ограничен добычей.');
    expect(explain({ ...base.sources[0], minerId: 'miner-mk3', clock: 250, purity: 2 })).toBe('Буровая установка ур. 3: 240 × чистота 2 × 250% = 1200/мин на узел. Конвейерная лента ур. 3: 270/мин на выход. Узлов: 1. Выход ограничен транспортом.');
    const flow = { id: 'f', itemId: 'iron-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 } as const;
    expect(explain({ ...flow, importPower: 0.25, reserve: 40 })).toBe('Энергия импорта: 0.25 МВт на единицу потока в минуту. Резерв: 40/мин.');
    expect(explain(flow)).toBe('Энергия внешней поставки неизвестна и исключена. Резерв: 0/мин.');
    const well: Plan['sources'][number] = { id: 'w', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 137.5, reserve: 10, well: { satellites: [{ purity: 0.5, count: 3 }, { purity: 2, count: 1 }] } };
    expect(explain(well)).toBe('4 спутников; один нагнетатель 228.52 МВт. Каждая труба ограничивается отдельно. Резерв: 10/мин.');
    expect(explain({ ...well, itemId: 'iron-ore' })).toBe('Error: Скважина требует спутников и поддерживаемый ресурс: вода, нефть или азот.');
  });

  it('проверки конвейерной схемы и поиска распределений', () => {
    const graph = { itemId: 'ore', nodes: [{ id: 's', kind: 'supply' as const }, { id: 'split', kind: 'split' as const }, { id: 'a', kind: 'demand' as const }, { id: 'b', kind: 'demand' as const }], edges: [{ from: 's', to: 'split', rate: 60 }, { from: 'split', to: 'a', rate: 40 }, { from: 'split', to: 'b', rate: 20 }] };
    const endpoints = [{ id: 's', direction: 'supply' as const, rate: 50 }, { id: 'a', direction: 'demand' as const, rate: 40 }, { id: 'b', direction: 'demand' as const, rate: 20 }, { id: 'c', direction: 'demand' as const, rate: 5 }];
    expect(validateBeltNetwork(graph, endpoints, 1, 120).map(render)).toEqual(['Не сходится поток конца конвейера: s.', 'Разделитель не делит поток поровну.', 'Нет физического конца конвейера: c.']);
    expect(validateBeltNetwork(graph, endpoints, 5, 0).map(render)).toEqual(['Недопустимая максимальная глубина конвейерной схемы.', 'Недопустимая пропускная способность конвейера.']);
    expect(rendered(() => new DistributionSearch(5 as 1))).toBe('Глубина должна быть от 1 до 4');
    expect(rendered(() => new DistributionSearch(1).advance({ maxStates: -1, maxResults: 1 }))).toBe('Бюджет поиска должен быть неотрицательным целым числом');
    const [first] = new DistributionSearch(1).advance({ maxStates: 10, maxResults: 1 }).results;
    expect(validateDistribution({ ...first, depth: 3, splitters: 9 }, 1).map(render)).toEqual(['Неверная общая глубина', 'Неверное число устройств']);
  });
});

describe('подписи схемы, строительства, источников и прогресса совпадают с прежними фразами', () => {
  let highs: Awaited<ReturnType<typeof createHighs>>;
  beforeAll(async () => { highs = await createHighs(); });
  const solved = (plan: Plan) => {
    const result = solve(catalog, plan, highs, performance.now() + 30000);
    return { result, model: buildConstruction(catalog, plan, result) };
  };

  it('параметры подписей подставляются в прежнем виде', () => {
    expect(render(samples['schematic.residueItems'])).toBe('Железная руда: численный остаток подачи минус расход 1.250e-9 шт/мин.');
    expect(render(samples['schematic.residueFluid'])).toBe('Вода: численный остаток подачи минус расход -3.000e-8 м³/мин.');
    expect(render(samples['schematic.unbalanced'])).toBe('Не сходится баланс схемы: Железная руда. Подача 10, расход 12.5.');
    expect(render(samples['schematic.lane'])).toBe('Готово: Железная руда · лента 2');
    expect(render(samples['construction.wellSatellites'])).toBe('Вода · спутники ×0.5');
    expect(render(samples['constructionProgress.machine'])).toBe('Плавильня · Железный слиток №3');
    expect(render(samples['research.unresolvedCoordinates'])).toBe('Не найдены узлы по координатам 3,1; 4,2. Они не считаются выполненными.');
    expect(render(samples['research.reasonCompleted'])).toBe('Исследование «Катерий» — отмечено: фаза: Строительный док.');
    expect(render(samples['research.reason'])).toBe('Исследование «Катерий».');
    expect(render(samples['recipeProgress.hubSection'])).toBe('Инструктаж · уровень HUB 0');
    expect(render(msg('recipeProgress.hubSection', { phase: msg('recipeProgress.gameStart'), tier: 1 }))).toBe('Начало прохождения · уровень HUB 1');
  });

  it('схема с разделителями, соединителями и числовым остатком', () => {
    const plan = createDefaultPlan(catalog); plan.settings.beltRouting = { enabled: true, maxDepth: 4 };
    const { result, model } = solved(plan);
    const graph = buildSchematic(catalog, model, { products: result.products }, 'types');
    expect([...new Set(graph.nodes.map(n => render(n.label)))]).toEqual(['Буровая установка ур. 2', 'Плавильня', 'Конструктор', 'Сборщик',
      'Готово: Усиленная железная пластина', 'Разделитель: Железная руда', 'Разделитель: Железный слиток', 'Соединитель: Железная пластина',
      'Разделитель: Железная пластина', 'Соединитель: Железный прут', 'Разделитель: Железный прут', 'Соединитель: Винты', 'Разделитель: Винты',
      'Соединитель: Усиленная железная пластина']);
    expect(graph.warnings.map(render)).toEqual(['Железная пластина: численный остаток подачи минус расход -7.105e-15 шт/мин.',
      'Винты: численный остаток подачи минус расход -1.421e-14 шт/мин.']);
    const configurations = buildSchematic(catalog, model, { products: result.products }, 'configurations');
    const assembler = configurations.nodes.find(n => n.buildingId === 'assembler')!;
    expect(constructionDependencies(configurations)(assembler.parts!, {}).missing.map(m => render(m.label))).toEqual(['Разделитель: Железная пластина', 'Разделитель: Винты']);
  });

  it('внешние поставки по лентам и ожидание поставщиков без конвейерной схемы', () => {
    const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets[0].rate = 20;
    plan.sources = [
      { id: 'n1', itemId: 'iron-ore', kind: 'node', limit: null, count: 1, purity: 1, minerId: 'miner-mk2', clock: 100, name: 'Северный узел' },
      { id: 'f1', itemId: 'iron-ore', kind: 'flow', limit: 400, count: 1, purity: 1, minerId: '', clock: 100 },
      { id: 'f2', itemId: 'iron-ore', kind: 'flow', limit: 400, count: 1, purity: 1, minerId: '', clock: 100, name: '  Поезд  ', importPower: 2 },
    ];
    plan.settings.beltId = 'belt1'; plan.settings.beltRouting = { enabled: true, maxDepth: 3 };
    expect([...plan.sources.map(s => sourceLabel(catalog, plan, s.id, s.itemId)), sourceLabel(catalog, plan, 'implicit', 'coal')].map(render))
      .toEqual(['Железная руда · Северный узел', 'Железная руда · источник 2', 'Железная руда · Поезд', 'Уголь']);
    const { result, model } = solved(plan);
    expect(model.externalSources.map(s => render(s.name))).toEqual(['Железная руда · источник 2']);
    const sources = buildSchematic(catalog, model, { products: result.products }, 'types').nodes.filter(n => n.kind === 'source');
    expect(sources.map(n => render(n.label))).toEqual(['Железная руда · источник 2 · лента 1', 'Железная руда · источник 2 · лента 2',
      'Железная руда · источник 2 · лента 3', 'Железная руда · источник 2 · лента 4']);
    const plain = solved(createDefaultPlan(catalog));
    const graph = buildSchematic(catalog, plain.model, { products: plain.result.products }, 'configurations');
    const progress = constructionDependencies(graph);
    const missing = (buildingId: string) => progress(graph.nodes.find(n => n.buildingId === buildingId)!.parts!, {}).missing.map(m => render(m.label));
    expect(missing('assembler')).toEqual(['Конструктор · Железная пластина №1', 'Конструктор · Железная пластина №3', 'Конструктор · Винты №1', 'Конструктор · Винты №3']);
    expect(missing('smelter')).toEqual(['Буровая установка ур. 2 · Железная руда №1']);
  });

  it('строительство скважины и её карточки', () => {
    const plan = createDefaultPlan(catalog); plan.settings.objective = 'power';
    plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 0.5, count: 1 }, { purity: 2, count: 2 }] } }];
    const result = { status: 'optimal', message: plainText(''), products: [], steps: [], resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: 270, power: 150 }], surplus: [],
      power: 0, productionPower: 0, extractionPower: 0, sinkPower: 0, installedPower: 0, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 } as Result;
    const model = buildConstruction(catalog, plan, result);
    expect(model.extraction.map(g => render(g.name))).toEqual(['Вода · нагнетатель', 'Вода · спутники ×0.5', 'Вода · спутники ×2']);
    expect(buildSchematic(catalog, model, { products: [{ itemId: 'water', rate: 10 }] }, 'configurations').nodes.map(n => render(n.label)))
      .toEqual(['Экстрактор скважины', 'Экстрактор скважины', 'Нагнетатель давления скважины', 'Готово: Вода']);
    expect(rendered(() => buildSchematic(catalog, model, { products: [] }, 'types'))).toBe('Не сходится баланс схемы: Вода. Подача 10, расход 0.');
  });

  it('описания этапа HUB и узла MAM, причины закрытого рецепта и места в прогрессе', () => {
    expect(researchDescription(catalog, 'Schematic_3-1_C', []).map(render)).toEqual([
      'Уровень HUB 3: фаза проекта «Распределительная платформа» (верхний уровень фазы 4). Достижение фазы не отслеживается.',
      'Список связей не подтверждает доступность: внешние события и выполнение исследований отмечаются пользователем.']);
    expect(researchDescription(catalog, 'Research_Quartz_2_C', []).map(render)).toEqual([
      'Ветка MAM: Кварц.',
      'Родители — достаточно любого: Кварцевые кристаллы ИЛИ неизвестная связь в данных игры; есть неизвестная связь.',
      'Показ узла после любого: Кварцевые кристаллы; не отмечено.',
      'Не найдены узлы по координатам 3,1. Они не считаются выполненными.',
      'Условие открытия ветки связано с подбором предметов: Неогранённый кварц (1). События подбора в калькуляторе не отслеживаются.',
      'Список связей не подтверждает доступность: внешние события и выполнение исследований отмечаются пользователем.']);
    expect(recipeResearchReasons(catalog, 'silica', []).slice(0, 3).map(render)).toEqual([
      'Исследование «Кварц».', 'Исследование «Кремнезём»: родители: Кварц.', 'Исследование «Обработка боксита»: фаза: Основная часть.']);
    const progress = buildRecipeProgress(catalog);
    const place = (id: string) => [render(progress.get(id)!.section), render(progress.get(id)!.step)];
    expect(place('iron-plate')).toEqual(['Инструктаж · уровень HUB 0', 'Стартовые чертежи']);
    expect(place('alt-steel-screw')).toEqual(['Распределительная платформа · уровень HUB 3', 'Альт.: стальной винт']);
    expect(place('plastic')).toEqual(['Строительный док · уровень HUB 5', 'Переработка нефти']);
    const sections = new Set([...progress.values()].map(p => render(p.section)));
    for (const section of ['MAM · Кварц', 'MAM · Инопланетные технологии', 'Жёсткие диски · независимые или неизвестные условия']) expect(sections).toContain(section);
  });
});
