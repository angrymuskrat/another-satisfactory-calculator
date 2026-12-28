# BLD-2. Число машин, кратное N: план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Игрок округляет число машин блока или всех блоков одного здания вверх до кратного N; выпуск и расход прежние, частота, мощность и стоимость пересчитаны.

**Architecture:** Чистая функция строит из результата решателя изменённый результат и отдаёт его той же независимой проверке, что и обычный план. Правка хранится в браузере в записи отметок постройки, под отпечатком расчётной модели, поэтому отметки остаются на месте. План, решатель, API и кеш отчёта не меняются.

**Tech Stack:** TypeScript, React, Vitest, Playwright.

**Spec:** [BLD-2](../history/2026-12-28-machine-multiples.md). **Статус:** согласован и слит 2026-12-25 ([PR 25](https://github.com/angrymuskrat/another-satisfactory-calculator/pull/25)).

## Подходы

| Где хранить | За | Против |
| --- | --- | --- |
| **Запись отметок в браузере — выбрано пользователем 2026-12-25** | живёт столько же, сколько отметки; формат плана прежний; не пересекается с REC-3 | после расчёта с другим планом правку надо нажать заново; не попадает в файл, ссылку и на другое устройство |
| Поле плана | переживает смену заказа, есть на других устройствах | меняет отпечаток плана и отчёта, нужен перенос отметок, идёт через автосохранение REC-3 |
| Кеш отчёта | рядом с результатом | пропадает при каждом расчёте, хранит только 10 отчётов |

## Решения, которых нет в бэклоге

| № | Решение | Почему |
| --- | --- | --- |
| Р1 | Хранится N для блока, а не итоговое число. Округление всегда от расчётного числа: после «кратно 5» нажать «кратно 4» — 77 → 80, а не 80 → 80 | Повторные правки не накапливаются |
| Р2 | N — целое от 2 до 100, поле начинается с 4 и общее для всех блоков до перезагрузки | Пример из опыта; верхняя граница защищает от опечатки |
| Р3 | «Ко всем» меняет все доступные блоки здания или ни одного. Существующие линии того же здания пропускаются, их число названо | Частичное применение трудно заметить |
| Р4 | Лимит числа зданий, лимиты средней и пиковой мощности, бюджет Somersloop и покрытие генерации — жёсткие: правка отклоняется, причина названа | Требование бэклога |
| Р5 | «Запас машин» варианта (`smoothPowerExtraMachines`, `recipesFirst`) правку не ограничивает | Это условие поиска решателя, а не число доступных зданий; иначе в «Компактном» с запасом 0 правка невозможна |
| Р6 | Если частота упёрлась в 1%, правка разрешена, а подсказка до нажатия называет долю работы | Так же ведёт себя расчёт: средняя мощность та же, пик выше и проверяется лимитом |
| Р7 | Возврат к меньшему числу снимает отметки машин сверх него; число снимаемых отметок названо до нажатия | Скрытые отметки всплыли бы при следующей правке |
| Р8 | Таблица и карточки вариантов, Парето, «Анализ» и оценка альтернатив показывают расчётные числа. Об этом сказано в плашке правки | Там сравниваются решения решателя |
| Р9 | Кнопки есть только в «Инструкции»; схема, табло, энергия, материалы и сводка показывают изменённые числа | Одно место правки |
| Р10 | ЧУДО-утилизаторы недоступны, как и добыча | Их частота не настраивается |

## Вид блока

```text
▸ Число машин, кратное N                        (свёрнуто у каждого блока)

▾ Число машин, кратное N
  Кратно [ 4 ]
  77 → 80 машин · 100% → 96,25% · 308 → 304,23 МВт
  ⚠ Отмечено построенными: 12. Им нужно выставить 96,25%.
  [Только этот блок]  [Ко всем конструкторам · 5 блоков]
```

Над результатом, пока есть правка: «Число машин изменено вручную: блоков 3, машин 212 → 224. Такой план не оптимален. Сравнение вариантов показывает расчётные числа.» и кнопка «Вернуть расчётные числа». После нажатия остаётся сообщение со списком блоков, где есть отметки, и их новой частотой.

## Global Constraints

- Не трогать `App.tsx`, `Worlds.tsx`, `Profiles.tsx`, `useWorldWorkspace.ts`, `styles.css`, `styles/worlds.css`: ими занят REC-3.
- Правки в `i18n/ru.tsx`, `i18n/en.tsx`, `docs/STATUS.md`, `docs/invariants.md` — точечные; ключи добавляются в оба языка.
- Запись отметок без поля `multiples` читается как «правки нет»; ключ `satisfactory:construction:v1` прежний.
- Изменённый результат имеет статус `approximate`, никогда `optimal`.
- Свой контейнер `asc-bld2` с этим worktree и своими томами, не больше 6 ядер, порт 5183. Контейнеры `asc-dev` и `asc-rec3` не трогать.
- Коммитов нет: шаг коммита в задачах опущен намеренно.

## Review Focus

1. Вкладка с прежней правкой ставит отметку после того, как другая вкладка изменила N: правка другой вкладки сохраняется. → задача 2.
2. Повреждённое `multiples` (0, 1,5, строка): явная ошибка чтения, запись не перезаписана. → задача 2.
3. Сохранённая правка больше не проходит проверку: показан расчётный план и причина, экран не падает. → задача 3.
4. N пустое, 0, 1, дробное, 101: кнопки выключены, причина видна. → задача 3.
5. Все машины уже кратны N: «Уже кратно 4», плашки правки нет. → задачи 1 и 3.

---

### Task 1: Пересчёт результата

**Files:**
- Create: `packages/solver/machineMultiples.ts`
- Modify: `packages/domain/messages.ts` (коды `machineMultiples.*`), `apps/web/src/i18n/ru.tsx`, `en.tsx`, `tests/coreMessageSamples.ts`
- Test: `tests/machine-multiples.test.ts`

**Interfaces — Produces:**

```ts
export type MachineMultiples = Record<string, number>;            // ConstructionGroup.id → N
export const MULTIPLE_MIN = 2, MULTIPLE_MAX = 100;
export type MultipleBlock = 'belts' | 'extraction' | 'sink' | 'generator' | 'existing' | 'fixedClock';
export function multipleBlock(plan: Plan, group: ConstructionGroup): MultipleBlock | null;
export type MultipleTarget = { groupId: string } | { buildingId: string };
/** N = null убирает правку; блоки, уже кратные N, в ответ не попадают. */
export function withMultiple(plan: Plan, model: ConstructionModel, current: MachineMultiples, target: MultipleTarget, multiple: number | null): MachineMultiples;
export function applyMachineMultiples(catalog: Catalog, plan: Plan, result: Result, multiples: MachineMultiples):
  { result: Result; errors: [] } | { result: null; errors: Message[] };
```

`applyMachineMultiples` меняет `installedMachines`, `clock` (`balancedClock`), `machines`, `power`, `powerMax` этапов и итоги `productionPower`, `power`, `installedPower`, `somersloops`, `generation.localPower/localPeak`, удаляет `machineBudget` и вызывает `validateResult` с планом без `smoothPowerExtraMachines` и `recipesFirst`. Пустая правка возвращает тот же объект результата. Лимит зданий и Somersloop проверяются до валидатора, чтобы назвать числа: `machineMultiples.buildingLimit {building, limit, needed}`, `machineMultiples.somersloops {limit, needed}`.

- [x] **Step 1: тесты.** План `smooth-power` из настоящего HiGHS или проверяемого вручную каталога:
  - 77 машин по 100%, 4 МВт, N = 4 → 80, частота 96,25, `productionPower` ≈ 304,23 (было 308); продукты, источники и `inputs`/`outputs` этапа равны прежним; материалов на 80 машин; статус `approximate`; `validateResult` без ошибок.
  - 80 машин, N = 4 → `withMultiple` вернул `{}`; 3 машины, N = 4 → 4; правка «5», затем «4» от 77 → 80.
  - 1 машина на 2%, N = 4 → 4 машины на 1%, доля работы 50%.
  - лимит здания 79 → ошибка с `limit: 79, needed: 80`; лимит 80 → успех; лимит, общий для двух блоков, учитывает сумму.
  - пик: лимит, который держится до правки и нарушается на 1%, → ошибка.
  - усилитель: 1 машина с 1 Somersloop, бюджет 1, N = 2 → ошибка; бюджет 2 → успех и `somersloops === 2`.
  - генерация: план с `selfSupply` после правки сборщика проходит `validateResult`.
  - `multipleBlock` для всех шести причин; `{ buildingId }` пропускает существующую линию.
  - план с `smoothPowerExtraMachines: 0` принимает правку.
- [x] **Step 2:** `pnpm exec vitest run tests/machine-multiples.test.ts` — падает: модуля нет.
- [x] **Step 3:** реализовать функции и сообщения на двух языках.
- [x] **Step 4:** тот же файл, `tests/messages.test.ts`, `tests/i18n-en.test.ts` — зелёные.

### Task 2: Хранение вместе с отметками

**Files:**
- Modify: `packages/domain/constructionProgress.ts`, `apps/web/src/useConstructionMarks.ts`
- Create: `apps/web/src/constructionStore.ts` (чтение и запись записей без React)
- Test: `tests/construction-store.test.ts`

**Interfaces — Produces:**

```ts
// constructionProgress.ts
export function clipBuilt(built: BuiltRanges, counts: Record<string, number>): BuiltRanges;
// constructionStore.ts
export type SavedState = { ranges: BuiltRanges; multiples: MachineMultiples };
export function readState(storage: Pick<Storage, 'getItem'>, model: ConstructionModel, scope: string): SavedState;
export function updateState(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, model: ConstructionModel, scope: string, change: (state: SavedState) => SavedState): SavedState;
// useConstructionMarks: к прежним полям
multiples: MachineMultiples;
setMultiples(change: (current: MachineMultiples) => MachineMultiples, accepts: (next: MachineMultiples) => boolean): void;
```

Хук всегда получает расчётную модель: по ней ищется запись, и старый список `ids` означает именно расчётное число машин. `multiples` пишется, только если не пусто.

- [x] **Step 1: тесты.** Старая запись без `multiples` → `{}` и прежние отметки; отметки 0–12 после правки 77 → 80 на месте, машин 12 из 80; старая запись `ids` при 80 машинах даёт 77 построенных; возврат 80 → 77 при 80 отметках даёт 77; два писателя: отметка из старой вкладки не стирает `multiples`; `multiples: { a: 0 }`, `1.5`, `'4'`, `101` → исключение, хранилище не изменено; запись без правки не содержит ключа `multiples`.
- [x] **Step 2:** тест падает: модуля нет.
- [x] **Step 3:** перенести чтение и запись из хука в `constructionStore.ts`, добавить поле.
- [x] **Step 4:** новый тест и `tests/result-board.test.ts` — зелёные.

### Task 3: Интерфейс

**Files:**
- Create: `apps/web/src/MachineMultiple.tsx` (раскрываемый блок и плашка)
- Modify: `apps/web/src/Results.tsx`, `Construction.tsx`, `apps/web/src/styles/sections.css`, `i18n/ru.tsx`, `i18n/en.tsx`
- Test: `tests/machine-multiple-ui.test.ts`, `tests/ui/machine-multiples.spec.ts`

**Interfaces — Consumes:** задачи 1 и 2.

`ResultBody` получает расчётные `model` и `result`, строит изменённые и передаёт их табло, инструкции и дочерним разделам; `children` становится функцией `(shown: { model, result }) => ReactNode`. У изменённой модели `fingerprint` расчётной: позиции карточек схемы не теряются. `AlternatesRanking` получает расчётный результат. Проверка предпросмотра выполняется только у раскрытого блока; поле N живёт вне состояния React, поэтому ввод не перерисовывает инструкцию. Панель занятых петлевиков стоит среди дочерних разделов: ей нужен изменённый результат.

Название здания в кнопке — словарь `machineMultiple.allOf` по ID здания: «Ко всем конструкторам», «сборщикам», «изготовителям», «плавильням», «литейным», «очистительным заводам», «упаковщикам», «смесителям», «ускорителям частиц», «преобразователям», «квантовым шифраторам»; неизвестный ID — «Ко всем зданиям «{название}»».

- [x] **Step 1: тесты Vitest** (`renderToStaticMarkup`): предпросмотр 77 → 80; предупреждение при отметках и его отсутствие без них; причина вместо кнопок для каждого `MultipleBlock`; выключенные кнопки при N из Review Focus 4; у каждого здания с рецептами в `catalog.json` есть своё название на обоих языках.
- [x] **Step 2: тест Playwright** `machine-multiples.spec.ts` на плане 7,5 усиленной пластины (2 сборщика на 75%): отметить блок, применить N = 4 только к блоку → 4 машины, 37,5%, 16,408 МВт, отметка «2 из 4», плашка видна; перезагрузка и расчёт сохраняют правку; «Вернуть расчётные числа» → 2 на 75%, «2 из 2»; «Ко всем конструкторам» меняет все блоки конструкторов и не трогает сборщик; лимит сборщиков 3 → отказ с числами; испорченная сохранённая правка → расчётный план и сообщение; всё с клавиатуры; 390 px без горизонтальной прокрутки.
- [x] **Step 3:** тесты падают; реализовать.
- [x] **Step 4:** новые тесты, `construction.spec.ts`, `result-board.spec.ts`, `schematic.spec.ts`, `accessibility.spec.ts` — зелёные.
- [x] **Step 5:** пройти `impeccable clarify` и `harden` по новому блоку.

### Task 4: Документы и полная проверка

**Files:** `docs/invariants.md` («Строительство и схемы»), `docs/STATUS.md`, `docs/backlog.md`, `marksHint` в обоих языках.

- [x] **Step 1:** инварианты: где живёт правка, что она меняет, какие лимиты жёсткие, статус `approximate`, расчётные числа в сравнении.
- [x] **Step 2:** `pre-ship`, затем `local/pre-pr-checklist.md`.
- [x] **Step 3:** `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:ui` на дереве со свежим `origin/master`; `git merge-tree` с веткой REC-3.
