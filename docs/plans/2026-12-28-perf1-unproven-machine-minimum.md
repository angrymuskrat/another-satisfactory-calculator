# PERF-1, часть 5: план реализации

> **Исполнителю:** задачи идут по порядку, каждая по TDD: падающий тест → запуск →
> код → запуск. Коммитов в плане нет: в этом репозитории коммит делается только
> по прямой просьбе пользователя.

**Цель:** «Экономия энергии» и «Проще построить» получают план от найденного
числа машин, когда минимум не доказан за свою долю срока, и честно об этом говорят.

**Устройство:** `confirmFirstTier` отдаёт найденный план первой ступени;
`solve` принимает его вместо решения ступени минимума и помечает бюджет
`unproven`; `solveVariants` даёт доказательству 0,3 остатка срока (0,6 при
продолжении) и передаёт
план двум вариантам; validator и тексты знают о пометке.

**Стек:** TypeScript, HiGHS (WASM), Vitest, Playwright, пакеты i18n `ru.tsx`/`en.tsx`.

**Спецификация:** [2026-12-28-perf1-unproven-machine-minimum-design.md](2026-12-28-perf1-unproven-machine-minimum-design.md)

## Общие ограничения

- Новое поле результата необязательно; его отсутствие читается как прежнее поведение.
- «Компактный», «Экономия редкого сырья», Парето, расчёт с конвейерами
  и одиночный `solve` в worker не меняются.
- Тесты модели — на настоящем HiGHS; обёртка вправе менять только статус ответа
  или опции, как `slowMachineMinimum` в [variants.test.ts](../../tests/variants.test.ts).
- Комментарии в коде — по правилам AGENTS.md; тексты интерфейса на двух языках.
- Запуск в контейнере: `VITE_CACHE_DIR=/tmp/vc node_modules/.bin/vitest run --configLoader runner <файл>`.

## На что смотреть при проверке

1. План первой ступени есть, а следующая ступень сразу упёрлась в срок: вариант
   показывает сам найденный план с пометкой и проходит validator. → задача 3.
2. Следующая ступень нашла план меньше N машин: validator принимает, пометка
   остаётся. → задача 2.
3. Результат без `unproven` (сохранённый раньше): подпись бюджета и проверка
   прежние. → задачи 2 и 5.
4. Продолжение: прежний проход недоказанный, новый доказал меньший минимум
   и прошёл меньше ступеней — берётся новый. → задача 4.
5. Добавка машин больше нуля и `recipesFirst`: предел считается от N по тем же
   формулам. → задача 3.

---

### Задача 1: допуск целочисленности — сделана

**Файлы:** `packages/solver/solve.ts` (опция `mip_feasibility_tolerance`
в `optimizeRaw`), `tests/machine-minimum.test.ts`.

- [x] Тест падал: `expected 219 to be 218`.
- [x] 1e-9 для целочисленных целей, 1e-10 для остальных; полный `vitest` — 3555 из 3555.

### Задача 2: пометка в типе и правило validator

**Файлы:** `packages/domain/types.ts` (`Result.machineBudget`), `packages/solver/validate.ts` (проверка бюджета машин);
тесты — `tests/variants.test.ts`, блок «бюджет машин вариантов».

**Интерфейс:** `Result.machineBudget?: { minimum: number; limit: number; used: number; unproven?: true }`.

- [x] **Шаг 1. Падающий тест** «недоказанный бюджет допускает план меньше найденного числа»:
  взять результат `solve` плана `ingots()` с `smoothPowerExtraMachines = 1`
  (доказанный, `used ≤ limit`), затем подделки:

  ```ts
  const loose = structuredClone(result);
  loose.machineBudget = { ...loose.machineBudget!, minimum: loose.machineBudget!.minimum + 1, limit: loose.machineBudget!.limit + 1 };
  expect(errors(loose)).toContain('validate.machineBudget');          // used < minimum без пометки
  loose.machineBudget.unproven = true;
  expect(errors(loose)).toEqual([]);                                   // с пометкой допустимо
  loose.machineBudget.limit += 1;
  expect(errors(loose)).toContain('validate.machineBudget');          // предел ≠ minimum + добавка
  ```

  Если у выбранного плана `used === limit`, взять добавку 2, чтобы `used < minimum + 1` было выполнимо.
- [x] **Шаг 2.** Запустить: первая проверка проходит, вторая падает (`validate.machineBudget`).
- [x] **Шаг 3.** Добавить поле в тип; в validator условие `used < budget.minimum` действует только без `budget.unproven`.
- [x] **Шаг 4.** `tests/variants.test.ts` и `tests/core-messages.test.ts` зелёные.

### Задача 3: `solve` строит бюджет от найденного плана

**Файлы:** `packages/solver/solve.ts`, `packages/domain/messages.ts`,
`apps/web/src/i18n/ru.tsx`, `apps/web/src/i18n/en.tsx`, `tests/coreMessageSamples.ts`;
тесты — `tests/variants.test.ts` (блок «общая первая ступень заказа»),
`tests/core-messages.test.ts`, `tests/i18n-en.test.ts`.

**Интерфейс:**

```ts
export type FirstTier = { proven: true } | { proven: false; incumbent?: Record<string, number> };
export function confirmFirstTier(catalog, input, highs, deadline): FirstTier;
export interface SolveOptions { /* … */ machineStart?: Record<string, number> }
```

`incumbent` — значения всех переменных модели из прерванного сроком ответа
HiGHS, прошедшие `model.accepts`. Новые коды сообщений с параметрами
`{ machines, limit }`: `solve.unprovenMachineMinimum` (сообщение результата),
`solve.smoothUnprovenBudget` и `solve.smoothUnprovenRecipesFirst` (порядок целей
в `solve.noteSmoothPower`).

Тексты (ru; en — тот же смысл, числа через `countParam`):

- `solve.unprovenMachineMinimum`: «Минимум машин не доказан: бюджет до {limit}
  машин отсчитан от найденного плана на {machines} машин. Продолжение поиска
  может его сузить.»
- `solve.smoothUnprovenBudget`: «Минимум машин не доказан; энергия минимизируется
  в бюджете до {limit} машин, отсчитанном от найденного плана на {machines} машин.»
- `solve.smoothUnprovenRecipesFirst`: то же начало, затем хвост существующего
  `solve.smoothRecipesFirst` о порядке «рецепты → машины → энергия» и о том,
  что более простой план вне бюджета не исключён.

- [x] **Шаг 1. Падающие тесты** в блоке «общая первая ступень заказа»
  (`ironPlates()`, `slowMachineMinimum`, `machineMinimumModel` уже есть):

  ```ts
  it('первая ступень отдаёт найденный план, если срок вышел раньше доказательства', () => {
    expect(confirmFirstTier(catalog, ironPlates(), highs, performance.now() + 20000)).toEqual({ proven: true });
    expect(confirmFirstTier(catalog, ironPlates(), highs, performance.now() - 1)).toEqual({ proven: false });
    const first = confirmFirstTier(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    expect(first.proven).toBe(false);
    expect(Object.keys((first as { incumbent?: object }).incumbent ?? {}).length).toBeGreaterThan(0);
  });
  it.each([['экономия энергии', (p: Plan) => { p.settings.smoothPowerExtraMachines = 2; }],
           ['проще построить', (p: Plan) => { p.settings.recipesFirst = { extraPercent: 10 }; }]])(
    'бюджет от найденного плана: %s', (_name, configure) => {
      const plan = ironPlates(); plan.settings.objective = 'smooth-power'; configure(plan);
      const first = confirmFirstTier(catalog, plan, slowMachineMinimum(Infinity), performance.now() + 20000);
      const result = solve(catalog, plan, highs, performance.now() + 20000,
        { retainConfirmed: true, machineStart: (first as { incumbent: Record<string, number> }).incumbent });
      expect(result.status).toBe('approximate');
      expect(result.message.code).toBe('solve.unprovenMachineMinimum');
      expect(result.machineBudget).toMatchObject({ unproven: true });
      expect(result.machineBudget!.limit).toBe(result.machineBudget!.minimum + /* добавка по формуле варианта */);
      expect(result.searchProgress?.machineMinimum).toBeUndefined();
      expect(result.searchProgress).toBeDefined();
      expect(validateResult(catalog, plan, result).errors).toEqual([]);
      expect(result.modelNotes?.map(n => n.code)).not.toContain('solve.smoothMachineBudget');
    });
  it('найденный план сам становится результатом, если на следующую ступень времени нет', () => {
    // тот же вызов solve со сроком performance.now() + 1: статус approximate, пометка, validator без ошибок
  });
  ```

  Существующий тест «подтверждение отличается от исчерпанного срока» заменяется
  первым из новых (те же два утверждения в новой форме ответа).
- [x] **Шаг 2.** Запустить: падают на форме ответа `confirmFirstTier` и на неизвестной опции.
- [x] **Шаг 3. Код.**
  - `timedValues` виден в `catch` функции `solve`; при `firstTierOnly` прерванный
    сроком допустимый ответ запоминается и возвращается как `incumbent`.
  - При `options.machineStart` и бюджете машин ступень минимума не решается:
    `values` — переданный план, он считается подтверждённым для старта следующей
    ступени, `minimum` — округлённое число машин плана, `completedTiers` остаётся 0.
    `routingAttempt.machineBudget` имеет приоритет, как сейчас.
  - `materialize` ставит `unproven: true` в `machineBudget`, выбирает новые заметки
    порядка целей. И обычный выход, и `recover` дают статус `approximate`,
    сообщение `solve.unprovenMachineMinimum` и `searchProgress` без `machineMinimum`.
  - Коды в `messages.ts`, тексты в `ru.tsx`/`en.tsx`, образцы в `coreMessageSamples.ts`.
- [x] **Шаг 4.** Тесты фраз: в `core-messages.test.ts` — точный русский текст
  `solve.unprovenMachineMinimum` для `{ machines: 12, limit: 13 }`;
  в `i18n-en.test.ts` — единственное число для `{ machines: 1, limit: 1 }`.
- [x] **Шаг 5.** `tests/variants.test.ts`, `tests/core-messages.test.ts`,
  `tests/i18n-en.test.ts`, `tests/warm-start.test.ts` зелёные.

### Задача 4: `solveVariants` — доля срока, передача плана, продолжение

**Файлы:** `packages/solver/variants.ts`; тесты — `tests/variants.test.ts`.

**Использует:** `FirstTier`, `SolveOptions.machineStart` из задачи 3.

- [x] **Шаг 1. Падающие тесты** в блоке «общая первая ступень заказа»:

  ```ts
  it('не доказана — «Экономия энергии» и «Проще построить» строятся от найденного плана', () => {
    const report = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    const byId = Object.fromEntries(report.variants.map(v => [v.id, v]));
    for (const id of ['economy', 'simple']) {
      expect(hasSolution(byId[id].result), id).toBe(true);
      expect(byId[id].result.machineBudget).toMatchObject({ unproven: true });
      expect(validateResult(catalog, byId[id].plan, byId[id].result).errors).toEqual([]);
    }
    expect(byId.maximum.result.searchProgress).toMatchObject({ completedTiers: 0 });
    expect(byId.maximum.result.machineBudget).toBeUndefined();
    expect(report.equivalent).toBe(false);
  });
  it('доказательству достаётся меньше половины срока', () => {
    // обёртка записывает time_limit первого вызова модели machineMinimumModel(ironPlates());
    // при сроке 20 с он не больше 7 с
  });
  it('продолжение: доказанный минимум вытесняет недоказанный', () => {
    const first = solveVariants(catalog, ironPlates(), slowMachineMinimum(Infinity), performance.now() + 20000);
    const second = solveVariants(catalog, ironPlates(), highs, performance.now() + 20000, undefined, first);
    for (const id of ['economy', 'simple']) {
      const result = second.variants.find(v => v.id === id)!.result;
      expect(result.machineBudget?.unproven).toBeUndefined();
      expect(validateResult(catalog, second.variants.find(v => v.id === id)!.plan, result).errors).toEqual([]);
    }
  });
  it('продолжение: недоказанный результат не вытесняет доказанный', () => {
    // первый проход на настоящем highs, второй — slowMachineMinimum(Infinity): пометки нет
  });
  ```

  Существующий тест «получает больше четверти срока, и „Экономия энергии“
  не остаётся без плана» переименовать в «„Экономия энергии“ не остаётся без
  плана при медленной первой ступени»: утверждения прежние, название перестаёт
  обещать долю срока. Причина — в описании PR.
- [x] **Шаг 2.** Запустить: первый и третий падают (вариант без плана).
- [x] **Шаг 3. Код.**
  - `SHARED_TIER_FRACTION = { first: 0.3, continued: 0.6 }`: в первом проходе
    остаток нужен вариантам, которые строятся и без доказательства; при
    продолжении без большей доли доказательство крупного заказа не закрывается
    (решение пользователя от 2026-12-28, тест «при продолжении доказательству
    достаётся больше половины срока»).
  - Найденный план общей ступени передаётся в `solve` всем вариантам после неё;
    действует он только там, где есть бюджет машин, то есть у `economy` и `simple`.
  - Выбор между прежним и новым результатом: до прежнего правила — доказанный
    бюджет лучше недоказанного; из двух недоказанных лучше меньший `minimum`.
    Саморевью уточнило: при равном минимуме прежний недоказанный план остаётся,
    если прошёл больше ступеней.
- [x] **Шаг 4.** `tests/variants.test.ts`, `tests/working-plans.test.ts`,
  `tests/simpler-build.test.ts`, `tests/variant-output-loss.test.ts` зелёные.

### Задача 5: подпись бюджета в карточках вариантов — сделана

**Файлы:** `apps/web/src/ProductionVariants.tsx` (строка `budget` карточки),
`apps/web/src/i18n/ru.tsx`, `apps/web/src/i18n/en.tsx` (рядом с `budgetNote`);
тест — `tests/ui/variants.spec.ts`, «подпись бюджета машин: …».

**Интерфейс:** `productionVariants.budgetNoteUnproven(machines: number): string` —
«Найденный план: {machines}, минимум не доказан. Включены добытчики, скважины
со спутниками и утилизаторы.»

Строка «Общий бюджет машин» есть только в карточках (ширина до 850 px). Широкая
таблица сравнения (`VariantTable`) бюджет не показывает; там о недоказанном
минимуме говорит сообщение результата в шапке столбца.

- [x] **Шаг 1. Тест Playwright** на ширине карточек, два сценария: ответ worker
  с `unproven` у `economy` — подпись «Найденный план: N, минимум не доказан»,
  без «Компактный вариант», в карточке текст сообщения; ответ без подмены —
  подпись прежняя.
- [x] **Шаг 2.** На сборке без правки интерфейса первый сценарий падает
  на тексте подписи, второй проходит.
- [x] **Шаг 3.** Подпись выбирается по `machineBudget.unproven`.
- [x] **Шаг 4.** `tests/ui/variants.spec.ts` и `tests/ui/quick-order.spec.ts`.

### Задача 6: замеры, документация, проверки

**Файлы:** `docs/invariants.md` (разделы «Решатель и независимая проверка»
и «Варианты, Парето и анализ»), `docs/STATUS.md`, `docs/backlog.md` (PERF-1),
спецификация (статус).

- [x] **Шаг 1. Замер.** Контрольный заказ и вариации без `computer`, `filter`,
  `supercomputer`; сроки 25 и 50 с; до (`origin/master`) и после; по одному
  прогону и тройка одновременных. Выполнено с отступлениями: машину делили
  чужие контейнеры (загрузка 2–10), в таблицу вошли варианты с планом и то,
  доказан ли минимум; число машин и энергия названы только для контрольного заказа.
- [x] **Шаг 2. Документы.** Инварианты: допуск целочисленности с обеими
  границами; общая ступень (доля 0,3, бюджет от найденного плана, пометка,
  правило продолжения) вместо фразы «найденный, но не доказанный план им
  показать нельзя». STATUS: раздел «PERF-1, часть 5» — сделано, проверено,
  не проверено, цена. Бэклог: статус PERF-1 и что осталось (ступень энергии,
  одиночный расчёт). Каждое утверждение сверить с кодом.
- [x] **Шаг 3. Проверки.** `tsc --noEmit`, полный `vitest`, сборка, полный
  Playwright на сборке; затем проектный `pre-ship` и `local/pre-pr-checklist.md`.
