# Бэклог удобства, волна 2: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Реализовать NUM-1, BLD-1, RES-7, RES-4, RES-5 и SCH-2 из бэклога удобства: короткие числа, группы блока по ленте, возврат к построенному, виды «Проверка / Стройка», таблица сравнения вариантов и движение на схеме.

**Architecture:** Расчёт, проверка плана и отпечаток отметок не меняются: вся волна — показ уже рассчитанного `Result` и `ConstructionModel`. Новая логика живёт в чистых функциях (`packages/domain` — без React и локали, `apps/web/src` — с локалью), компоненты только выводят их результат. Состояние вида хранится в браузере по области фабрики (`constructionScope`), не в плане.

**Tech Stack:** TypeScript, React, Vitest (`renderToStaticMarkup`, без jsdom), Playwright, CSS-токены из `DESIGN.md`.

**Spec:** [docs/backlog.md](../backlog.md), пункты NUM-1, BLD-1, RES-7, RES-4, RES-5, SCH-2. Макеты приняты 2026-12-19; файлов макетов в репозитории нет, их содержание записано в пунктах.

**Ветка:** `claude/ux-backlog-wave2` от `master`.

## Решения плана, которых нет в бэклоге

Каждое можно отменить до начала задачи; после — это правка кода.

| № | Задача | Решение | Почему |
| --- | --- | --- | --- |
| Р1 | NUM-1 | Три знака получают числа плана на «Результатах», в инструкции, на табло, в карточках вариантов и в быстром заказе. Не меняются: поля ввода, «Что мешает выпуску?», дефицит поставок, партии, схемы разделителей, перечень изменений плана | Опыт — «проценты и выпуск»; в остальных местах число сверяют с введённым или ищут малую разницу |
| Р2 | NUM-1 | Число меньше 0,0005 показывается как «< 0,001», но копируется точным | Скопированный ноль был бы ложью, а «< 0,001» в игру не вставить |
| Р3 | NUM-1 | Если округлённая вверх частота выше предела плана, показывается и копируется сам предел | Возможно только при пределе с четырьмя и более знаками |
| Р4 | BLD-1 | Вместо кнопки — раскрывающаяся строка «Разделить на N групп» (`<details>`), состояние не запоминается | Тот же приём, что у остальных раскрытий экрана; с клавиатуры работает без своего кода |
| Р5 | BLD-1 | Если одна машина даёт больше ленты, деления нет и строки нет | Делить нечего; параллельные ленты у связи уже подписаны «×N» |
| Р6 | RES-7 | «Построено» — одна кнопка на группу зданий, а не на машину; внутри панели — один Tab и стрелки | До 120 клеток и десятки групп иначе стоят в порядке Tab перед «Дальше строим» |
| Р7 | RES-7 | Фильтр «Все / Построенные / Следующие» заменяет флажок «Подсветить: можно строить» и действует на схему и инструкцию сразу; не запоминается | «Следующие» — то же, что делал флажок |
| Р8 | RES-4 | Строка состояния в «Стройке» — раскрытие: внутри панели «Цель», «Энергия», «Сырьё» | «Клик раскрывает табло» из пункта |
| Р9 | RES-5 | Таблица — от 851 px ширины, уже — прежние карточки | В пункте «на широком экране»; 850 px — существующий перелом сетки вариантов |
| Р10 | RES-5 | Лучшее значение отмечено подписью «лучшее» и насыщенностью шрифта, без цвета | В `DESIGN.md` оранжевый — только действие и выбор, зелёный — статус решателя |
| Р11 | RES-5 | «Логистика» видна только при учёте конвейеров у всех вариантов: лент, разделителей и соединителей. «Переставить» — число построенных машин, которым в варианте нет места; видна при отметках у выбранного варианта | Без учёта конвейеров числа лент в результате нет |
| Р12 | SCH-2 | Движение — точки вдоль отрезков связи; при числе связей больше 60 — только на подсвеченных | `DESIGN.md` разрешает анимировать только `opacity`, `transform` и цвет; на заказе из 14 продуктов 122 связи |
| Р13 | SCH-2 | Флажок «Движение потоков» у схемы, запоминается в браузере; при `prefers-reduced-motion` движения нет | Бесконечное движение должно выключаться игроком |
| Р14 | SCH-2 | В `DESIGN.md` дописывается исключение: движение потоков на схеме показывает направление и относительный расход | Сейчас там «движение подтверждает смену состояния, а не украшает» |

## Global Constraints

- Общение и документация — на русском, идентификаторы — на английском.
- Новые тексты интерфейса добавляются одновременно в `apps/web/src/i18n/ru.tsx` и `en.tsx`; `tests/i18n-en.test.ts` сверяет ключи и арность.
- Комментарии — по разделу AGENTS.md «Комментарии в коде»: по умолчанию без них.
- Новое поле плана или настроек в этой волне не появляется. Новые ключи `localStorage` читаются терпимо: нет ключа, мусор или бросающее хранилище дают поведение по умолчанию.
- Не скрывается ни в одном виде: избытки, отходы, статус решателя, неизвестная энергия поставок. Результат не называется оптимальным без статуса решателя.
- Предметы/мин и м³/мин не складываются в одно число; средняя и пиковая МВт — два числа.
- Цвета, отступы и движение — только токенами `DESIGN.md`; анимируются только `opacity`, `transform` и цвет.
- Sankey не добавлять; число на линии связи не заменяется анимацией.
- Vitest: `MSYS_NO_PATHCONV=1 docker exec -w /repo asc-dev sh -c 'pnpm exec vitest run <файл>'`; типы — `pnpm typecheck` там же.
- Playwright — в образе `asc-test-runner:local`; `lazy-screens`, `report-cache` и `calculate-shortcut` запускать против сборки.
- Изменённый `expect` и удалённый тест перечисляются в отчёте задачи с причиной.
- Коммит после задачи — только если пользователь разрешил коммиты в ветку; push не делать.

## Review Focus

1. Группа, где одна машина даёт больше ленты (бур на богатом узле с разгоном): строки деления нет, экран не падает. → задача 2.
2. Число вида 0,0004 и отрицательный ноль после округления: «< 0,001» и «0», не «−0» и не пустая строка. → задача 1.
3. Отчёт, где расход источника выше лимита, а мощность выше бюджета (устаревший или приближённый план): строка состояния называет оба превышения текстом, а не только цветом. → задача 5.
4. Вариант, для которого `buildConstruction` бросает ошибку: в таблице сравнения у него «нет данных», остальные столбцы на месте. → задача 7.
5. Схема с циклом (переработка воды в алюминии): подсветка цепочки предмета завершается и не подсвечивает всю схему дважды. → задача 8.

---

### Task 1: NUM-1 — не больше трёх знаков

**Files:** Create `apps/web/src/displayNumber.ts`; Modify `apps/web/src/CopyNumber.tsx:15,28,33`, `Construction.tsx:53,72`, `ResultBoard.tsx:34,117`, `BuildingSummary.tsx:22`, `Results.tsx:130,140,145`, `ProductionVariants.tsx:78`, `QuickOrder.tsx:109,169`; Test `tests/display-number.test.ts`, `tests/ui/result-board.spec.ts`, `tests/ui/construction.spec.ts`

**Interfaces:** Produces

```ts
export const DISPLAY_DIGITS = 3;
export function roundDisplay(value: number): number;              // до 3 знаков, −0 → 0
export function roundClockUp(clock: number, limit: number): number; // вверх до 3 знаков
export function displayNumber(value: number): string;             // по активной локали
```

`CopyNumber` получает необязательный `clockLimit?: number`: с ним значение проходит `roundClockUp`, без него — `roundDisplay`.

- [ ] **Step 1: Падающие тесты** `tests/display-number.test.ts`:

```ts
expect(roundDisplay(3.14159)).toBe(3.142);
expect(Object.is(roundDisplay(-0.0001), 0)).toBe(true);
expect(roundClockUp(96.25, 100)).toBe(96.25);
expect(roundClockUp(33.33331, 100)).toBe(33.334);
expect(roundClockUp(75.0000000001, 100)).toBe(75);        // шум плавающей точки не поднимает частоту
expect(roundClockUp(99.9996, 100)).toBe(100);
expect(roundClockUp(133.33325, 133.3333)).toBe(133.3333); // Р3: предел с четырьмя знаками показывается и копируется целиком
expect(roundClockUp(180, 100)).toBe(180);                 // линия с частотой выше предела плана
expect(displayNumber(0.0004)).toBe('< 0,001');
expect(displayNumber(0)).toBe('0');
expect(displayNumber(1234.5678)).toBe('1 234,568');
```

  Последние три — при русской локали; для `en` — `'< 0.001'` и `'1,234.568'`.
- [ ] **Step 2:** запустить; ожидается ошибка импорта.
- [ ] **Step 3:** реализовать. `roundClockUp`: шум отсекается допуском `1e-9` до `Math.ceil`; если результат больше `limit`, а `clock` не больше `limit` — вернуть `limit`. `displayNumber`: `0 < |value| < 0.0005` → `'< '` + `formatNumber(0.001, 3)`, иначе `formatNumber(roundDisplay(value), 3)`.
- [ ] **Step 4:** `CopyNumber` показывает `displayNumber`, копирует `String` округлённого значения, а для `|value| < 0.0005` — точное (Р2); `ManualCopyField` показывает то же, что копируется. Частоты в `Construction.tsx:53` и `ResultBoard.tsx:117` получают `clockLimit={plan.settings.clock}`.
- [ ] **Step 5:** заменить `format(x, 4|6|8)` на `displayNumber` в местах из **Files** (в `ResultBoard.tsx:34` это помощник `rate`); в `BuildingSummary.tsx:22` и `QuickOrder.tsx:169` частота идёт через `roundClockUp`. Места из Р1 «не меняются» не трогать.
- [ ] **Step 6:** `tests/ui/result-board.spec.ts:402` — вместо `/^\d+,\d{4,}%$/` ожидать `/^\d+,\d{1,3}%$/` и что число на экране не меньше точной частоты; `tests/ui/construction.spec.ts:78` — поле ручного копирования показывает округлённое число. Оба изменения — в отчёт задачи.
- [ ] **Step 7:** `tests/display-number.test.ts`, `tests/building-summary.test.ts`, `tests/result-board.test.ts`, `tests/ui/construction.spec.ts`, `tests/ui/result-board.spec.ts`, `tests/ui/variants.spec.ts` — зелёные.

### Task 2: BLD-1 — группы блока по ленте

**Files:** Create `packages/domain/beltGroups.ts`, `apps/web/src/BeltGroups.tsx`; Modify `apps/web/src/Construction.tsx:58`, `Schematic.tsx:233`, стили `sections.css`, тексты `beltGroups.*`; Test `tests/belt-groups.test.ts`, `tests/ui/construction.spec.ts`

**Interfaces:** Produces

```ts
export interface BeltGroups {
  sizes: number[];                                   // по убыванию, разница не больше 1
  limiting: { itemId: string; direction: 'input' | 'output'; perMachine: number; capacity: number };
}
export function beltGroups(
  group: Pick<ConstructionGroup, 'count' | 'activeInputs' | 'activeOutputs'>,
  isFluid: (itemId: string) => boolean,
  transport: ConstructionModel['transport'],
): BeltGroups | null;
```

`BeltGroups.tsx`: `BeltGroups({ catalog, group, transport }: { catalog: Catalog; group: ConstructionGroup; transport: ConstructionModel['transport'] })` — возвращает `null`, когда `beltGroups` вернул `null`.

- [ ] **Step 1: Падающие тесты.** Поток одной машины — `active*` (в `construction.ts:71-73` это расход работающей машины):

```ts
const belt = { belt: { id: 'belt5', name: '', rate: 780 }, pipe: { id: 'pipe2', name: '', rate: 600 } };
const plates = { count: 77, activeInputs: [{ itemId: 'iron-ingot', rate: 30 }], activeOutputs: [{ itemId: 'iron-plate', rate: 20 }] };
expect(beltGroups(plates, () => false, belt)).toEqual({ sizes: [26, 26, 25],
  limiting: { itemId: 'iron-ingot', direction: 'input', perMachine: 30, capacity: 780 } });
expect(beltGroups({ ...plates, count: 26 }, () => false, belt)).toBeNull();            // 780/мин входит в одну ленту
expect(beltGroups({ ...plates, count: 27 }, () => false, belt)?.sizes).toEqual([14, 13]);
```

  Жидкость считается по трубе: 12 очистителей `alumina-solution` (вода 180 м³/мин, боксит 120/мин на машину), труба 600, лента 780 → вода допускает 3 машины, боксит 6 → `sizes: [3, 3, 3, 3]`, `limiting.itemId === 'water'`. Одна машина с выходом 1200/мин при ленте 780 → `null` (Р5). `count: 0` → `null`.
- [ ] **Step 2:** запустить; ожидается ошибка импорта.
- [ ] **Step 3:** реализовать: `perGroup = min по предметам floor(capacity / perMachine + 1e-9)`; `perGroup < 1` или `count <= perGroup` → `null`; `n = ceil(count / perGroup)`; размеры — `floor(count / n)`, первые `count % n` на одну больше. Предметы с нулевым расходом пропускать.
- [ ] **Step 4:** `BeltGroups` — `<details className="belt-groups">`; `summary` — «Разделить на {n} групп» (множественное число через `plural`); в теле — строка на группу: число машин и вход и выход группы по каждому предмету (`size × perMachine`, через `displayNumber`), ниже — «Теснее всего: {предмет}, {perMachine} на машину при {capacity}» с названием ленты или трубы из `transport`.
- [ ] **Step 5:** вставить в `step-details` инструкции после списка входов и выходов и под каждой конфигурацией в боковой панели схемы. При `model.beltRouting` не выводить.
- [ ] **Step 6: Тест отрисовки** в `tests/belt-groups.test.ts`: `renderToStaticMarkup` для 77 конструкторов содержит «Разделить на 3 группы» и «26»; для модели с `beltRouting` — пустую строку.
- [ ] **Step 7: Playwright** в `construction.spec.ts`: заказ 1540 железных пластин/мин при ленте `belt5` — строка есть у конструкторов, раскрывается клавишей Enter, на 390 px нет горизонтальной прокрутки страницы.

### Task 3: RES-7 — фильтр «Все / Построенные / Следующие»

**Files:** Create `packages/domain/buildFilter.ts`; Modify `apps/web/src/Results.tsx:62`, `Construction.tsx:20-24,43-77`, `Schematic.tsx:52,199,202,212,248`, тексты `construction.filter*`, удалить `schematic.readyOnly`; Test `tests/build-filter.test.ts`, `tests/ui/schematic.spec.ts`, `tests/ui/construction.spec.ts`

**Interfaces:** Produces

```ts
export type BuildFilter = 'all' | 'built' | 'next';
export function matchesBuildFilter(filter: BuildFilter, state: { built: number; ready: number }): boolean;
```

`Construction` получает `progress: ReturnType<typeof constructionDependencies> | null` (уже считается в `ResultBody`) и держит `useState<BuildFilter>('all')`; `Schematic` получает `filter: BuildFilter` и `onFilter: (filter: BuildFilter) => void` вместо собственного `readyOnly`.

- [ ] **Step 1: Падающие тесты:** `all` пропускает всё; `built` — только `built > 0`; `next` — только `ready > 0`; узел с `built: 2, ready: 1` проходит оба.
- [ ] **Step 2:** реализовать и запустить.
- [ ] **Step 3:** переключатель `segmented` с `aria-pressed` над вкладками «Инструкция / Схема». В инструкции группы, не прошедшие фильтр, не выводятся; на схеме — приглушаются (`muted`), как делал `readyOnly`; список готовых блоков `.schematic-ready-list` виден при `next`. Пустой результат — текст «Построенных зданий пока нет» или «Сейчас нечего строить: ждём поставок» и кнопка «Показать все».
- [ ] **Step 4: Playwright:** в `schematic.spec.ts` тесты на «Подсветить: можно строить» переводятся на кнопку «Следующие» (изменённые ожидания — в отчёт); новый тест: отметить группу, выбрать «Построенные» — в инструкции осталась только она; в боковой панели схемы кнопка «−» уменьшает счётчик на одну машину, счётчик инструкции меняется так же. Снятие отметки новым кодом не делается: его уже даёт `BuildMark adjustable` (`Schematic.tsx:229`), тест это закрепляет.

### Task 4: RES-7 — «Построено» ведёт к узлу

**Files:** Modify `apps/web/src/ResultBoard.tsx:79,96-100`, `styles/board.css:127-155`, тексты `resultBoard.builtGroup`; Test `tests/result-board.test.ts`, `tests/ui/result-board.spec.ts`

**Interfaces:** Consumes `onShow: (id: string) => void` (уже есть; `id` — идентификатор группы, `Schematic` находит узел через `holds`).

- [ ] **Step 1: Падающий тест отрисовки:** у панели «Построено» есть `role="group"` и по кнопке на каждую группу зданий; имя кнопки — «{здание}: построено {n} из {M}, показать на схеме»; ровно одна кнопка имеет `tabindex="0"`.
- [ ] **Step 2:** клетки и сегменты одной группы оборачиваются в `<button>`; контейнер перестаёт быть `aria-hidden`. Стрелки ←/→ и Home/End переводят фокус между кнопками (`tabindex` переходит вместе с фокусом), Enter вызывает `onShow(id)`.
- [ ] **Step 3: Playwright:** щелчок по группе открывает раздел «Построить», вкладку «Схема» и выделяет узел; Tab проходит панель «Построено» за одно нажатие; на заказе `largeOrder` сегменты остаются кнопками и не ниже 24 px.

### Task 5: RES-4 — виды «Проверка / Стройка»

**Files:** Create `apps/web/src/resultView.ts`, `apps/web/src/planStatus.ts`, `apps/web/src/PlanStatusLine.tsx`; Modify `apps/web/src/Results.tsx:34-63,84,124`, `ResultBoard.tsx:41-45,60-75,88-150`, `ProductionVariants.tsx:135`, `ParetoResults.tsx:57`, `styles/board.css`, тексты `results.view*` и `planStatus.*`; Test `tests/result-view.test.ts`, `tests/plan-status.test.ts`, `tests/ui/result-board.spec.ts`

**Interfaces:** Produces

```ts
export type ResultView = 'review' | 'build';
export const RESULT_VIEW_KEY = 'satisfactory:result-view:v1';   // { entries: { scope: string; view: ResultView }[] }, не больше 20
export function readResultView(storage: Storage | null, scope: string): ResultView | null;
export function writeResultView(storage: Storage | null, scope: string, view: ResultView): void;
export function defaultResultView(hasMarks: boolean): ResultView;  // есть отметки → 'build'

export interface PlanStatus {
  outputs: { itemId: string; rate: number; wanted: number | null; state: 'met' | 'short' | 'over' | 'free' }[];
  power: { average: number; peak: number; averageLimit: number | null; peakLimit: number | null;
    averageOver: boolean; peakOver: boolean; unknownImport: boolean };
  raw: { over: ResourceResult[]; full: ResourceResult[]; limited: number };
  surplus: ProductResult[];
  exports: ProductResult[];
}
export function planStatus(plan: Plan, result: Result, model: ConstructionModel): PlanStatus;
```

`Results` получает `variantTitle?: string`; `ResultBoard` — `view: ResultView`; `PlanStatusLine({ catalog, status, result, variantTitle, children })`, где `children` — панели «Цель», «Энергия», «Сырьё».

- [ ] **Step 1: Падающие тесты** `result-view.test.ts`: нет ключа, мусор в ключе и бросающее хранилище → `null`; запись и чтение по двум областям не смешиваются; 21-я область вытесняет самую старую; `defaultResultView(false) === 'review'`.
- [ ] **Step 2: Падающие тесты** `plan-status.test.ts` на собранном вручную `Result` (по образцу `tests/result-board.test.ts:15-29`). Режим заказа, цель 60 пластин/мин, выпуск 45 → `state: 'short'`; источник `rate: 300, limit: 240` попадает в `raw.over`; `rate: 239, limit: 240` — в `raw.full` (порог 0,98, как у `Meter`); `powerLimit: 100` при средней 150 → `averageOver`; внешняя поставка с `power: null` → `unknownImport`; `result.surplus` и `result.exports` передаются без потерь; режим максимума без `minRate` → `wanted: null`, `state: 'free'`.
- [ ] **Step 3:** реализовать обе функции. Сравнение выпуска с заказом вынести из `ResultBoard.tsx:66-75` в `planStatus.ts` (`EPSILON = 1e-6`, относительный допуск тот же) и использовать в обоих местах.
- [ ] **Step 4:** переключатель «Проверка / Стройка» (`segmented`, `aria-pressed`) в начале `ResultBody`. Вид — `readResultView(...) ?? defaultResultView(отметки есть)`; нажатие пишет выбор, после этого вид сам не меняется.
- [ ] **Step 5:** `ResultBoard` при `view === 'build'` выводит по порядку: `PlanStatusLine`, «Построено», «Дальше строим», «Завод по типам». «Проверка» — прежний порядок панелей без изменений.
- [ ] **Step 6:** `PlanStatusLine` — `<details className="plan-status">`. В `summary` одной строкой: название варианта, статус решателя (`statusText`), выпуск против заказа, средняя и пиковая МВт, сырьё. Нормальное состояние — обычный текст; каждое отклонение — словами и классом статуса: «не хватает 15/мин», «сырьё выше лимита: Железная руда», «средняя мощность выше бюджета», «энергия поставок неизвестна», «избыток: …», «отгрузка: …». Статус решателя виден всегда.
- [ ] **Step 7: Падающие тесты Playwright** на трёх планах (один продукт ~10 машин; ~80 машин; `largeOrder`): в «Стройке» на 1920×1080 заголовок раздела «Построить» лежит в пределах первого экрана; без отметок открывается «Проверка», после отметки и перезагрузки — «Стройка»; выбранная вручную «Проверка» переживает перезагрузку и новую отметку; строка состояния раскрывается с клавиатуры и показывает панель «Сырьё».
- [ ] **Step 8:** `tests/ui/result-board.spec.ts`, `tests/ui/motion.spec.ts`, `tests/ui/planner-layout.spec.ts`, `tests/ui/accessibility.spec.ts` — зелёные; изменённые ожидания — в отчёт.

### Task 6: RES-4 — разделы: память, вход с табло, справка

**Files:** Create `apps/web/src/resultSections.ts`; Modify `apps/web/src/Results.tsx:31,69-71,125-147`, `ResultBoard.tsx:88,133,142`, `AlternatesRanking.tsx:24-27`, `Construction.tsx:68,70,77`, тексты; Test `tests/result-sections.test.ts`, `tests/plan-results.test.ts`, `tests/ui/result-board.spec.ts`

**Interfaces:** Produces

```ts
export type ResultSectionId = 'build' | 'summary' | 'products' | 'exports' | 'sources' | 'energy' | 'alternates' | 'diagnostics';
export const RESULT_SECTIONS_KEY = 'satisfactory:result-sections:v1'; // { entries: { scope: string; open: ResultSectionId[] }[] }, не больше 20
export const DEFAULT_OPEN: readonly ResultSectionId[] = ['build'];
export function readOpenSections(storage: Storage | null, scope: string): ResultSectionId[];
export function writeOpenSections(storage: Storage | null, scope: string, open: ResultSectionId[]): void;
```

`Section` получает обязательный `id: ResultSectionId`; `ResultBoard` — `onOpenSection: (id: ResultSectionId) => void`.

- [ ] **Step 1: Падающие тесты:** нет ключа → `['build']`; неизвестные идентификаторы в сохранённом списке отбрасываются; пустой сохранённый список остаётся пустым (игрок свернул всё); области не смешиваются.
- [ ] **Step 2:** `Section` становится управляемым: `open` из состояния `ResultBody`, `onToggle` пишет в хранилище. «Показать на схеме» по-прежнему открывает «Построить».
- [ ] **Step 3:** заголовки панелей «Цель», «Энергия» и «Сырьё» — кнопки: открывают «Готовая продукция», «Энергия» и «Загрузка источников» и прокручивают к ним (`scrollIntoView`, без плавности при `prefers-reduced-motion`, как в `Results.tsx:56`).
- [ ] **Step 4:** «О модели» (`ModelNotes`, `Results.tsx:146`) выводится внутри «Диагностики» под её содержимым; отдельного раскрытия на экране результата нет. В карточках вариантов `ModelNotes` остаётся как есть.
- [ ] **Step 5:** постоянные пояснения уходят в `FieldHelp`: `results.linesHint` (`Results.tsx:131`), `construction.activeRatesHint`, `marksHint` (`:68`), `suppliersHint` (`:70`), `sinksHint` (`:77`), `alternatesRanking.hint` (`AlternatesRanking.tsx:26`). На виду остаются предупреждения о текущем расчёте: `powerEstimated`, `incompleteList`, `afterRecalculation`, `newResources`, `hiddenResources`.
- [ ] **Step 6: Тест отрисовки** в `plan-results.test.ts`: текст заметки модели стоит внутри `<details class="diagnostics">`; строка `linesHint` стоит внутри `field-help-body`.
- [ ] **Step 7: Playwright:** раскрытая «Энергия» остаётся раскрытой после перезагрузки и закрыта у другой фабрики; щелчок по заголовку «Сырьё» открывает «Загрузку источников»; тест порядка разделов (`result-board.spec.ts:46`) — зелёный без правки.

### Task 7: RES-5 — таблица сравнения вариантов

**Files:** Create `apps/web/src/variantComparison.ts`, `apps/web/src/VariantTable.tsx`; Modify `apps/web/src/ProductionVariants.tsx:70-124`, `styles/variants.css`, тексты `productionVariants.table*`; Test `tests/variant-comparison.test.ts`, `tests/ui/variants.spec.ts`

**Interfaces:** Produces

```ts
export type ComparisonGroup = 'key' | 'outputs' | 'cost' | 'logistics' | 'rebuild';
export interface ComparisonCell { value: number | null; best: boolean; delta: number | null }
export interface ComparisonRow {
  key: string; group: ComparisonGroup; itemId?: string; buildingId?: string;
  cells: ComparisonCell[]; equal: boolean;
  limitShare?: (number | null)[];               // сырьё: доля суммарного лимита
  added?: string[][]; removed?: string[][];     // рецепты: к выбранному варианту
  children?: ComparisonRow[];                   // здания: по типам
}
export interface VariantComparison { variantIds: string[]; baseId: string; rows: ComparisonRow[] }
export function compareVariants(catalog: Catalog, variants: ProductionVariant[], baseId: string,
  built?: { buildingId: string; recipeId?: string; count: number }[]): VariantComparison;
```

Ключи строк группы `key`, по порядку: `buildings`, `recipes`, `power`, `peak`, `raw:<itemId>` (сумма по источникам предмета), `weighted`. Во всех строках меньше — лучше, кроме `output:<itemId>`.

- [ ] **Step 1: Падающие тесты** на трёх собранных вручную вариантах (`Result` по образцу `tests/construction.test.ts:1-25`):
  - `buildings` равно `buildConstruction(...).materials.totalMachines` и включает бур и утилизатор; `children` — по типам зданий, сумма детей равна строке;
  - лучшее отмечено у минимума; при равенстве двух лучших отмечены оба; строка с одинаковыми значениями у всех — `equal: true`, `best` нет ни у кого;
  - `delta` считается к `baseId`, у самого выбранного — `null`;
  - два источника руды 120 и 60 с лимитами 240 и 60 → строка `raw:iron-ore` 180 и доля 0,6; источник без лимита → доля `null`;
  - вода и руда — две строки, суммарной строки нет;
  - вариант с `status: 'error'` или с бросившим `buildConstruction` → `value: null` во всех строках, остальные столбцы посчитаны (Review Focus 4);
  - `recipes`: вариант с рецептом `alt-x` вместо `x` → `added: ['alt-x']`, `removed: ['x']` к выбранному;
  - `rebuild` без `built` отсутствует; с `built` 10 конструкторов `plate` и вариантом на 6 → 4;
  - `logistics` отсутствует, если хотя бы у одного варианта нет `result.beltRouting`.
- [ ] **Step 2:** запустить; ожидается ошибка импорта.
- [ ] **Step 3:** реализовать. Взвешенное сырьё — существующий `weightedResources` из `ProductionVariants.tsx:19`, перенесённый в `variantComparison.ts`. Стоимость постройки — `materials.items`, одна строка на материал; при `complete === false` ячейка получает пометку «не вся». Логистика — число рёбер сетей `beltRouting.networks` и узлов `split` и `merge`.
- [ ] **Step 4:** `VariantTable`: шапка столбца — статус, название, подсказка и кнопка «Использовать вариант» (те же, что в карточке); первая графа — `th scope="row"`. Четыре ключевые строки видны сразу; `outputs` (только если различается), `cost`, `logistics`, `rebuild` — раскрываемыми группами строк; равные строки собраны в одну раскрываемую «Одинаково у всех · N». У `weighted` — пояснение веса в `FieldHelp`. Лучшее — класс `is-best` и подпись «лучшее» (Р10); разница — «+12 к выбранному», у базового столбца подпись «выбран».
- [ ] **Step 5:** базовый вариант — `solver.selected?.id`, если он среди решённых, иначе первый решённый. Отметки для `rebuild` — `useConstructionMarks` по модели выбранного варианта и `constructionScope`, свёрнутые в `built` через `buildingSummary`.
- [ ] **Step 6:** таблица видна от 851 px, карточки — до 850 px включительно; скрытое убирается `display: none`. Таблица лежит в `role="region"` с `tabIndex={0}` и собственной горизонтальной прокруткой, как `.pareto-table-scroll`.
- [ ] **Step 7: Playwright** в `variants.spec.ts`: на 1440 px видна таблица, на 390 px — карточки; «Использовать вариант» из шапки столбца принимает вариант; группа «Одинаково у всех» раскрывается с клавиатуры. Тесты, читавшие числа из карточек на широком экране, переводятся на таблицу — каждый в отчёт.

### Task 8: SCH-2 — цепочка предмета и прогресс на узле

**Files:** Create `packages/domain/schematicChain.ts`; Modify `apps/web/src/Schematic.tsx:51-52,135,212,229-242`, `SchematicNodeCard.tsx:56-90`, `schematic.css`, `styles/motion.css`, тексты `schematic.chain*`; Test `tests/schematic-chain.test.ts`, `tests/ui/schematic.spec.ts`, `tests/ui/motion.spec.ts`

**Interfaces:** Produces

```ts
export function itemChain(graph: Pick<SchematicModel, 'edges'>, itemId: string): { nodes: Set<string>; edges: Set<string> };
```

Цепочка — все связи с этим предметом, оба их конца и всё, что стоит выше производителей предмета по связям `flow`.

- [ ] **Step 1: Падающие тесты** на графе вручную (по образцу `tests/schematic.test.ts:11-33`): руда → слиток → пластина → изделие. `itemChain(graph, 'ingot')` содержит связи руды и слитка, узлы бура, плавильни и конструктора пластин и не содержит связь пластин; неизвестный предмет → пустые множества; граф с циклом A → B → A завершается, каждая связь входит один раз (Review Focus 5); связи `control` не входят.
- [ ] **Step 2:** реализовать обходом в ширину с множеством посещённых.
- [ ] **Step 3:** состояние `chainItem: string | null` в `SchematicView`. Кнопка «Показать цепочку: {предмет}» — у каждого выхода выбранного узла и в строке выбранной связи; «Сбросить цепочку» и Escape снимают. При заданном `chainItem` он заменяет подсветку выбора: `highlight(e)` — связь входит в цепочку, `muted` — узел не входит. Выбор узла цепочку не сбрасывает.
- [ ] **Step 4:** полоса прогресса на карточке обоих уровней: `<span className="schematic-built-bar" style={{ '--built-share': built / count }}>`, заполнение через `transform: scaleX`, переход `--motion-base`. Узлы без `parts` (поставка, продукт) полосы не получают. На уровне «Кратко» к имени карточки добавляется скрытый текст «построено n из M».
- [ ] **Step 5:** появление при отметке: класс `just-built` ставится, когда `nodeReadiness` сменился на `'built'` после первого вывода узла; `@keyframes schematic-built` — `from { opacity: .6; transform: scale(.97) }`, длительность `--motion-slow`. Узлы, построенные до открытия схемы, анимацию не получают.
- [ ] **Step 6: Playwright:** «Показать цепочку» оставляет непрозрачными только связи цепочки (`.dim` у остальных) и снимается Escape; полоса узла с 2 из 4 построенных имеет `--built-share: 0.5`; в `motion.spec.ts` — после отметки у узла есть анимация, при `reducedMotion: 'reduce'` `document.getAnimations()` пуст.

### Task 9: SCH-2 — движение потоков

**Files:** Create `apps/web/src/schematicMotion.ts`; Modify `apps/web/src/Schematic.tsx:142-157,199`, `schematic.css`, `styles/motion.css`, `DESIGN.md:260-266,281`, `docs/invariants.md` (раздел «Строительство и схемы»), тексты `schematic.motion*`; Test `tests/schematic-motion.test.ts`, `tests/ui/motion.spec.ts`

**Interfaces:** Produces

```ts
export const SCHEMATIC_MOTION_KEY = 'satisfactory:schematic-motion:v1';  // 'on' | 'off', по умолчанию 'on'
export const MOTION_EDGE_LIMIT = 60;
export function readMotion(storage: Storage | null): boolean;
export function writeMotion(storage: Storage | null, on: boolean): void;
export function flowSpeed(rate: number, maxRate: number): number;        // px/с: 24 + 72 × rate / maxRate
export function flowDots(points: Point[], speed: number): { x: number; y: number; dx: number; dy: number; seconds: number }[];
```

`maxRate` — наибольший расход среди связей `flow` той же среды (твёрдые и жидкости отдельно).

- [ ] **Step 1: Падающие тесты:** `flowSpeed(0, 100) === 24`, `flowSpeed(100, 100) === 96`, `flowSpeed(50, 0) === 24`; ломаная `(0,0) → (120,0) → (120,60)` при скорости 60 даёт две точки с `seconds` 2 и 1; отрезок нулевой длины пропускается; `readMotion` при отсутствии ключа, мусоре и бросающем хранилище — `true`.
- [ ] **Step 2:** реализовать.
- [ ] **Step 3:** в `visibleEdge` для связей `flow` — по `<circle className="flow-dot">` на отрезок с переменными `--dx`, `--dy` и длительностью; `@keyframes flow-run { from { transform: translate(0, 0); opacity: 1 } to { transform: translate(var(--dx), var(--dy)); opacity: 0 } }`, бесконечно, без задержек. Точки выводятся, когда движение включено и либо связей не больше `MOTION_EDGE_LIMIT`, либо `highlight(e)` верно при выбранном узле или цепочке. Подпись расхода на связи остаётся.
- [ ] **Step 4:** флажок «Движение потоков» рядом с фильтром; при `prefers-reduced-motion: reduce` точки не выводятся вовсе, флажок недоступен с пояснением «выключено настройкой системы».
- [ ] **Step 5:** `DESIGN.md`: в блоке `motion` и абзаце о движении — исключение из Р14 одной фразой и условия: только схема, только `transform` и `opacity`, выключается флажком и системной настройкой. `docs/invariants.md`, «Строительство и схемы»: число на связи остаётся при любом состоянии движения; порог 60 связей.
- [ ] **Step 6: Playwright** в `motion.spec.ts`: на малом плане у `.flow-dot` `animationName` не `none`; снятый флажок убирает точки и переживает перезагрузку; при `reducedMotion: 'reduce'` точек нет и `getAnimations()` пуст; на `largeOrder` без выбора точек нет, после выбора узла — только на его связях; подписи расхода видны во всех четырёх случаях.

### Task 10: Проверка волны

- [ ] **Step 1:** `impeccable polish` по изменённым экранам в границах принятых макетов; `impeccable audit` — клавиатура и 390 px для таблицы сравнения, панели «Построено» и строки состояния.
- [ ] **Step 2:** `pnpm typecheck`, `pnpm test`, `pnpm build`, полный Playwright на сборке.
- [ ] **Step 3:** проектный `pre-ship` и `local/pre-pr-checklist.md`.
- [ ] **Step 4:** `docs/STATUS.md` — раздел волны 2: что сделано, что проверено и что нет; `docs/backlog.md` — шесть пунктов переносятся в `docs/history/` после слияния, не раньше.
