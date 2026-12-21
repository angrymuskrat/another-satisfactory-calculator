# Бэклог удобства: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Реализовать принятые пункты бэклога удобства; этот файл подробно описывает волну 1.

**Architecture:** Расчётные правки живут в `packages/solver` и не меняют модель. Экранные — тонкие компоненты над уже проверенной `ConstructionModel`; вся новая логика выносится в чистые функции, которые тестирует Vitest.

**Tech Stack:** TypeScript, React, HiGHS WASM, Vitest, Playwright.

**Spec:** [docs/backlog.md](../backlog.md); вид экранов — принятые 2026-12-19 макеты, их содержание записано в пунктах бэклога. Закрытые пункты волны 1
перенесены в [историю](../history/2026-12-20-ux-backlog-wave1.md).

## Волны

| Волна | Пункты | Условие |
| --- | --- | --- |
| 1 | PERF-1 (повторы и сбой), BUG-2, RES-1, RES-2, RES-3, REC-2, SCH-1 | можно начинать |
| 2 | RES-4, RES-7, RES-5, SCH-2, NUM-1 | после волны 1 |
| 3 | TECH-1, 2, 3, 5, TECH-4, REC-1, RES-6 | TECH-3 требует файлов игры той же сборки |
| 4 | BLD-1, BLD-2, HUB-1, PERF-1 (стартовое решение) | макеты BLD приняты; HUB-1 ждёт согласования дизайна |

Волны 2–4 получают отдельные планы: их интерфейсы зависят от результата предыдущей.

## Global Constraints

- Общение и документация — на русском, идентификаторы — на английском.
- Новые тексты интерфейса добавляются одновременно в `i18n/ru.tsx` и `i18n/en.tsx`.
- Комментарии — по разделу AGENTS.md «Комментарии в коде»: по умолчанию без них.
- Новое поле плана или настроек необязательно; скрытая миграция запрещена.
- Не называть результат оптимальным без статуса решателя.
- Цвета, отступы и движение — только токенами из `DESIGN.md`.
- Vitest: `MSYS_NO_PATHCONV=1 docker exec -w /repo asc-dev sh -c 'pnpm exec vitest run <файл>'`; типы — `pnpm typecheck` там же.
- Playwright — в образе `asc-test-runner:local`. `lazy-screens`, `report-cache` и `calculate-shortcut` ждут собранные файлы и на dev-сервере падают всегда: их запускать против сборки.
- Коммит после задачи — только если пользователь разрешил коммиты в эту ветку; push не делать.

## Review Focus

1. Отчёт из кеша браузера без новых полей: экран открывается как раньше. → задача 3.
2. Правка плана во время расчёта: прежний результат виден, но не выдаётся за текущий. → задача 5.
3. Фабрика из сотен машин и всех видов зданий: сводка не теряет генераторы, добычу и утилизаторы. → задача 6.
4. Сохранённые ручные позиции карточек после смены уровня: карточка остаётся на месте. → задача 8.
5. «Закрытые» вместе с «Только альтернативные» без мира: пустой список с объяснением, а не ошибка. → задача 7.

---

### Task 1: PERF-1 — не решать одинаковую задачу дважды

**Files:** Create `packages/solver/memoizedHighs.ts`; Modify `packages/solver/variants.ts:21,59-65`; Test `tests/variants.test.ts`

**Interfaces:** Produces `memoizedHighs(highs: Highs): Highs`, где `Highs = Parameters<typeof solve>[2]`.

- [ ] **Step 1: Падающий тест** «не решает одну целочисленную модель повторно». Заказ 60 `iron-plate`/мин, рецепты `iron-ingot` и `iron-plate`, поток `iron-ore` 200. Обёртка считает тексты LP с `\nGenerals\n`:

```ts
for (const v of report.variants) {
  expect(v.result.steps.reduce((sum, s) => sum + s.installedMachines, 0)).toBe(6); // 3 конструктора по 20/мин и 3 плавильни по 30/мин
  expect(validateResult(catalog, v.plan, v.result).errors).toEqual([]);
}
expect(integerModels.length - new Set(integerModels).size).toBe(0);
```

- [ ] **Step 2:** запустить; ожидается `expected 4 to be 0`.
- [ ] **Step 3:** `memoizedHighs` — `Map` на один вызов `solveVariants`; ключ — текст LP и параметры без `time_limit`; хранить только ответы `Status === 'Optimal'`. Обернуть `highs` в начале `solveVariants`, рабочие планы идут через ту же обёртку.
- [ ] **Step 4: Падающий тест** «одинаковые незавершённые планы показаны один раз»: на `largeOrderFixture` со сроком 25 с у `economy` и `maximum` с `searchProgress` и равными планами `economy.sameAs === 'maximum'`, а `report.equivalent === false`.
- [ ] **Step 5:** в `refresh` сравнивать два варианта, если `searchProgress` есть у обоих или нет ни у одного; `equivalent` остаётся ложным, пока хотя бы у одного есть `searchProgress`. Оба варианта по-прежнему продолжаются.
- [ ] **Step 6:** `tests/variants.test.ts`, `tests/working-plans.test.ts`, `tests/simpler-build.test.ts`, `tests/variant-output-loss.test.ts` — зелёные.

### Task 2: PERF-1 — численный сбой не стирает проверенный план

**Files:** Modify `packages/solver/solve.ts:127-143,336-342`, `packages/solver/variants.ts:58`, `packages/domain/types.ts:165`, `apps/web/src/ProductionVariants.tsx:20,52,100`, тексты `solve.*` в `i18n/ru.tsx` и `i18n/en.tsx`, `tests/coreMessageSamples.ts`; Test `tests/variants.test.ts`

**Interfaces:** Produces `Result.searchProgress.stopped?: 'numeric'` и сообщение `solve.numericFailureWithPlan`.

- [ ] **Step 1: Падающий тест.** Обёртка над настоящим HiGHS отдаёт `{ Status: 'Infeasible', Columns: {} }` для всех вызовов после второй подтверждённой ступени варианта «Проще»; это внесение сбоя, решение остаётся от HiGHS:

```ts
expect(simple.result.status).toBe('approximate');
expect(simple.result.message.code).toBe('solve.numericFailureWithPlan');
expect(simple.result.searchProgress?.stopped).toBe('numeric');
expect(validateResult(catalog, simple.plan, simple.result).errors).toEqual([]);
```

- [ ] **Step 2: Падающий тест** «продолжение не пересчитывает сбой»: повторный `solveVariants(..., previous)` не обращается к HiGHS, и результат варианта не меняется.
- [ ] **Step 3:** `recover(reason: 'timeout' | 'numeric')`; сбой опознаётся по `error.detail?.code === 'solve.refinementNumericFailure'`. Для сбоя брать только `lastConfirmed`, не `timedValues`. Без подтверждённой ступени остаётся прежняя ошибка.
- [ ] **Step 4:** `remaining` в `variants.ts` и условие кнопки «Продолжить» исключают `stopped`. Заголовок карточки — «{вариант} · приближённо», а не «уточняется».
- [ ] **Step 5:** текст ru: «Решатель дал численный сбой на одной из последних ступеней. Показан последний проверенный план; продолжение поиска его не улучшит.» Английский — тот же смысл.
- [ ] **Step 6:** тесты задачи 1, `tests/core-messages.test.ts`, `tests/pareto.test.ts` — зелёные.

### Task 3: BUG-2 — в списке только то, чему нужен отвод

**Files:** Create `packages/solver/diagnoseResidues.ts`; Modify `packages/domain/types.ts` (`ProductionVariants`), `apps/web/src/solver.worker.ts:37`, `apps/web/src/ResidueHelp.tsx`, `apps/web/src/PlanResults.tsx`; Test `tests/residues.test.ts`, `tests/plan-results.test.ts`

**Interfaces:**
- Produces `diagnoseResidues(catalog: Catalog, plan: Plan, highs, deadline?: number): ProductResult[]`
- Produces `attachResidueDiagnosis(catalog, plan, highs, report: ProductionVariants): void` и `ProductionVariants.blockedResidues?: ProductResult[]`
- `ResidueHelp` получает `blocked?: ProductResult[]`

- [ ] **Step 1: Падающие тесты.** Включён только рецепт `fuel`, 300 `crude-oil`/мин, максимум `fuel`:

```ts
expect(diagnoseResidues(catalog, plan, highs)).toEqual([{ itemId: 'polymer-resin', rate: expect.closeTo(150, 6) }]);
```

  Второй случай: рецепты по умолчанию — в списке есть `polymer-resin` и нет `crude-oil`, `water`, `power-shard`. Третий: 60 железных пластин/мин из руды → `[]`.
- [ ] **Step 2:** LP по образцу `diagnoseSupply.ts`: дробные машины, источники в заданных пределах, свободный отвод каждого нецелевого предмета. Сначала максимум общей доли целей (в заказе не больше 1), затем при ней минимум мощности. Отвод больше `1e-6` идёт в ответ. Любая ошибка или не `Optimal` → `[]`.
- [ ] **Step 3:** `attachResidueDiagnosis` вызывается после `attachSupplyDiagnosis` и только при нулевом выпуске без `supplyGaps` и рабочих планов.
- [ ] **Step 4:** `ResidueHelp`: непустой `blocked` заменяет список `residueCandidates`; один предмет — строка «Остаётся без назначения: … /мин» вместо выпадающего списка. Нет поля (отчёт из кеша) или оно пустое — прежнее поведение. Оба случая — в `tests/plan-results.test.ts`.

### Task 4: RES-1 — копирование на табло

**Files:** Create `apps/web/src/CopyNumber.tsx` (перенос из `Construction.tsx:18-28`); Modify `Construction.tsx`, `Results.tsx:14`, `ResultBoard.tsx:99-104`; Test `tests/ui/result-board.spec.ts`

- [ ] **Step 1: Падающий тест Playwright:** у «Дальше строим» клик по частоте кладёт число в буфер и показывает «Скопировано»; то же для числа машин и первого потока.
- [ ] **Step 2:** заменить вывод частоты, числа готовых машин и потоков на `CopyNumber`. Разрядность не менять: ею занимается NUM-1.
- [ ] **Step 3:** `result-board.spec.ts`, `construction.spec.ts`, `accessibility.spec.ts` — зелёные.

### Task 5: RES-3 — устаревший план остаётся на экране

**Files:** Modify `apps/web/src/Results.tsx:75-131`, `ProductionVariants.tsx`, `PlanResults.tsx`, тексты `results.stale*`; Test `tests/plan-results.test.ts`, `tests/ui/planner.spec.ts`

**Interfaces:** `Results` получает `onRecalculate?: () => void`. Его `plan` уже является снимком `selected.plan`, по которому получен результат: модель строить из него.

- [ ] **Step 1: Падающий тест** (отрисовка `PlanResults` с `stale: true` и выбранным вариантом): есть «План рассчитан для прежних настроек», кнопка «Пересчитать», табло и раздел «Построить»; при источнике 300 вместо 240 в текущем плане на экране остаётся предел 240.
- [ ] **Step 2:** убрать `stale` из условий модели и содержимого. Плашка `role="status"` стоит первой. «Принять вариант», «Разрешить в плане» и помощь с побочными продуктами при `stale` недоступны: они меняли бы новый план по старому расчёту.
- [ ] **Step 3: Падающий тест Playwright:** после правки источника отметка машины сохраняется и видна после возврата прежнего значения.
- [ ] **Step 4:** обновить ожидания «Требуется пересчёт» в `tests/ui`; каждое изменённое ожидание перечислить в отчёте задачи с причиной.

### Task 6: RES-2 — сводка по типам зданий

**Files:** Create `packages/domain/buildingSummary.ts`, `apps/web/src/BuildingSummary.tsx`; Modify `ResultBoard.tsx`, `Results.tsx` (раздел «Сводка фабрики»), стили табло; Test `tests/building-summary.test.ts`, `tests/ui/result-board.spec.ts`

**Interfaces:** Produces

```ts
interface BuildingSummaryRow { buildingId: string; kind: ConstructionGroup['kind']; count: number; built: number;
  groups: { id: string; name: Message; count: number; built: number; clock: number }[] }
buildingSummary(model: ConstructionModel, built: BuiltRanges): BuildingSummaryRow[]
```

- [ ] **Step 1: Падающие тесты:** сумма `count` равна `model.materials.totalMachines`; добыча, генераторы и утилизатор присутствуют; два рецепта в конструкторах дают одну строку с двумя группами; отметка 2 из 3 машин даёт `built === 2`.
- [ ] **Step 2:** порядок строк — производство, добыча, утилизация; внутри по убыванию `count`, затем по `buildingId`. `built` считать через `builtCount`.
- [ ] **Step 3:** на табло — иконка, название, «построено / всего»; раскрытие (`<details>`) показывает рецепты с числом и частотой. Ниже — стоимость из `model.materials`; при `complete === false` указать, для скольких машин стоимость неизвестна.
- [ ] **Step 4:** Playwright: раскрытие с клавиатуры; нет горизонтальной прокрутки на 390 px.

### Task 7: REC-2 — фильтры рецептов без дублей

**Files:** Modify `apps/web/src/recipeCatalog.ts`, `Recipes.tsx:21-53,106,124-125`, тексты `recipes.filter*`; Test `tests/recipes.test.ts`, `tests/ui/recipes-layout.spec.ts`

**Interfaces:** Produces `type RecipeState = 'all' | 'available' | 'enabled' | 'disabled' | 'closed'` и `matchesState(availability: ReturnType<typeof recipeAvailability>, state: RecipeState): boolean`.

- [ ] **Step 1: Падающие тесты** `matchesState`: закрытый, но включённый рецепт проходит `closed` и `enabled`, но не `available`; открытый включённый рецепт при выключенном здании проходит `enabled`, но не `available`.
- [ ] **Step 2:** список «Состояние» из пяти значений, отдельный флажок «Только альтернативные». Убрать «Скрыть закрытые», «Открытые» и «Альтернативные» из списка. Счётчик «Фильтры · N» и `narrowed` учитывают флажок.
- [ ] **Step 3:** у «Доступных» пояснение: «Рецепт открыт и включён, его здание открыто и включено». Пустой список называет причину и даёт кнопку «Сбросить фильтры».
- [ ] **Step 4:** Playwright: «Закрытые» и «Только альтернативные» вместе без мира показывают пустое состояние; сброс возвращает все рецепты.

### Task 8: SCH-1 — уровень карточек вручную

**Files:** Create `apps/web/src/schematicDetail.ts`; Modify `Schematic.tsx:31-33,64-76,91-100`, `SchematicNodeCard.tsx:53`, `schematic.css`, тексты `schematic.*`, `docs/invariants.md` (раздел «Строительство и схемы»); Test `tests/schematic-detail.test.ts`, `tests/ui/schematic.spec.ts`

**Interfaces:** Produces `type SchematicDetail = 'full' | 'brief'`, `readDetail(storage: Storage | null): SchematicDetail`, `writeDetail(storage: Storage | null, detail: SchematicDetail): void`; ключ `satisfactory:schematic-detail:v1`.

- [ ] **Step 1: Падающие тесты:** нет ключа, неизвестное значение и бросающее хранилище дают `'brief'`; запись затем чтение возвращает выбранное.
- [ ] **Step 2:** `'full'` → раскладка `close`, `'brief'` → `medium`. Удалить `levelOf`, `simple`, `NODE_TITLE_PX`, `READABLE_PX` и связанные стили. Переключатель «Подробно / Кратко» — рядом с масштабом.
- [ ] **Step 3:** `minZoom` и «Уместить» считаются по раскладке текущего уровня. Смена уровня сохраняет масштаб и место выбранного узла, без выбора — центр экрана: логика `zoomAnchor` переносится с масштаба на смену уровня.
- [ ] **Step 4: Падающие тесты Playwright:** масштаб 60 → 120% не меняет состав карточки; выбор переживает перезагрузку; карточка с ручной позицией после «Кратко → Подробно → Кратко» стоит в той же точке.
- [ ] **Step 5:** обновить в `docs/invariants.md` абзацы о двух раскладках и переходе через 100%.

### Task 9: Проверка волны

- [ ] **Step 1:** `impeccable polish` по изменённым экранам, только в границах принятых макетов.
- [ ] **Step 2:** `pnpm typecheck`, `pnpm test`, `pnpm build`, полный Playwright.
- [ ] **Step 3:** `pre-ship` и `local/pre-pr-checklist.md`; статусы пунктов в `docs/backlog.md` и `docs/STATUS.md`.
