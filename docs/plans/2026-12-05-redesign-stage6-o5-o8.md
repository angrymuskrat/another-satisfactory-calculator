# Этап 6, находки О5–О8: план реализации

> **Для исполнителей-агентов:** навык — superpowers:executing-plans; шаги отмечаются чекбоксами `- [ ]`. Коммиты только по прямому запросу пользователя.

Дата: 2026-12-05. Статус: реализован, не закоммичен.

**Цель:** закрыть отложенные находки повторной оценки этапа 6 (`docs/plans/2026-12-03-redesign-stage6-screens.md`, таблица «Находки после повторной оценки»): первый экран «Рецептов» на телефоне, читаемость схемы при 90%, шкала шрифтов с учётом настройки браузера, экран и вид в адресе.

**Архитектура:** О8 — чистые функции разбора и сборки адреса в `apps/web/src/screenUrl.ts` и хук истории в `App.tsx`; вид строительства поднимается из `ResultBody` в `App`. О7 — токены `--text-*` в rem, корень в процентах; текст внутри узлов схемы остаётся в px. О5 и О6 — вёрстка и одна константа раскладки.

**Стек:** React, Vite, CSS, Vitest, Playwright.

## Решения дизайна

Согласовано с пользователем 2026-12-05.

| # | Решение | Отвергнуто |
| --- | --- | --- |
| О5 | До 720 px поиск остаётся, семь списков и флажок свёрнуты под кнопку «Фильтры · N» (N — число полей не по умолчанию). Шире 720 px кнопки нет, фильтры видны всегда, и при переходе через границу шире они раскрываются | Отдельный экран фильтров; `<details>` с открытием через `::details-content` (поддержка браузеров) |
| О6 | Ручка перемещения не меньше 24 px на экране при масштабе от 0,6; название узла до двух строк; высота среднего узла 56 → 72 px, крупного +16 px; полное название в `title` всегда | Шире узлы (раздувает схему по горизонтали) |
| О7 | Корень `87.5%` (14 px), от 1600 px `93.75%` (15 px); шкала `--text-*` в rem без отдельного набора на 1600; все `font-size` в px переводятся на токены, кроме текста внутри `.schematic-node` | Только токены без rem (не закрывает audit); rem внутри схемы (геометрия ELK в px) |
| О8 | `?screen=<id>&view=schematic` в query, хеш не трогается; каждое переключение экрана и вида — `pushState`, «Назад» восстанавливает; в предпросмотре заказа адрес не пишется; «Инструкция / Схема» — `tablist` | Хеш (занят `#order=` и `#residue-`); `replaceState` для вида |

Карта размеров О7 (px → токен): 12 → `xs`, 13 → `sm`, 14 и 15 → `md`, 16, 17 и 19 → `lg`, 22 → `xl`, 25 → `2xl` (новая ступень), 28 и 29 → `3xl` (бывшая `2xl`).

| Токен | rem | px при корне 14 |
| --- | --- | --- |
| `--text-xs` | 0.857rem | 12 |
| `--text-sm` | 0.929rem | 13 |
| `--text-md` | 1rem | 14 |
| `--text-lg` | 1.214rem | 17 |
| `--text-xl` | 1.571rem | 22 |
| `--text-2xl` | 1.786rem | 25 |
| `--text-3xl` | 2rem | 28 |

## Общие ограничения

- Сохранённые планы, черновики и workspace не меняются: О8 трогает только адрес страницы, не `Plan`.
- Хеш `#order=…` и `#residue-…` сохраняется при любой записи адреса.
- Неизвестный `screen` или `view` в адресе читается как «Цели и ограничения» / «Инструкция», без ошибки и без переписывания адреса.
- Константа `NODE_TITLE_PX = 13` в `Schematic.tsx` должна совпадать с размером названия узла в CSS.
- Тесты не читают исходники регулярными выражениями: размеры проверяются по вычисленным стилям в браузере.

## Что проверить на ревью

1. Ссылка заказа `/#order=…` и закрытие заказа после нескольких переходов по экранам: «Назад» не должен закрывать заказ неожиданно и не должен терять `#order=`.
2. Ссылка «Подобрать переработку» (`#residue-…`) на экране «Результаты» не сбрасывает экран и вид.
3. Повторный расчёт на открытой схеме: вид остаётся «Схема» (раньше `ResultBody` пересоздавался и возвращал «Инструкцию»), адрес совпадает с видом.
4. Крупный шрифт браузера (20 px): интерфейс крупнеет, подписи внутри узлов схемы не обрезаются сильнее, чем при 16 px.
5. Переход ширины окна через 720 px со свёрнутыми фильтрами «Рецептов»: шире 720 фильтры видны.

---

### Задача 1: О8 — экран и вид в адресе

**Файлы:**
- Создать: `apps/web/src/screenUrl.ts`
- Изменить: `apps/web/src/App.tsx` (`nav`, `tab`, `PlanResults`), `apps/web/src/Results.tsx` (`ResultBody`, `PlanResults`)
- Тесты: `tests/screen-url.test.ts`, `tests/ui/screen-url.spec.ts`

**Интерфейсы:**
- Производит: `SCREENS` (кортеж id экранов, из него строится `nav` в `App.tsx`); `type Screen = typeof SCREENS[number]`; `type ScreenState = { screen: Screen; view: ConstructionView }`; `readScreenUrl(search: string): ScreenState`; `screenHref(state: ScreenState, location: { pathname: string; search: string; hash: string }): string`.
- `PlanResults` и `ResultBody` получают `view: ConstructionView` и `onView(view: ConstructionView): void` вместо собственного `useState`.

- [ ] **Шаг 1: тесты чистых функций (`tests/screen-url.test.ts`)**
  - `readScreenUrl('')` → `{ screen: 'planner', view: 'instruction' }`.
  - `readScreenUrl('?screen=recipes')` → `screen: 'recipes'`; `?screen=nope`, `?screen=`, `?screen=RECIPES` → `planner`.
  - `readScreenUrl('?screen=results&view=schematic')` → `view: 'types'`; `view=types`, `view=` → `instruction`.
  - `screenHref({ screen: 'planner', view: 'instruction' }, { pathname: '/', search: '?screen=recipes', hash: '' })` → `'/'`.
  - `screenHref({ screen: 'results', view: 'types' }, { pathname: '/', search: '?x=1', hash: '#order=abc' })` → `'/?x=1&screen=results&view=schematic#order=abc'`.
  - Круговой тест: для каждого `SCREENS` и обоих видов `readScreenUrl(new URL(screenHref(s, …), 'http://h').search)` равно `s` (для не-`results` вид сохраняется в адресе и читается).
- [ ] **Шаг 2:** `pnpm vitest run tests/screen-url.test.ts` — падает (модуля нет).
- [ ] **Шаг 3: `screenUrl.ts`.** `URLSearchParams`; `screen` пишется, кроме `planner`; `view` пишется как `schematic` для `types`, иначе удаляется; прочие параметры и хеш сохраняются.
- [ ] **Шаг 4:** тест проходит.
- [ ] **Шаг 5: история в `App.tsx`.** Состояние `tab` и `view` инициализируется из `readScreenUrl(location.search)`, если вход не по `#order=`. Один эффект: при изменении `tab`/`view`, если `!preview` и `screenHref(...)` отличается от текущего адреса, — `history.pushState(history.state, '', href)`. Слушатель `popstate` выставляет `tab` и `view` из адреса (при `preview` — игнор). `ResultBody` получает `view`/`onView` через `PlanResults`; `show(id)` вызывает `onView('types')`.
- [ ] **Шаг 6: Playwright `tests/ui/screen-url.spec.ts`.**
  - Переход «Рецепты» → адрес содержит `screen=recipes`; перезагрузка открывает «Рецепты».
  - «Цели и ограничения» → «Рецепты» → «Технологии», `page.goBack()` дважды → снова «Рецепты», затем «Цели и ограничения» (`aria-current="page"`).
  - Расчёт, вкладка «Схема» → `view=schematic`; `goBack()` → вкладка «Инструкция» выбрана.
  - `/?screen=nope` открывает «Цели и ограничения», адрес не переписан.
  - Ссылка заказа: открыть `#order=…` (как в `tests/ui/p2.spec.ts`), в предпросмотре `location.search` пуст после переключений.
  - После расчёта клик по ссылке `#residue-…` оставляет `screen=results`.
- [ ] **Шаг 7:** `pnpm test:ui -- tests/ui/screen-url.spec.ts` проходит.

### Задача 2: О8 — «Инструкция / Схема» как вкладки

**Файлы:** `apps/web/src/Construction.tsx:61`, CSS `.construction-views`; тесты `tests/ui/construction.spec.ts`, `accessibility.spec.ts`, `language.spec.ts`, `planner-layout.spec.ts`, `result-board.spec.ts`, `routed-factory.spec.ts`, `schematic.spec.ts`.

- [ ] **Шаг 1: тест в `construction.spec.ts`.** `getByRole('tablist', { name: 'Вид строительства' })`; вкладка «Инструкция» `aria-selected="true"`, у «Схема» `tabindex="-1"`; фокус на «Инструкция», `ArrowRight` → выбрана «Схема», фокус на ней; `ArrowRight` по кругу → «Инструкция»; `End`/`Home`; `getByRole('tabpanel', { name: 'Инструкция' })` виден.
- [ ] **Шаг 2:** тест падает.
- [ ] **Шаг 3:** `role="tablist"` + `aria-label`, кнопки `role="tab"`, `id`, `aria-selected`, `aria-controls`, `tabIndex` 0/−1, автоматическая активация стрелками; содержимое в `role="tabpanel"` с `aria-labelledby`. Стили `[aria-pressed]` у `.construction-views` перевести на `[aria-selected="true"]` (вид сегментов не меняется).
- [ ] **Шаг 4:** заменить в перечисленных спеках `group`/`button` «Инструкция»/«Схема» на `tablist`/`tab`, `aria-pressed` на `aria-selected`. Не путать с кнопкой «Схема» в других местах (проверить каждое вхождение по контексту).
- [ ] **Шаг 5:** `pnpm test:ui -- tests/ui/construction.spec.ts tests/ui/schematic.spec.ts tests/ui/result-board.spec.ts` проходит.

### Задача 3: О5 — фильтры «Рецептов» на телефоне

**Файлы:** `apps/web/src/Recipes.tsx:101-112`, `apps/web/src/i18n/ru.tsx`, `en.tsx` (`recipes.filtersToggle: (count: number) => string`), CSS `.catalog-toolbar` в `styles/visual-system.css`, `styles/responsive.css`; тест `tests/ui/recipes-layout.spec.ts`.

- [ ] **Шаг 1: тесты.**
  - 390×844: кнопка «Фильтры» с `aria-expanded="false"`, списки скрыты, верх первой `.recipe-group` < 844.
  - Нажатие → `aria-expanded="true"`, «Сортировка рецептов» видна; выбрать «Только альтернативные» → текст кнопки «Фильтры · 1»; клавиатура: `Tab` до кнопки, `Enter` открывает.
  - 1920: кнопки нет (`toBeHidden`), фильтры видны — существующий тест строки не ломается.
  - 390 свёрнуто → `setViewportSize(1280)` → «Сортировка рецептов» видна.
  - Английский: `Filters · 1`.
- [ ] **Шаг 2:** тесты падают.
- [ ] **Шаг 3:** состояние `filtersOpen` как в `ConstraintSummary.tsx:12` плюс слушатель `matchMedia('(max-width: 720px)')` `change`, который при расширении выставляет `true`. Кнопка `aria-expanded`/`aria-controls` рендерится всегда и скрыта CSS шире 720 px; контейнер списков и флажка — `hidden={!filtersOpen}`.
- [ ] **Шаг 4:** тесты `recipes-layout.spec.ts` проходят.

### Задача 4: О6 — схема при 90%

**Файлы:** `apps/web/src/schematicLayout.ts:7,27` (`MEDIUM_NODE.height` 72, `closeNodeSize` +16), `apps/web/src/Schematic.tsx` (`--zoom` в `style` у `.schematic-canvas`), `SchematicNodeCard.tsx` (`title` с полным названием у кнопки узла всегда), `schematic.css` (`.schematic-node-title strong` — `-webkit-line-clamp: 2`, высота заголовка по содержимому; `.schematic-move` — `width/height: clamp(26px, calc(24px / var(--zoom)), 40px)`, правый отступ кнопки узла от ширины ручки); тесты `tests/schematic-layout.test.ts` (если проверяет высоты), `tests/ui/schematic.spec.ts`.

- [ ] **Шаг 1: тесты Playwright.** На фикстуре с длинным названием (взять самое длинное название здания из каталога через `tests/ui/catalog.ts`): масштаб 90% → у каждого видимого `.schematic-node-title strong` `scrollHeight <= clientHeight + 1`; `.schematic-move` `boundingBox()` ширина и высота ≥ 24; при 60% тоже ≥ 24.
- [ ] **Шаг 2:** тесты падают.
- [ ] **Шаг 3:** реализация по списку файлов; узлы не перекрываются — проверяют существующие `schematic-layout`/`schematic-elk` тесты.
- [ ] **Шаг 4:** `pnpm vitest run tests/schematic-layout.test.ts tests/schematic-elk.test.ts` и `pnpm test:ui -- tests/ui/schematic.spec.ts` проходят.

### Задача 5: О7 — шкала шрифтов в rem

**Файлы:** `apps/web/src/styles/tokens.css:6,75-92`, все `font-size: <n>px` в `apps/web/src/**/*.css` по карте выше (сейчас 47 объявлений, из них оставить px только внутри `.schematic-node`), `DESIGN.md` (шкала типографики), тест `tests/ui/type-scale.spec.ts`.

- [ ] **Шаг 1: тесты.**
  - 1280×800: `getComputedStyle(html).fontSize` = `14px`; 1920: `15px`.
  - Шрифт браузера 20 px через CDP `Page.setFontSizes({ fontSizes: { standard: 20 } })` до `goto` → корень `17.5px`.
  - На экранах «Цели и ограничения», «Результаты» после расчёта, «Рецепты», «Технологии» при 1280: множество вычисленных `font-size` видимых текстовых элементов вне `.schematic-canvas` ⊆ {12, 13, 14, 17, 22, 25, 28} (с округлением до 0,1).
- [ ] **Шаг 2:** тесты падают (корень не реагирует на шрифт браузера, есть 15/16/19/29).
- [ ] **Шаг 3:** токены в rem по таблице, `--text-2xl` → `--text-3xl` во всех использованиях, новая `--text-2xl`; корень `87.5%`/`93.75%`; замена px по карте; внутри узлов схемы — переменные `--node-text-sm: 13px`, `--node-text-md: 14px` на `.schematic-canvas`.
- [ ] **Шаг 4:** `type-scale.spec.ts` проходит; `pnpm test:ui -- tests/ui/contrast.spec.ts tests/ui/visual-freeze.spec.ts` — снимки обновить только после просмотра различий.

### Задача 6: проверки и документы

- [ ] `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:ui` — все проходят.
- [ ] `docs/STATUS.md`: запись этапа О5–О8, проверки, не проверенное.
- [ ] `docs/plans/2026-12-03-redesign-stage6-screens.md`: статус О5–О8 «закрыты», ссылка на этот план.
- [ ] `docs/invariants.md`, если там есть раздел UI-адресов или навигации — правило о `?screen=`/`view=` и хеше.
- [ ] Статус этого плана → «реализован».

## Отступления от плана

- Вид строительства передаётся через `ConstructionViewContext` из `App`, а не пропсами: `Results` вызывается из `ProductionVariants` и `ParetoResults`, пропсы пришлось бы тянуть через три уровня. Без провайдера `ResultBody` держит вид сам.
- О5: свёрнутых фильтров не хватило: над списком стояли пояснение о частоте, сводка и пустая панель сравнения (первая группа на 1009 px при экране 844). До 720 px панель «Сравнить выбранные рецепты» показывается, только когда выбран рецепт, идёт сравнение или есть его результат или ошибка.
- О6: проверка ручки при масштабе 60% не добавлена — минимальный масштаб зависит от размера схемы. Размер ручки сравнивается с 24 px после округления: 24 / 0,9 × 0,9 даёт 23,99.
- О7: текст внутри `.schematic-canvas` закреплён в px вместе с наследуемым размером (корень холста 14px); SVG схем разделителей тоже в px. Отдельных переменных `--node-text-*` нет. Крупное число табло `--board-number` переведено в rem (2.857rem, от 1600 px 3.067rem) и осталось отдельным токеном вне шкалы.
- О8: тест предпросмотра заказа проверяет адрес и длину истории, а не переход по экранам: в предпросмотре навигации по экранам нет. `variants.spec.ts:96` после перезагрузки сначала видит «Результаты» — перезагрузка теперь сохраняет экран — и переходит на «Цели и ограничения».
- О8, после ревью: `visibleNav` прятал «Миры» и «Профили» в открытом заказе по ссылке, но «Назад» на запись `?screen=profiles` открывал их и отправлял запрос `/api/session`. Теперь `popstate` в этом режиме подменяет оба экрана на «Цели и ограничения» через `replaceState`, а `Profiles` не рисуется при `isolated` (`App.tsx`). Тест — `screen-url.spec.ts`, по одному на экран.
