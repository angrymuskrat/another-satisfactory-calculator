# AMP-1. Запас петлевиков на завод: план реализации

**Цель:** поле «Доступно петлевиков» видно на экране «Технологии», а результат
показывает, куда расчёт поставил петлевики, почему остался остаток и что
изменится без них.

**Подход:** модель решателя, формат плана и API не меняются. Поле переезжает
из `Expansion.tsx` в третью панель `Technologies.tsx`. Строка «Петлевиков
занято» в результатах заменяется разделом «Петлевики»: итог, таблица
размещения из модели строительства, строка об остатке по статусу решения
и сравнение по кнопке — новый вид анализа `amplifiers` в существующем
worker анализа.

**Стек:** TypeScript, React 19, Vitest, Playwright, HiGHS в worker.

**Спецификация:** [бэклог, AMP-1](../backlog.md) и принятый макет
`.impeccable/mocks/amp-1.html` (личный файл, в репозитории его нет; тексты
и состояния из него перенесены в этот план).

## Общие ограничения

- `plan.somersloopBudget` остаётся необязательным полем плана; отсутствие
  читается как 0. Сохранённые планы, файлы и ссылки не переписываются.
- Запас — потолок: тратить его целиком не требуется. Правила «в самую дорогую
  цепочку» нет, место выбирает цель плана.
- Статус «оптимальный» называется только при `result.status === 'optimal'`;
  приближение подписано как приближение.
- Тексты — в обоих пакетах `ru.tsx` и `en.tsx`; названия рецептов и зданий —
  через `gameName`.
- Коммиты — только по прямой команде пользователя, шагов «commit» в плане нет.
- Тесты без чтения исходников regex-ом и без заглушек вместо HiGHS.

## На что смотреть при ревью

1. Мир закрыл усилитель, а в старом плане запас больше нуля: расчёт падает
   с `availability.amplifiersLocked`. Поле обязано остаться видимым, иначе
   запас нечем обнулить (задача 1).
2. Петлевики стоят только в построенных линиях, запас равен 0: раздел
   показывает «N из 0» и таблицу, строки об остатке нет (задача 2).
3. Сравнение при линиях с петлевиками: нулевой запас без снятия петлевиков
   с линий даёт невыполнимую модель, а не «план без петлевиков» (задача 3).
4. План без петлевиков невыполним или не досчитан: таблица разницы
   не рисуется по пустому результату, статус назван словами (задачи 3 и 4).
5. Устаревший отчёт (план уже изменён): кнопки сравнения нет, чтобы второй
   расчёт не сравнивался с числами другого плана (задача 4).

---

## Задача 1. Поле на экране «Технологии»

**Файлы:**
- Изменить: `apps/web/src/Technologies.tsx`, `apps/web/src/Expansion.tsx:18`,
  `apps/web/src/i18n/ru.tsx`, `apps/web/src/i18n/en.tsx`,
  `apps/web/src/styles/layout.css:1318`, `apps/web/src/styles/responsive.css`
- Создать: `packages/domain/amplifierStock.ts`
- Тесты: `tests/amplifier-stock.test.ts`, `tests/ui/amplifiers.spec.ts`,
  правка `tests/ui/p2.spec.ts:50-51`

**Интерфейсы:**
- Создаёт: `amplifierStockVisible(plan: Plan): boolean` — `true`, если мира
  нет, в мире открыт `p2:production-amplifier` или `plan.somersloopBudget > 0`;
  `amplifiersLockedInWorld(plan: Plan): boolean` — мир есть и усилитель закрыт.

- [ ] Тест `tests/amplifier-stock.test.ts`: без мира — видно; мир с открытым
  усилителем — видно; мир без него и запас 0 или отсутствует — скрыто; мир
  без него и запас 3 — видно, `amplifiersLockedInWorld` — `true`.
- [ ] Запустить `pnpm test tests/amplifier-stock.test.ts` — падает, модуля нет.
- [ ] Написать `amplifierStock.ts`.
- [ ] Playwright `tests/ui/amplifiers.spec.ts`, «поле на Технологиях»:
  на «Технологиях» панель «Усилители» третья в `.technology-controls`; поле
  с меткой «Доступно петлевиков» принимает 4 и после перезагрузки страницы
  показывает 4; на экране целей в блоке расширения поля «Бюджет петлевиков»
  нет; в мире без усилителя панели нет; при 390 px нет горизонтальной
  прокрутки.
- [ ] `Technologies.tsx`: третья `section.panel` с заголовком
  `t.technologies.amplifiers` («Усилители»), `NumberField` с меткой
  `t.technologies.somersloopsAvailable` («Доступно петлевиков»), `step={1}`,
  `max={1000000}`, подсказка `t.technologies.amplifiersHint`: «Сколько
  петлевиков вы отдаёте этому заводу. Расчёт сам выбирает машины и может
  поставить не все. Полностью усиленная машина выпускает вдвое больше
  и потребляет вчетверо больше энергии.» (сверено:
  `BOOST_POWER_EXPONENT = 2`, `gameMechanics.ts:8`). При
  `amplifiersLockedInWorld` — подсказка `t.technologies.amplifiersLocked`:
  «В мире усилители производства не открыты: с таким запасом расчёт
  не запустится. Обнулите запас или отметьте открытие в мире.»
- [ ] `Expansion.tsx`: убрать строку 18. Заголовок блока «Расширение фабрики
  и усилители» и `distributionHint` остаются: петлевики построенных линий
  задаются здесь. Ключи `expansion.somersloopsAvailable`
  и `expansion.somersloopBudget` удалить из обоих пакетов.
- [ ] CSS: `.technology-controls` — `repeat(auto-fit, minmax(280px, 1fr))`:
  три колонки на широком экране, две без панели усилителей, одна ниже
  существующей границы 720 px.
- [ ] `tests/ui/p2.spec.ts:50-51`: запас обнуляется на «Технологиях», ожидание
  «Заказ невыполним» прежнее.
- [ ] Запустить оба Vitest-файла и `pnpm test:ui amplifiers p2` — проходят.

## Задача 2. Раздел «Петлевики»: итог, размещение, остаток

**Файлы:**
- Создать: `packages/domain/amplifierPlacement.ts`,
  `apps/web/src/AmplifierReport.tsx`
- Изменить: `apps/web/src/Results.tsx:159,194,199`, пакеты i18n, стили
- Тесты: `tests/amplifier-placement.test.ts`, `tests/amplifier-report.test.ts`

**Интерфейсы:**
- Создаёт:
  ```ts
  export interface AmplifierRow { id: string; recipeId: string; buildingId: string; name: Message; count: number; perMachine: number; total: number }
  export function amplifierPlacement(production: readonly ConstructionGroup[]): AmplifierRow[]
  export type AmplifierRemainder = { kind: 'none' } | { kind: 'optimal' | 'approximate'; left: number }
  export function amplifierRemainder(status: 'optimal' | 'approximate', used: number, budget: number): AmplifierRemainder
  ```
  `amplifierPlacement` берёт группы с `somersloops > 0`, `total = count × perMachine`,
  порядок — по убыванию `total`, затем по `id`. `amplifierRemainder` даёт
  `none` при `used >= budget`.
- `AmplifierReport({ catalog, plan, result, production, stale })`:
  `production` — `model.production` или `null`, когда модели строительства нет.

- [ ] Тест размещения на HiGHS (фикстура из `tests/p2.test.ts`): запас 1,
  цель «максимум выпуска» — одна строка, `total` равен `result.somersloops`;
  запас 0 — пустой список; построенная линия с 1 петлевиком на 2 машинах —
  строка с `count 2`, `perMachine 1`, `total 2`. Сумма `total` всегда равна
  `result.somersloops`.
- [ ] Тест остатка: `('optimal', 6, 10)` → `{ kind: 'optimal', left: 4 }`;
  `('approximate', 6, 10)` → `approximate, 4`; `(…, 10, 10)` и `(…, 2, 0)` → `none`.
- [ ] Запустить — падают; написать `amplifierPlacement.ts`; проходят.
- [ ] Тест отрисовки `tests/amplifier-report.test.ts` через
  `renderToStaticMarkup` и настоящий расчёт: заголовок «Петлевики», «6 из 10
  занято» по числам результата, таблица с колонками «Рецепт», «Машин»,
  «На машину», «Всего»; при остатке и `optimal` — «Осталось 4. При цели
  «…» они не улучшают план.»; при `approximate` — «Осталось 4. Расчёт
  не доведён до конца: размещение может быть не лучшим.»; при `used === 0`
  и `optimal` — «При цели «…» петлевики не улучшают план.» без таблицы;
  запас 0 и петлевиков нет — пустая разметка; `production === null` —
  только итог.
- [ ] `AmplifierReport.tsx`: `section.panel` с `h3`, значком статуса
  (`statusText`), итогом, таблицей в `.table-scroll` (под названием рецепта —
  название здания), строкой остатка. Название цели: `plan.mode === 'maximize'`
  → «максимум выпуска», иначе по `settings.objective`: «меньше энергии»,
  «ровная нагрузка», «меньше сырья», «меньше зданий» (новые ключи
  `results.amplifiers.goal*`). При цели `power` и `used === 0` добавляется
  «: усиленная машина потребляет вчетверо больше».
- [ ] `Results.tsx`: функция `somersloops` и оба её вызова заменяются
  на `AmplifierReport`; ключ `results.somersloops` удаляется.
- [ ] Playwright, «размещение в результатах»: план из `p2.spec.ts`
  со старым конструктором — раздел «Петлевики», строка «Старый конструктор»,
  `1 из 1 занято`.
- [ ] Запустить Vitest-файлы задачи и `pnpm typecheck` — проходят.

## Задача 3. Анализ «без петлевиков»

**Файлы:**
- Изменить: `packages/solver/analysis.ts:13,236`, `packages/domain/messages.ts`,
  пакеты i18n (`analysis.withoutAmplifiers`, `analysis.noteAmplifiers`),
  `tests/coreMessageSamples.ts`
- Тест: `tests/analysis.test.ts`

**Интерфейсы:**
- Создаёт: `AnalysisRequest` дополняется `{ kind: 'amplifiers' }`; отчёт
  содержит один вариант `id: 'no-amplifiers'`, рассчитанный по
  `withoutAmplifiers(plan: Plan): Plan` (экспорт из `analysis.ts`): копия
  плана с `somersloopBudget: 0` и `somersloops: 0` у каждой линии.
  `baseline` — исходный план. Срок — общий срок worker для прочих видов, 20 с.

- [ ] Тест: фикстура `analysis.test.ts`, режим `target`, цель `buildings`,
  заказ на 40 пластин/мин (2 конструктора без усиления), запас 1 при одном
  слоте конструктора. Ожидания, вычисленные вручную: с петлевиком —
  1 машина, 16 MW (4 × 2²); без — 2 машины, 8 MW; руда 60/мин в обоих;
  `comparison.physical.production` = `{ before: 1, after: 2 }`,
  `comparison.power` = `{ before: 16, after: 8 }`; исходный план не изменён.
  Перед написанием сверить слоты и мощность фикстуры с `gameMechanics.ts`
  и поправить числа примера, если слотов у «constructor» в фикстуре нет.
- [ ] Тест: линия с 1 петлевиком, `locked`, запас 1 — вариант выполним
  (`hasSolution`), а не `infeasible`.
- [ ] Тест: заказ, выполнимый только с усилением (источник ограничен) —
  вариант `infeasible`, `comparison === null`, `report.complete === true`.
- [ ] Запустить — падают; добавить ветку `amplifiers` и `withoutAmplifiers`;
  проходят, вместе с `tests/core-messages.test.ts`.

## Задача 4. Кнопка «Сравнить без петлевиков»

**Файлы:**
- Создать: `apps/web/src/amplifierComparison.ts`
- Изменить: `apps/web/src/AmplifierReport.tsx`, пакеты i18n, стили
- Тесты: `tests/amplifier-comparison.test.ts`, `tests/ui/amplifiers.spec.ts`

**Интерфейсы:**
- Потребляет: `AnalysisReport` вида `amplifiers` из задачи 3,
  `useAnalysis(catalog, plan, 'amplifiers')`.
- Создаёт:
  ```ts
  export interface AmplifierDeltaRow { id: 'machines' | 'power' | 'peak' | `out:${string}` | `item:${string}`; itemId?: string; withAmplifiers: number; without: number }
  export function amplifierComparisonRows(report: AnalysisReport): AmplifierDeltaRow[] | null
  ```
  `null`, если у базового расчёта или варианта нет решения. Порядок строк:
  выпуск по предметам, если он изменился; машины (`physical.total`), сырьё по предметам (расход источников сложен
  по `itemId`, только с ненулевым расходом хотя бы в одном плане), средняя
  мощность (`power`), пиковая (`installedPower`).

- [ ] Тест строк на отчёте из задачи 3: машины 1 и 2, руда 60 и 60,
  средняя мощность 16 и 8; два источника одной руды складываются в одну
  строку; вариант `infeasible` → `null`.
- [ ] Запустить — падает; написать `amplifierComparison.ts`; проходит.
- [ ] `AmplifierReport.tsx`: кнопка «Сравнить без петлевиков» видна, когда
  `!stale`, `used > 0` и сравнение не открыто. Во время расчёта — «Считаем
  тот же заказ без петлевиков…» с `role="status"` и кнопкой «Отменить».
  Готово: строка статуса — «Тот же заказ без петлевиков. Оба плана
  оптимальны.»; если любой из двух `approximate` — «План без петлевиков —
  допустимое приближение, разница может быть другой.» (для базового — «План
  с петлевиками — …»); таблица «Показатель / С петлевиками / Без / Разница»,
  разница словами: «на 13 меньше», «на 230 больше», «без изменений»; кнопка
  «Скрыть сравнение». Вариант без решения — «Без петлевиков заказ
  не выполняется: {статус}.» без таблицы. Ошибка анализа — `role="alert"`.
- [ ] Playwright, «сравнение»: заказ на реальном каталоге с запасом, где
  усиление применяется; кнопка → таблица со строкой «Машины» и строкой
  «Средняя мощность»; «Скрыть сравнение» убирает таблицу и возвращает
  кнопку, фокус остаётся в разделе; после правки плана (отчёт устарел)
  кнопки нет; весь сценарий проходится клавиатурой.
- [ ] Запустить Vitest-файлы и `pnpm test:ui amplifiers` — проходят.

## Задача 5. Вид, документация, проверки

- [ ] `impeccable`: `polish` и `clarify` для панели «Усилители» и раздела
  «Петлевики», `audit` — клавиатура, контраст, 390 px, обе темы, оба языка.
  `tests/ui/contrast.spec.ts` и `accessibility.spec.ts` дополнить новым
  разделом, если они перечисляют экраны явно.
- [ ] Документация: `docs/backlog.md` (AMP-1 — «сделано, ждёт слияния»),
  `docs/STATUS.md` (раздел AMP-1: сделано / проверено / не проверено),
  `docs/invariants.md`, раздел «Существующие линии, усилители и скважины»
  (где задаётся запас, что показывает раздел, что сравнение снимает
  петлевики и с линий), `README.md`, если он называет место поля. Каждое
  утверждение сверить с кодом.
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm build`, полный `pnpm test:ui`
  на сборке.
- [ ] Проектный `pre-ship` и `local/pre-pr-checklist.md`; итог — таблицей
  «проверено / не проверено».

## Что не входит

- Общий запас мира и деление между заводами, запрет усиления по рецептам,
  отдельный предел энергии на усиление — отклонены решением от 2026-12-20.
- Ускорение расчёта с запасом на крупных заказах — PERF-1.
