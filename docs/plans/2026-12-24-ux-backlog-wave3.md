# Бэклог удобства, волна 3: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Реализовать TECH-1, TECH-2, TECH-3, TECH-5, TECH-4, REC-1 и RES-6: полный раздел добытчиков с иконками и доступностью, деление только на равные потоки, страница предмета и альтернативы с фоновой оценкой.

**Architecture:** Доступность добытчика — необязательный список выключенных в настройках плана; действует через `effectivePlan`, поэтому решатель и независимая проверка видят её одинаково, а модель не меняется. Страница предмета — состояние экрана «Рецепты» в адресе. Отчёт об альтернативах поднимается из раздела результата в `App`, чтобы его читали результат, схема, инструкция и страница предмета.

**Tech Stack:** TypeScript, React, Zod, Vitest (настоящий HiGHS, `renderToStaticMarkup`), Playwright, CSS-токены из `DESIGN.md`.

**Spec:** [docs/backlog.md](../backlog.md), пункты TECH-1–5, REC-1, RES-6.

**Ветка:** `claude/ux-backlog-wave3` от `master` (`327075f`).

## Что выяснено при подготовке

- **Иконки.** Из 11 нужных 7 есть в уже закреплённом upstream, откуда взяты остальные 162: буровые ур. 1–3, экстракторы нефти и воды, АЭС, экстрактор скважины. Нет четырёх: ЧУДО-утилизатор, угольный и топливный генераторы, нагнетатель. Для них нужны файлы игры; на этой машине игра не установлена.
- **Равные потоки.** На глубинах 1–3 полный `DistributionSearch` находит равные деления только на 2, 3, 4, 6, 8, 9, 12, 18, 27 — ровно те, что даёт дерево «сначала пополам, потом на три», с тем же числом разделителей и без соединителей (проверено запуском). Глубина 4 перебором не проверялась: 16, 24, 36, 54, 81 строятся тем же деревом, схему подтверждает `validateDistribution`.
- **Скважин нет в `catalog.miners`**, поэтому `parseRecipeSettings` отклоняет лимит `resource-well-pressurizer`, который решатель принимает (`packages/solver/build.ts:174`).

## Решения плана, которых нет в бэклоге

Каждое можно отменить до начала задачи.

| № | Пункт | Решение | Почему |
| --- | --- | --- | --- |
| Р1 | TECH-3 | 7 иконок — из upstream, 4 — из игры отдельной задачей 9; до неё у них прежняя заглушка | Бэклог просит «из той же сборки», но действующие иконки взяты из upstream; волна не ждёт файлов игры |
| Р2 | TECH-2 | Поле `settings.disabledExtractorIds?: string[]` хранит выключенные, а не включённые; пустой список не записывается | Отсутствие поля — прежнее поведение; план без выключений остаётся побайтно прежним |
| Р3 | TECH-2 | Выключенный добытчик даёт источнику нулевой поток, а не ошибку расчёта | Так уже работает добытчик, закрытый в мире |
| Р4 | TECH-2 | Скважина работает, только если включены и нагнетатель, и экстрактор | Одно здание без другого не добывает |
| Р5 | TECH-2 | Внешний поток и «неуказанное сырьё без ограничений» флажок не затрагивает; это сказано в подсказке | Там добытчик не выбран |
| Р6 | TECH-4 | Число выходов — список из 14 значений (2–81). Глубина, перебор, worker и страницы убираются. Подсказка: 5, 7, 10 и другие числа требуют возвратной петли, её калькулятор не строит | Перебор для равных потоков ничего не добавляет |
| Р7 | REC-1 | Адрес `?screen=recipes&item=<id>`; кнопка «Рецепты» в меню открывает список, «Назад» браузера возвращает туда, откуда пришли, вместе с прокруткой | Переход из середины инструкции иначе теряет место |
| Р8 | REC-1 | Ссылкой служит название предмета, а не сама иконка; внутри `<summary>` и карточек узлов схемы ссылок нет, на схеме ссылка — в панели узла | Кнопка внутри кнопки или `summary` недоступна с клавиатуры |
| Р9 | REC-1 | «Используется в» — только рецепты и топливо генераторов; стоимость зданий и исследования не входят | В пункте речь о рецептах-потребителях |
| Р10 | RES-6 | Из узла и инструкции ссылка «Альтернативы · N» ведёт на страницу предмета, отдельного окна нет | Одно место со всеми рецептами и эффектом |
| Р11 | RES-6 | Оценка стартует, когда подбор вариантов завершён; отменяется при новом расчёте; хранятся 4 последних отчёта, чтобы переключение вариантов не пересчитывало | Не отнимает процессор у решателя |
| Р12 | RES-6 | Если исходный план не решён за 5 с анализа, пробы не запускаются, показано «План слишком велик для оценки альтернатив» | Сравнивать не с чем; иначе фон 55 с считает впустую |

## Global Constraints

- Документация и общение — на русском, идентификаторы — на английском.
- Тексты добавляются одновременно в `apps/web/src/i18n/ru.tsx` и `en.tsx`; `tests/i18n-en.test.ts` сверяет ключи. Ядро возвращает `Message`, не фразы.
- Новое поле настроек необязательно; план не переписывается при загрузке; неизвестные ID отклоняются явно.
- Сохранённый лимит добытчика продолжает действовать, пока игрок его не снимет.
- `catalog.json`, `p2-mechanics.json`, `icon-manifest.json`, `audit-report.json` меняются только запуском `pnpm data:import`.
- Тайм-аут оценки не означает «пользы нет»; результат не называется оптимальным без статуса решателя.
- Цвета, отступы и движение — токенами `DESIGN.md`. Sankey не добавлять. Комментарии — по AGENTS.md, по умолчанию без них.
- Vitest: `MSYS_NO_PATHCONV=1 docker exec -w /repo asc-dev sh -c 'pnpm exec vitest run <файл>'`; `pnpm typecheck` там же. Контейнер не останавливать. Playwright — в образе `asc-test-runner:local`.
- Изменённый `expect` и удалённый тест перечисляются в отчёте задачи с причиной.
- Коммит после задачи — только если пользователь разрешил коммиты в эту ветку; push не делать.

## Review Focus

1. План выключил единственный добытчик ресурса: расчёт честно даёт ноль или невыполнимость с объяснением у источника, а не сбой проверки. → задача 2.
2. Старый план с лимитом добытчика 0 или лимитом нагнетателя: лимит виден на плитке, действует и снимается; файл настроек с ним импортируется. → задачи 2 и 3.
3. Адрес с неизвестным или пустым `item`: обычный список рецептов, адрес не переписан, экран не падает. → задача 5.
4. Предмет без рецептов (руда) и предмет без потребителей (конечный продукт): понятный текст вместо пустого блока. → задача 5.
5. Игрок меняет план, пока идёт фоновая оценка: старый ответ не показан как текущий, включить рецепт по нему нельзя. → задача 7.

---

### Task 1: TECH-3 — иконки из upstream

**Files:** Modify `scripts/import-game-data.mjs:128-136`, `scripts/import-p2-mechanics.mjs:56`, `packages/domain/types.ts` (`Miner`), `THIRD_PARTY_NOTICES.md`; Generated `catalog.json`, `p2-mechanics.json`, `source/icon-manifest.json`, `audit-report.json`, `apps/web/public/icons/*.png`; Test `tests/catalog.test.ts`

**Interfaces:** Produces `Miner.icon?: string`; `mechanics.well.icons: Record<string, string>` (ID здания скважины → путь; без нагнетателя до задачи 9).

- [ ] **Step 1: Падающий тест:**

```ts
it('иконка есть у каждого добытчика и её файл совпадает с манифестом', () => {
  const c = read(), manifest = JSON.parse(readFileSync('packages/game-data/source/icon-manifest.json', 'utf8'));
  for (const id of ['miner-mk1', 'miner-mk2', 'miner-mk3', 'oil-pump', 'water-extractor']) expect(c.miners.find(m => m.id === id)!.icon).toBe(`/icons/${id}.png`);
  expect(c.buildings.find(b => b.id === 'nuclear-power-plant')!.icon).toBe('/icons/nuclear-power-plant.png');
  for (const entry of manifest) {
    const data = readFileSync(`apps/web/public/icons/${entry.id}.png`);
    expect(createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex'), entry.id).toBe(entry.gitBlobSha);
  }
});
```

- [ ] **Step 2:** запустить; падает на `miner-mk1`.
- [ ] **Step 3:** в импортёре — явная таблица ID → файл: `miner-mk1..3` → `Miner MK1..3.png`, `oil-pump` → `Oil Extractor.png`, `water-extractor` → `Water Extractor.png`, `nuclear-power-plant` → `Nuclear Power Plant.png`, `resource-well-extractor` → `Resource Well Extractor.png`. Генераторы добавляет `importGeneration` позже цикла иконок: АЭС получает `icon` после него. `missingIcons` перечисляет все ID без файла, включая угольный и топливный генераторы: сейчас их там нет.
- [ ] **Step 4:** `import-p2-mechanics.mjs` берёт `well.icons` из манифеста, который к этому моменту уже записан.
- [ ] **Step 5:** `pnpm data:import -- --download-icons` скачивает 7 файлов с raw.githubusercontent.com по закреплённому commit; контрольную сумму сверяет импортёр. `git diff` каталога — только поля `icon`; версия каталога прежняя.
- [ ] **Step 6:** `THIRD_PARTY_NOTICES.md`: число и происхождение иконок. `tests/catalog.test.ts` — зелёный.

### Task 2: TECH-2 — доступность добытчика в плане

**Files:** Create `packages/domain/extractors.ts`; Modify `types.ts` (`Settings`), `validation.ts:52`, `worldPlanValidation.ts`, `availability.ts`, `sourceCapacity.ts`, `supplyGap.ts`, `recipeSettingsFile.ts`, `packages/solver/analysis.ts`, `apps/web/src/planChanges.ts`, `ConstraintSummary.tsx`, `SupplyGaps.tsx:17`, `RecipeSetup.tsx:147`, `Planner.tsx:40`; Test `tests/extractors.test.ts`, `recipe-settings-file.test.ts`, `plan-changes.test.ts`, `analysis.test.ts`

**Interfaces:** Produces

```ts
// Settings
disabledExtractorIds?: string[];

// extractors.ts
export const WELL_BUILDING_IDS = ['resource-well-pressurizer', 'resource-well-extractor'] as const;
export interface Extractor { id: string; name: MessageRef | Message; icon?: string; power: number; well: boolean }
export function extractors(catalog: Catalog): Extractor[];                       // 5 добытчиков каталога, затем 2 здания скважины
export function extractorDisabled(settings: Settings, source: Pick<Source, 'kind' | 'minerId'>): boolean;
export function setExtractorEnabled(settings: Settings, id: string, enabled: boolean): Settings; // пустой список удаляет ключ
```

Мощность: нагнетатель — `well.power` (150 МВт), экстрактор — 0; названия — `schematic.wellPressurizer` и `schematic.wellExtractor`.

- [ ] **Step 1: Падающие тесты** `tests/extractors.test.ts` (настоящий HiGHS, каталог игры):

```ts
expect(extractors(catalog).map(e => e.id)).toEqual(['miner-mk1', 'miner-mk2', 'miner-mk3', 'oil-pump', 'water-extractor', 'resource-well-pressurizer', 'resource-well-extractor']);
expect(setExtractorEnabled(setExtractorEnabled(settings, 'miner-mk1', false), 'miner-mk1', true)).toEqual(settings); // ключа нет
expect(extractorDisabled({ ...settings, disabledExtractorIds: ['resource-well-extractor'] }, wellSource)).toBe(true);
expect(extractorDisabled({ ...settings, disabledExtractorIds: ['miner-mk1'] }, flowSource)).toBe(false);
```

  Расчёт «максимум железных слитков» с одним узлом железной руды на `miner-mk1`, `resourcePolicy: 'listed-only'`: без поля выпуск 60/мин; с `['miner-mk1']` выпуск 0, `validateResult` без ошибок; с `['miner-mk2']` снова 60. То же без мира и с миром, где `miner-mk1` открыт. План со скважиной и выключенным экстрактором: расход источника 0.
- [ ] **Step 2:** запустить; ошибка импорта.
- [ ] **Step 3:** `effectivePlan`: проверка закрытой в мире скважины бросает `availability.wellsLocked` как прежде; затем `limit: 0` источникам, у которых `extractorDisabled` или добытчик закрыт в мире. Ранний возврат для плана без мира остаётся тем же объектом, если выключений нет.
- [ ] **Step 4:** `sourceCapacity` возвращает 0 с новыми кодами `sourceCapacity.minerDisabled` и `sourceCapacity.wellDisabled`. `supplyChange` возвращает `null` для выключенного добытчика; `SupplyGaps` его не предлагает. В «Целях и ограничениях» у выключенного добытчика в списке — «выключен в технологиях», новый узел берёт первый доступный добытчик, а если доступных нет — первый подходящий, как сейчас.
- [ ] **Step 5:** `validation.ts`: `disabledExtractorIds: uniqueIds.optional()`; `validateCatalogPlan`: ID вне `extractors(catalog)` → `worldPlanValidation.unknownIds`. Тесты: поле отсутствует, `[]`, неизвестный ID, повтор.
- [ ] **Step 6:** файл настройки рецептов: необязательный ключ `technologies.disabledExtractorIds`, версия файла 1. Нет ключа — при импорте выключения снимаются, как уже сделано для `buildingLimits`; неизвестный ID отклоняет файл. Множество `limited` получает `resource-well-pressurizer`; тест на круговой экспорт и импорт с этим лимитом.
- [ ] **Step 7:** `analysis.ts`: кандидат `extractor:<id>` «Разрешить добытчик» только для добытчиков, на которых стоят источники плана; для скважин один кандидат `extractor:well` включает оба здания. Проверить `benefit: 'output'` на плане из шага 1.
- [ ] **Step 8:** `planChanges`: выключения входят во фразу `text.buildings(on, off)`, а не в «прочее»; `ConstraintSummary` называет выключенные добытчики и даёт имя нагнетателю вместо ID; просмотр импорта показывает разницу.
- [ ] **Step 9:** `docs/invariants.md`: строка о поле, отсутствии поля и правиле скважины. Все перечисленные тесты, `solver.test.ts`, `p2.test.ts`, `worlds.test.ts` — зелёные.

### Task 3: TECH-1, TECH-2, TECH-5 — раздел добытчиков

**Files:** Create `apps/web/src/ExtractorTiles.tsx`; Modify `Technologies.tsx:40-43`, `i18n/ru.tsx`, `i18n/en.tsx`; Test `tests/extractor-tiles.test.ts`, `tests/ui/planner.spec.ts`, `tests/ui/screens-polish.spec.ts`

**Interfaces:** Consumes `extractors`, `setExtractorEnabled` (задача 2), `well.icons` (задача 1). Produces `ExtractorTiles({ catalog, plan, setPlan }: PlanProps)`.

- [ ] **Step 1: Падающие тесты** отрисовки:
  - семь плиток, у каждой флажок «Доступно: <название>»; у нагнетателя «150 МВт при 100%», у экстрактора скважины «Своей энергии не потребляет»;
  - «Ограничить количество» у добытчиков нет, у зданий производства есть;
  - `buildingLimits: { 'miner-mk1': 0 }` → «Лимит: 0 шт» и кнопка «Снять ограничение: Буровая установка ур. 1»; то же для `resource-well-pressurizer`; без лимита кнопки нет;
  - мир без `p2:resource-wells` → у обеих плиток скважин «Не открыто в мире», флажок остаётся доступным.
- [ ] **Step 2:** реализовать плитки той же разметкой, что у зданий (`building-tile`, `building-card`, класс `off`). «Снять ограничение» удаляет только свой ключ, последний ключ удаляет и `buildingLimits`; фокус переходит на флажок плитки.
- [ ] **Step 3:** подсказка раздела: выключенный добытчик не даёт сырья своим источникам, внешние потоки не затронуты (Р5). Старая фраза о лимите типа убирается.
- [ ] **Step 4: Playwright:** снять флажок буровой ур. 1, перезагрузить — флажок снят; источник на ней показывает нулевой доступный поток; план с сохранённым лимитом показывает его и снимает с клавиатуры; 390 px без горизонтальной прокрутки.

### Task 4: TECH-4 — деление на N равных потоков

**Files:** Create `packages/domain/equalSplit.ts`; Modify `apps/web/src/SplitterSchemes.tsx`, `splitterSchemes.css`, `i18n/*`, `README.md:50-54`; Delete `apps/web/src/splitterCatalog.worker.ts`; Test `tests/equal-split.test.ts`, `tests/ui/splitter-schemes.spec.ts`

**Interfaces:** Consumes `Distribution`, `validateDistribution`. Produces

```ts
export const EQUAL_OUTPUTS = [2, 3, 4, 6, 8, 9, 12, 16, 18, 24, 27, 36, 54, 81] as const;
export function equalSplit(outputs: typeof EQUAL_OUTPUTS[number]): Distribution;
```

- [ ] **Step 1: Падающие тесты:** для каждого N `validateDistribution(equalSplit(N), 4)` — `[]`, долей N, каждая 1/N, соединителей 0; число разделителей: 2→1, 4→3, 6→3, 8→7, 9→4, 12→7, 18→9, 27→13, 36→19, 54→27, 81→40. Для глубин 1–3 `DistributionSearch` до `complete` даёт среди равных распределений с двумя и более выходами те же N, глубину и число устройств.
- [ ] **Step 2:** реализовать: множители N, двойки раньше троек, уровень за уровнем; ID узлов и рёбер — как в `witness`.
- [ ] **Step 3:** экран: список «Число равных потоков» (по умолчанию 2), схема, таблица выходов, пробный вход, пропускная способность, «Все соединения» — как сейчас. Дробь, глубина, кнопка перебора, страницы и их тексты, раздел `splitterCatalogWorker` удаляются. Подсказка — по Р6.
- [ ] **Step 4:** `splitter-schemes.spec.ts` переписать: выбор 2 и проверка перегрузки 120/60 сохраняются; выбор 6 даёт три разделителя; выбор с клавиатуры и 390 px; план не меняется, worker не запускается. Сценарии дроби 1:2, страниц и глубины удаляются вместе с функцией по решению пользователя от 2026-12-10 — указать в отчёте.
- [ ] **Step 5:** `DistributionSearch` не менять. После задачи его используют только тесты — записать в `docs/STATUS.md`, решение об удалении за пользователем.

### Task 5: REC-1 — страница предмета

**Files:** Create `apps/web/src/itemRecipes.ts`, `ItemPage.tsx`, `RecipeCard.tsx` (перенос из `Recipes.tsx:192-253` без изменения поведения); Modify `screenUrl.ts`, `App.tsx`, `Recipes.tsx`, `i18n/*`; Test `tests/item-recipes.test.ts`, `tests/screen-url.test.ts`, `tests/ui/item-page.spec.ts`

**Interfaces:** Produces

```ts
// itemRecipes.ts
export interface ItemRecipes { produced: Recipe[]; usedIn: { productId: string | null; recipes: Recipe[] }[] }
export function itemRecipes(catalog: Catalog, itemId: string): ItemRecipes; // основные раньше альтернативных; productId null — генерация без продукта

// screenUrl.ts
export type ScreenState = { screen: Screen; view: ConstructionView; item?: string }; // item только у 'recipes'
export const ItemPageContext: React.Context<((itemId: string) => void) | null>;
```

- [ ] **Step 1: Падающие тесты.** `itemRecipes`: у `screw` в `produced` первым идёт основной рецепт, `alt-screw` после него; рецепт с двумя выходами есть на страницах обоих; `iron-ore` как вход попадает в группу `iron-ingot`; `coal` содержит группу `null`; каждый рецепт с предметом на входе встречается в `usedIn` ровно раз. Адрес: `?screen=recipes&item=screw` читается и пишется обратно; `item` при другом экране отбрасывается; `item=` читается как отсутствие; существующие ожидания для состояний без `item` не меняются.
- [ ] **Step 2:** реализовать обе чистые части; эффекты истории в `App.tsx` сравнивают и `item`; переход по меню сбрасывает `item`.
- [ ] **Step 3:** `ItemPage` внутри `Recipes`, чтобы переключатели, отмена и сравнение были общими: заголовок с иконкой (фокус при открытии), «Все рецепты», блоки «Рецепт» и «Используется в» по продуктам, те же `RecipeCard`. Фильтры и раскрытые группы списка сохраняются на время просмотра.
- [ ] **Step 4:** тексты: сырьё без рецептов — «Добывается, рецептов нет»; без потребителей — «Ни в одном рецепте не используется»; неизвестный ID — обычный список (адрес не переписывается).
- [ ] **Step 5:** вход из поиска: при непустом запросе над группами — до восьми предметов, найденных `matchesItem` (оба языка), с иконками. В карточке рецепта названия предметов — кнопки.
- [ ] **Step 6: Playwright:** поиск «винт» и `screw` → страница; включить альтернативу → «Назад» → в списке включена; перезагрузка страницы предмета сохраняет её; `item=nope` показывает список; весь путь с клавиатуры; английский язык; 390 px.
- [ ] **Step 7:** `docs/invariants.md`, «Интерфейс»: параметр `item`.

### Task 6: REC-1 — переходы из результата

**Files:** Create `apps/web/src/ItemLink.tsx`; Modify `ResultBoard.tsx:115,119`, `Results.tsx:151`, `Construction.tsx:85`, `Schematic.tsx:276-300`, `App.tsx`; Test `tests/ui/item-page.spec.ts`

**Interfaces:** Consumes `ItemPageContext`. Produces `ItemLink({ catalog, itemId, children }: { catalog: Catalog; itemId: string; children?: ReactNode })` — кнопка-ссылка; без контекста (быстрый заказ, предпросмотр) — обычный текст.

- [ ] **Step 1:** названия предметов — `ItemLink` на табло (цель, потоки шага), в «Продуктах», в потоках инструкции и в панели узла схемы. Не внутри `<summary>`, `label` и карточек узлов (Р8).
- [ ] **Step 2:** в полноэкранной схеме переход сначала закрывает `<dialog>`.
- [ ] **Step 3:** `App` запоминает прокрутку при переходе с «Результатов» и восстанавливает её при возврате «Назад»; при переходе по меню — верх страницы, как сейчас.
- [ ] **Step 4: Playwright:** из третьего шага инструкции → страница предмета → «Назад»: тот же экран, вид и прокрутка (±50 px), разделы раскрыты; из схемы на весь экран — диалог закрыт; в предпросмотре заказа кнопок нет; в `<summary>` нет вложенных кнопок.

### Task 7: RES-6 — фоновая оценка

**Files:** Create `apps/web/src/useAlternates.ts`; Modify `packages/solver/analysis.ts` (ветка `alternates`), `App.tsx`, `AlternatesRanking.tsx`, `Results.tsx`; Test `tests/scarcity-alternates.test.ts`, `tests/alternates-store.test.ts`, `tests/ui/scarcity-alternates.spec.ts`

**Interfaces:** Consumes `useAnalysis`, `useSolver` (`selected`, `running`, `stale`). Produces

```ts
export type AlternatesState =
  | { kind: 'idle' } | { kind: 'running' }
  | { kind: 'ready'; report: AnalysisReport; plan: Plan; stale: boolean }
  | { kind: 'failed'; message: string };
export function useAlternates(catalog: Catalog, solver: ReturnType<typeof useSolver>): AlternatesState & { cancel: () => void; retry: () => void };
export const AlternatesContext: React.Context<ReturnType<typeof useAlternates> | null>;
export function rememberReport(reports: readonly StoredReport[], next: StoredReport): StoredReport[]; // не больше 4, свежий первым
export interface StoredReport { planJson: string; report: AnalysisReport }
```

- [ ] **Step 1: Падающие тесты:** `rememberReport` вытесняет пятый и заменяет отчёт того же плана; `analyze` с `kind: 'alternates'` и истёкшим сроком возвращает `variants: []`, `complete: false`, `omittedCandidates` равно числу кандидатов и код `analysis.noteAlternatesTooLarge`, ни одна проба не запущена.
- [ ] **Step 2:** `analyze`: при статусе исходного плана `timeout` или `error` ветка `alternates` завершается сразу (Р12).
- [ ] **Step 3:** `useAlternates`: старт, когда у выбранного варианта есть решение, `!running` и `!stale`, нет готового отчёта и есть кандидаты; новый расчёт завершает worker. Изменение плана после расчёта оставляет отчёт с `stale: true`; отчёт другого плана не показывается. «Отменить» не перезапускает оценку до следующего расчёта, «Повторить» запускает.
- [ ] **Step 4:** раздел «Что дадут альтернативы»: кнопка «Проверить» убрана; ход с «Отменить», ошибка с «Повторить». Фоновый старт и конец не объявляются вне открытого раздела. В Парето раздел тоже есть и сейчас: оценка идёт для открытого плана (`solver.selected`), кнопки «Разрешить в плане» там по-прежнему нет.
- [ ] **Step 5: Playwright:** после расчёта таблица появляется без нажатия; «Разрешить в плане» — прежний сценарий «Требуется пересчёт»; правка плана во время оценки — кнопки недоступны, новый отчёт после пересчёта; второй вариант и обратно — без повторного запуска worker.

### Task 8: RES-6 — группы по продукту и эффект на странице предмета

**Files:** Create `apps/web/src/alternateGroups.ts`; Modify `AlternatesRanking.tsx`, `ItemPage.tsx`, `RecipeCard.tsx`, `Construction.tsx`, `Schematic.tsx`, `i18n/*`; Test `tests/alternate-groups.test.ts`, `tests/ui/scarcity-alternates.spec.ts`, `tests/ui/item-page.spec.ts`

**Interfaces:** Consumes `AlternatesContext`, `ItemLink`. Produces

```ts
export interface AlternateGroup { itemId: string; variants: AnalysisVariant[] }
export function alternateGroups(catalog: Catalog, report: AnalysisReport, result: Result): AlternateGroup[];
export function alternatesOf(catalog: Catalog, report: AnalysisReport, itemId: string): AnalysisVariant[]; // по любому выходу
```

Группа рецепта — первый его выход, который есть в решённой цепочке. Порядок групп — по лучшему варианту, внутри группы — порядок отчёта.

- [ ] **Step 1: Падающие тесты** на отчёте из трёх альтернатив двух продуктов: порядок групп и строк, ничего не потеряно; рецепт с двумя выходами — в одной группе, но `alternatesOf` находит его по обоим; пустой отчёт — `[]`.
- [ ] **Step 2:** таблица: `<tbody>` на продукт, строка `<th scope="rowgroup">` с иконкой и `ItemLink`. Столбцы, «Разрешить в плане» и заметки прежние.
- [ ] **Step 3:** страница предмета: у выключенной альтернативы — вывод и разница по машинам, мощности и взвешенному сырью из отчёта, с подписью «к рассчитанному плану». `stale` → «по прежнему расчёту». Не вошла в 24 проверенных → «не оценена»; тайм-аут → «не успели оценить». Без расчёта блока эффекта нет.
- [ ] **Step 4:** в инструкции (внутри раскрытого шага) и панели узла — ссылка «Альтернативы: <предмет> · N» для каждого продукта с N > 0; пока оценка не готова, ссылки нет.
- [ ] **Step 5: Playwright:** литой винт стоит в группе «Винт»; из узла схемы ссылка ведёт на страницу винта, там тот же вывод, что в таблице; включение переключателем переводит результат в «Требуется пересчёт».
- [ ] **Step 6:** `docs/invariants.md`, «Варианты, Парето и анализ»: когда запускается оценка, ранний выход, устаревание.

### Task 9: TECH-3 — четыре иконки из игры

**Выполнено иначе:** все 174 иконки извлечены из сборки 27395895 вместе с обновлением данных, поэтому `game-icons.json` не понадобился: происхождение и суммы — в `source/icon-manifest.json`.

**Блокер:** нужны PNG `awesome-sink`, `coal-generator`, `fuel-generator`, `resource-well-pressurizer` из сборки 24656030. Остальные задачи от этой не зависят.

**Files:** Create `packages/game-data/source/game-icons.json`; Modify `scripts/import-game-data.mjs`, `source/provenance.json`, `THIRD_PARTY_NOTICES.md`; Test `tests/catalog.test.ts`

Текстуры (по `mPersistentBigIcon` закреплённых Docs), корень `/Game/FactoryGame/Buildable/Factory/`:

| ID | Путь |
| --- | --- |
| `awesome-sink` | `ResourceSink/UI/ResourceSink_512` |
| `coal-generator` | `GeneratorCoal/UI/IconDesc_CoalGenerator_512` |
| `fuel-generator` | `GeneratorFuel/UI/FuelGenerator_512` |
| `resource-well-pressurizer` | `FrackingSmasher/UI/IconDesc_Smasher_512` |

- [ ] **Step 1:** пользователь извлекает четыре текстуры (FModel или CUE4Parse) и называет номер сборки. Другая сборка — остановиться и спросить: импортёр её отклоняет.
- [ ] **Step 2: Падающий тест:** `icon` есть у всех зданий и `well.icons` содержит оба ID; SHA-256 каждого файла совпадает с `game-icons.json`; `missingIcons` — только `biochemical-sculptor`.
- [ ] **Step 3:** `game-icons.json`: `steamBuildId` и записи `{ id, assetPath, sha256, size }`; импортёр сверяет сборку и сумму, затем проставляет `icon`. Запустить `pnpm data:import`, обновить уведомление о происхождении.

### Task 10: Проверка волны

- [ ] **Step 1:** `impeccable polish` и `audit` по «Технологиям», «Схемам разделителей», странице предмета и таблице альтернатив: клавиатура, контраст, 390 px.
- [ ] **Step 2:** `pnpm typecheck`, `pnpm test`, `pnpm build`, полный Playwright на сборке.
- [ ] **Step 3:** контрольный заказ `tests/largeOrderFixture.ts` в браузере: время подбора вариантов не выросло, фоновая оценка завершается или честно отказывается.
- [ ] **Step 4:** проектный `pre-ship` и `local/pre-pr-checklist.md`.
- [ ] **Step 5:** `README.md`, `docs/STATUS.md` — раздел волны 3: сделано, проверено, не проверено. Пункты переносятся из бэклога в `docs/history/` после слияния; TECH-3 — только после задачи 9.
