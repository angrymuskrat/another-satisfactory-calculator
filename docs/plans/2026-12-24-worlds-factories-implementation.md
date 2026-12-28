# Миры и фабрики (REC-3): план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Открытая фабрика сохраняется сама, её состояние видно на любом экране, а миры и фабрики хранятся отдельными записями и управляются с одной понятной страницы.

**Architecture:** Правила (снимок, отставание, перенос, разница рабочих пространств) — чистые функции `packages/domain`. Автосохранение — функция без React (`createFactoryAutosave`), проверяемая на подменённых таймерах. Экраны меняют `Workspace` целиком через `store.update`, а хранилище само вычисляет изменённые записи (`diffWorkspace`), поэтому переход на раздельное хранение не меняет экраны.

**Tech Stack:** TypeScript, React, Fastify, `node:sqlite`, Vitest, Playwright, токены `DESIGN.md`.

**Spec:** [дизайн](2026-12-21-worlds-factories-design.md), [макет](mockups/2026-12-24-worlds-factories.html) принят 2026-12-24.

**Статус:** план согласован пользователем 2026-12-24; этап 1 слит 2026-12-28 ([PR 26](https://github.com/angrymuskrat/another-satisfactory-calculator/pull/26)), отличия — в [STATUS](../STATUS.md). Выполнение — одна сессия на этап, перед каждым PR независимое ревью ветки. Набор скиллов согласуется перед каждым этапом.

**Поставка:** четыре этапа, каждый — своя ветка и PR от `master` после слияния волны 3. Волна 3 меняет `types.ts`, `validation.ts`, `recipeProgress.ts`, `RecipeSetup.tsx`, `App.tsx` и тексты, поэтому места правок названы функциями, а не строками.

## Что выяснено при подготовке

- Скрипт деплоя сам откатывается на прежний коммит, если новая версия не прошла проверку. Прежняя версия отказывается открывать базу с `user_version > 2` (`apps/api/db.ts`).
- `store.save` бросает ошибку, если предыдущее сохранение не закончилось (`useWorldWorkspace.ts`): параллельные записи автосохранения, мира и языка сейчас потерялись бы.
- `parseWorkspace` отклоняет всё рабочее пространство, если сумма квот узла выше лимита. С автосохранением это не дало бы записать правку.
- «Новая фабрика» включает все рецепты каталога, а ограничивает их снимок (`Worlds.tsx`, `addFactory`). Для снимка, который не следует за миром, нужен явный набор открытого.
- `prepareWorkspaceRecipeSetup` требует, чтобы снимок фабрики был равен миру: у отставшей фабрики быстрая настройка откажет.
- Сбой `/api/session` при загрузке считается входом гостя (`useWorldWorkspace.ts`, `load`): вместо фабрик аккаунта открылись бы гостевые.
- `parseWorkspace` обрезает пробелы в `Factory.name` и сравнивает его с `Plan.name`, который не обрезается: имя «Сталь » сейчас не сохранить.
- Предпросмотры быстрой настройки и мира считаются устаревшими при любом изменении пространства (`RecipeSetup.tsx`, `workspaceSignature`): автосохранение сбрасывало бы их само.
- Сброс, импорт JSON и открытие профиля закрывают фабрику и меняют только черновик (`App.tsx`, `openLegacyPlan`): фабрику они не портят, но перед ними правки надо записать.
- Отчёт расчёта хранится только в браузере, поэтому «Нужен пересчёт» нельзя вывести из данных сервера: нужно поле.

## Решения плана, которых нет в дизайне

| № | Этап | Решение | Почему |
| --- | --- | --- | --- |
| Р1 | 1 | Конфликт определяется по фабрике, а не по пространству: после отказа читается свежая версия; если эта фабрика в ней не изменилась, правка накладывается и отправляется снова | Смена языка или другая фабрика во второй вкладке не должна останавливать сохранение |
| Р2 | 1 | Имя сохраняется без крайних пробелов, пустое поле — под прежним именем. План, не прошедший проверку (например, квоты выше лимита узла), не отправляется: «Не сохранено» с причиной, следующая правка пробует снова | Повтор без правки не поможет |
| Р3 | 1 | Копия несохранённого плана пишется в браузер при каждой правке и удаляется после подтверждения. При открытии: сохранённая фабрика не изменилась — копия применяется и отправляется; изменилась — полоса конфликта. Две вкладки с одной фабрикой делят одну копию | Правка переживает закрытие вкладки и до истечения паузы |
| Р4 | 1 | Открытая фабрика запоминается в `sessionStorage`, запасное значение — `localStorage` | Две вкладки с разными фабриками после обновления остаются каждая на своей |
| Р5 | 1 | Перед выходом из аккаунта сохранение завершается; при неудаче — «Повторить» или «Выйти всё равно», с предупреждением, что копия плана останется в этом браузере | Копия останется в браузере, но увидит её только этот аккаунт |
| Р6 | 1 | Если сервер не ответил, кто вошёл, а в этом браузере последним был аккаунт, показывается ошибка загрузки с «Повторить», а не гостевые фабрики; план без фабрики считать можно | Правки аккаунта не должны уходить в гостевое хранилище |
| Р7 | 2 | Все изменения идут одним запросом `POST /api/workspace/changes`: набор записей, применяется целиком или никак | Перенос всех фабрик, быстрая настройка и импорт меняют несколько записей сразу |
| Р8 | 2 | Новые таблицы добавляются без повышения `user_version`; старая запись после раскладки не удаляется | Автоматический откат деплоя остаётся рабочим |
| Р9 | 2 | Прежний `PUT /api/workspace` отвечает `409 api.workspaceConflict` | Открытая старая страница не перезапишет новые записи и покажет понятный ей текст |
| Р10 | 2 | Время сохранения фабрик гостя хранится отдельным ключом браузера; без него времени просто нет | Формат гостевой записи и файла экспорта не меняется |
| Р11 | 3 | Превышение квоты узла не мешает сохранению: оно показано у мира и фабрик, а расчёт фабрики с квотой больше лимита узла отказывает явно, как сейчас | Иначе уменьшение лимита мира остановило бы автосохранение всех его фабрик |
| Р12 | 3 | При обновлении по миру лента и труба поднимаются, только если в фабрике стоял предел прежнего снимка | Сознательно выбранная младшая лента сохраняется |
| Р13 | 3 | Быстрая настройка в отставшей фабрике сначала просит обновить её по миру | Иначе одно действие незаметно включило бы и чужие новинки |
| Р14 | 3 | `Factory.recalculate?: true` — необязательное поле; снимается, когда расчёт этой фабрики закончился статусом `optimal` или `approximate` | Метка видна в списке и на другом устройстве |
| Р15 | 4 | Удаление открытой фабрики открывает план по умолчанию без фабрики | Показывать удалённый план значило бы предложить сохранить его снова |
| Р16 | 4 | Мир изменён в другой вкладке во время правки прогресса: показан свежий мир, свои отметки остаются черновиком и применяются после просмотра разницы | Объединение само вернуло бы то, что закрыли в другой вкладке |

Отдельно разобраны с пользователем 2026-12-24 и приняты: Р5, Р6, Р11, Р12, Р13, Р14, Р16; четыре отдельных PR; после
отката деплоя видны данные на момент раскладки, а правки, сделанные в прежней
версии, новая не подхватывает; старая единая запись остаётся без срока;
отставшие фабрики обновляются по одной, без «Обновить все».

## Global Constraints

- Решатель и его модель не меняются.
- Новое поле данных необязательно; данные не переписываются при загрузке; файл, который нельзя прочитать честно, отклоняется явно.
- Файл экспорта остаётся одним файлом прежнего формата `schemaVersion: 1`; ревизии и время сохранения в него не попадают.
- «Сохранено» выводится только после ответа хранилища. В аккаунте — «в аккаунте», у гостя — «в этом браузере».
- Пауза автосохранения 1500 мс, не реже раза в 10 000 мс при непрерывном вводе; перед открытием другой фабрики — сразу; расчёт не мешает.
- Автосохранение выключено в предпросмотре и правке заказа по ссылке.
- Тексты — одновременно в `ru.tsx` и `en.tsx`; коды ошибок API — в `errors.ts`, `messages.ts` и обоих пакетах.
- Вид — по макету и токенам `DESIGN.md`; одна главная кнопка на экране; фокус после действия возвращается к изменённому объекту.
- Комментарии — по AGENTS.md. Изменённый `expect` описывается в PR с причиной.
- Проверки задачи: `pnpm exec vitest run <файл>`, `pnpm typecheck` в контейнере, как в [плане волны 2](2026-12-21-ux-backlog-wave2.md). Перед PR: `pnpm test`, `pnpm build`, `pnpm test:ui`. Коммиты — только с разрешения пользователя.

## Review Focus

1. Закрыть вкладку через 300 мс после правки и открыть снова: правка на месте. → задача 3.
2. Фабрику удалили на другом устройстве, а здесь её правят: предлагается сохранить копией, фабрика не воскресает сама. → задача 2.
3. Ответ сервера потерян, но запись прошла: повтор не показывает ложный конфликт с самим собой. → задачи 2 и 6.
4. Быстрая настройка сразу после правки плана: не отказывает из-за своего же автосохранения и не вызывает ложный конфликт. → задача 4.
5. Мир закрыл разгон или удалил общий узел, а фабрика их использует: обновление перечисляет это до применения. → задача 8.

---

## Этап 1. Фабрики не теряются

### Task 1: Автосохранение без React

**Files:** Create `apps/web/src/factoryAutosave.ts`; Test `tests/factory-autosave.test.ts`

**Interfaces — Produces:**

```ts
export type SaveOutcome =
  | { kind: 'saved'; at: string }
  | { kind: 'conflict'; remote: Factory | null }   // null — фабрику удалили
  | { kind: 'invalid' | 'failed'; error: unknown };
export type SaveState =
  | { kind: 'saved'; at: string | null } | { kind: 'saving' }
  | { kind: 'failed' | 'invalid'; error: unknown; lastSavedAt: string | null }
  | { kind: 'conflict'; remote: Factory | null };
export const AUTOSAVE_DELAY = 1500, AUTOSAVE_MAX_WAIT = 10_000;
export function createFactoryAutosave(options: {
  save: (plan: Plan) => Promise<SaveOutcome>; onState: (state: SaveState) => void; savedAt: string | null;
}): { change(plan: Plan): void; flush(): Promise<SaveState>; retry(): Promise<SaveState>; dispose(): void };
```

- [x] **Step 1: тесты с `vi.useFakeTimers()`**, каждый проверяет вызовы `save` и последовательность состояний:
  - `одна запись через 1500 мс после последней правки`: `change(a)`, 1499 мс — 0 вызовов, ещё 1 мс — 1 вызов с `a`.
  - `непрерывный ввод записывается не реже 10 секунд`: `change` каждые 1000 мс 25 раз — 2 вызова.
  - `правка во время записи уходит следующей записью`: пока `save(a)` не завершён, `change(b)`; после ответа состояние остаётся `saving`, затем `save(b)`, затем `saved`. Одновременно не больше одного `save`.
  - `flush записывает сразу и ждёт ответа`; без правок `save` не вызывается.
  - `сбой: retry отправляет последний план`; следующая `change` после сбоя тоже запускает запись.
  - `конфликт останавливает записи`: после `conflict` ни `change`, ни `flush`, ни `retry` не вызывают `save`.
  - `dispose отменяет таймер`, ответ незавершённой записи не вызывает `onState`.
- [x] **Step 2:** запустить, увидеть падение на отсутствующем модуле.
- [x] **Step 3:** реализовать; состояние `saving` ставится при `change`, чтобы «сохранено» не стояло рядом с несохранённой правкой.
- [x] **Step 4:** тесты зелёные, `pnpm typecheck`.

### Task 2: Очередь записей и конфликт одной фабрики

**Files:** Create `apps/web/src/workspaceSave.ts`; Modify `useWorldWorkspace.ts`; Test `tests/workspace-save.test.ts`

**Interfaces — Produces:**

```ts
// workspaceSave.ts
export function samePlan(a: Plan, b: Plan): boolean;  // без Plan.world, порядок ключей не важен
/** `base` — фабрика, от которой начата правка; её хранит вызывающий, а не хранилище. */
export function rebaseFactory(latest: Workspace, base: Factory, mine: Factory):
  | { kind: 'apply'; workspace: Workspace } | { kind: 'done' } | { kind: 'conflict'; remote: Factory | null };
export function createQueue(): <T>(task: () => Promise<T>) => Promise<T>;
// useWorldWorkspace
update(change: (current: Workspace) => Workspace): Promise<Workspace>; // очередь, всегда от последней версии
saveFactory(base: Factory, mine: Factory): Promise<SaveOutcome>;
```

- [x] **Step 1: тесты**
  - `rebaseFactory`: в `latest` изменена другая фабрика → `apply`, обе правки на месте; изменена эта → `conflict` с `remote`; в `latest` уже `mine` → `done`; фабрики нет → `conflict`, `remote: null`; изменился только `plan.world` → `apply` со свежим миром.
  - `createQueue`: вторая задача начинается после первой, отказ первой не отменяет вторую.
- [x] **Step 2:** падение.
  - пробелы: `mine.name = 'Сталь '` сохраняется как «Сталь» и в `Factory.name`, и в `Plan.name`; пустое имя — под именем `base`.
- [x] **Step 3:** реализовать. `saveFactory` всегда начинает с `rebaseFactory(последняя версия, base, mine)`: после чужой записи языка или мира хранилище уже могло перечитать чужую правку этой фабрики. `request` передаёт код ошибки API. `saveFactory` не ставит `busy`, чтобы кнопки и поля не мигали. При `409 api.workspaceConflict` или несовпадении гостевой записи читает свежую версию без сброса `ready` и повторяет один раз через `rebaseFactory`; второй отказ — `failed`. `DomainError`/`ZodError` проверки — `invalid`. Прежний `save(workspace)` остаётся для вызывающих до задачи 7 и проходит через ту же очередь (по факту удалён сразу, причина — в STATUS).
- [x] **Step 4:** тесты, `tests/worlds.test.ts`, `tests/planner-storage.test.ts`, `pnpm typecheck`.

### Task 3: Копия в браузере и открытая фабрика

**Files:** Create `apps/web/src/unsavedPlan.ts`, `apps/web/src/activeFactory.ts`; Test `tests/unsaved-plan.test.ts`

**Interfaces — Produces** (`scope` = `reportCacheScope(ownerId, factoryId)`):

```ts
export const UNSAVED_KEY = 'planovy-otdel:unsaved-factory:v1', ACTIVE_KEY = 'planovy-otdel:active-factory:v1';
export function writeUnsaved(storage: Storage | null, entry: { scope: string; base: Plan; plan: Plan; at: string }): boolean;
export function readUnsaved(storage: Storage | null, scope: string, catalog: Catalog): { base: Plan; plan: Plan; at: string } | null;
export function clearUnsaved(storage: Storage | null, scope: string, saved: Plan): void; // чужую или более новую копию не трогает
export function rememberFactory(owner: string | null, factoryId: string | null): void;
export function rememberedFactory(owner: string | null): string | null;
```

- [x] **Step 1: тесты:** запись и чтение; чужой `scope` не читается; мусор, `null`, план другой версии каталога → `null` без исключения и без удаления записи; бросающее хранилище → `writeUnsaved` возвращает `false`; `sessionStorage` важнее `localStorage`; фабрика другого владельца не возвращается.
- [x] **Step 2–4:** падение, реализация поверх `scopedStorage.ts` и `setUserItem` (по факту — только `setUserItem`), зелёные тесты.

### Task 4: Строка состояния и открытая фабрика в `App`

**Files:** Create `apps/web/src/SaveStatus.tsx`, `apps/web/src/DraftNotice.tsx`, `apps/web/src/useFactoryAutosave.ts`, `apps/web/src/styles/worlds.css`; Modify `App.tsx`, `Worlds.tsx`, `Profiles.tsx`, `styles.css`, `i18n/*`; Test `tests/save-status.test.ts`, `tests/ui/factory-autosave.spec.ts`, `tests/ui/worlds.spec.ts`

**Interfaces — Produces:** `useFactoryAutosave({ store, factoryId, plan, setPlan, enabled })` возвращает `{ state: SaveState; flush(): Promise<SaveState>; open(id: string): Promise<'opened' | 'blocked'>; adopt(factory: Factory): void; retry(); saveCopy(); loadFresh() }`. `adopt` принимает фабрику, изменённую здесь же другим действием (быстрая настройка, правка мира), как новую основу.

- [x] **Step 1: тесты отрисовки `SaveStatus`** (`renderToStaticMarkup`): точные тексты макета для `saving`, `saved` со временем и без, `failed`, `invalid`, `conflict`, плана без фабрики; аккаунт и гость; длинное имя целиком в доступном имени; обычная смена состояния — `role="status"`, сбой и конфликт — `role="alert"`.
- [x] **Step 2: Playwright `factory-autosave.spec.ts`:**
  - правка названия → «Сохраняется» → «Сохранено в этом браузере»; обновление страницы открывает ту же фабрику с правкой;
  - правка и обновление через 300 мс — правка на месте и сохранена;
  - аккаунт, ответ `500` на запись → «Не сохранено в аккаунте», «Повторить» после восстановления → «Сохранено»;
  - две вкладки правят одну фабрику → во второй полоса конфликта; «Сохранить мои правки копией» оставляет обе версии; «Загрузить свежую» показывает чужую;
  - «Новая фабрика» при открытой фабрике создаётся в её мире и включает его рецепты (случай пользователя, раздел «Зачем» дизайна);
  - план без фабрики в аккаунте: строка на расчёте, «Сохранить как фабрику» создаёт её в выбранном мире;
  - открытие другой или новой фабрики при несохранённом черновике или сбое записи требует выбора «Сохранить» или «Заменить»;
  - быстрая настройка через 300 мс после правки цели применяется, цель и рецепты сохранены, конфликта нет; открытый предпросмотр переживает автосохранение;
  - сброс, импорт JSON и открытие профиля сначала записывают фабрику; после них она в хранилище не изменилась;
  - аккаунт, `/api/session` отвечает `500` → ошибка с «Повторить», гостевые фабрики не показаны, расчёт плана без фабрики работает;
  - выход из аккаунта сразу после правки: правка сохранена; при сбое записи — вопрос по Р5, а после «Выйти всё равно» и нового входа правка предлагается при открытии фабрики;
  - заказ по ссылке ничего не сохраняет в фабрику; после его закрытия фабрика заново открывается из хранилища, и правка другой вкладки за это время не перезаписана;
  - 390 px: нет горизонтального переполнения, состояние видно.
- [x] **Step 3:** падение, затем реализация. `.topbar` липкая, её высота прибавляется к `--sticky-top`. Пока запомненная фабрика загружается, `main` — `inert` с текстом «Загружается фабрика»; если её нет — черновик и сообщение. Устаревание предпросмотров сравнивает только мир и план. Кнопки «Сохранить изменения фабрики» и запрет «Новой фабрики» при правках удаляются.
- [x] **Step 4:** обновить `worlds.spec.ts`: шаги с удалённой кнопкой заменить ожиданием «Сохранено»; причину записать в PR.
- [x] **Step 5:** `docs/invariants.md` (автосохранение, конфликт, ключи браузера), `docs/STATUS.md`, `DESIGN.md` (липкая полоса, строка сохранения); полная проверка этапа.

---

## Этап 2. Раздельное хранение

Выполнен в ветке `worktree-rec3-stage2-storage`, [PR 32](https://github.com/angrymuskrat/another-satisfactory-calculator/pull/32). Отличия от текста задач:

- `savedAt` — `{ worlds, factories }` по ID записи (`RecordTimes`), как и ревизии: ID мира и фабрики могут совпасть.
- `readWorkspace` и `writeChanges` принимают версию каталога для пространства без единой записи; проверку итогового пространства `writeChanges` получает параметром `check` и записывает то, что она вернула.
- ID конфликтующих записей лежат в поле `ids` ответа, а не в `params`: параметр сообщения не бывает массивом (`MessageParam`).
- Порядок записей `diffWorkspace` не сравнивает: новые записи всегда добавляются в конец, как делают все экраны.
- Сверх плана: при отказе проверки — локальной или серверной при изменившихся записях аккаунта — клиент перечитывает и повторяет один раз (`writeOverLatest`, `recordsIo`): прежде устаревшую копию чужих записей исключала общая ревизия; полоса конфликта называет время чужой записи (макет).
- `removeLegacyPlans` в разложенном пространстве фабрики не чистит: запись изменений не даёт разложить фабрику с прежней целью.
- `App.tsx`, `Worlds.tsx` и `RecipeSetup.tsx` на `update` перешли ещё на этапе 1; здесь в `App.tsx` только время для полосы конфликта.

### Task 5: Разница двух рабочих пространств

**Files:** Create `packages/domain/workspaceChanges.ts`; Test `tests/workspace-changes.test.ts`

**Interfaces — Produces:**

```ts
export interface WorkspaceChanges {
  worlds: { base: number; world: World }[];        // base 0 — новая запись
  factories: { base: number; factory: Factory }[];
  removedWorlds: { id: string; base: number }[];
  removedFactories: { id: string; base: number }[];
  locale?: string;
}
export type RecordRevisions = { worlds: Record<string, number>; factories: Record<string, number> };
export function diffWorkspace(before: Workspace, after: Workspace, revisions: RecordRevisions): WorkspaceChanges;
export function applyChanges(current: Workspace, changes: WorkspaceChanges): Workspace;
```

- [x] **Step 1: тесты:** правка одной фабрики → ровно одна запись; одинаковые пространства → пустые списки; создание, удаление, язык; `applyChanges(before, diffWorkspace(before, after, r))` равно `after`, включая порядок; перенос трёх фабрик в новый мир → один мир и три фабрики.
- [x] **Step 2–4:** падение, реализация, зелёные тесты.

### Task 6: Таблицы, раскладка и API

**Files:** Create `apps/api/workspaceStore.ts`; Modify `apps/api/db.ts`, `worlds.ts`, `legacyPlans.ts`, `errors.ts`, `packages/domain/messages.ts`, `i18n/*`, `apps/api/README.md`; Test `tests/workspace-store.test.ts`, `tests/api.test.ts`

**Interfaces — Produces:**

```ts
export interface StoredWorkspace { workspace: Workspace; revisions: RecordRevisions; savedAt: Record<string, string | null> } // savedAt по id записи
export function readWorkspace(db: DatabaseSync, ownerId: string): StoredWorkspace;
export function writeChanges(db: DatabaseSync, ownerId: string, changes: WorkspaceChanges, now: string):
  | { kind: 'saved'; revisions: RecordRevisions; savedAt: Record<string, string> } | { kind: 'conflict'; ids: string[] };
```

Таблицы, `CREATE TABLE IF NOT EXISTS` при каждом открытии, `user_version` остаётся 2:
`workspace_records(user_id, kind 'world'|'factory', id, position, revision, updated_at NULL, data, PRIMARY KEY(user_id, kind, id))`,
`workspace_settings(user_id PRIMARY KEY, locale NULL)`. Строка в `workspace_settings` означает, что запись разложена.

`GET /api/workspace` → `{ ownerId, workspace, revisions, savedAt }`. `POST /api/workspace/changes` `{ expectedOwnerId, changes }`, предел 8 МиБ → `{ ownerId, revisions, savedAt }` только изменённых записей, чтобы автосохранение не скачивало всё пространство; `409 api.recordConflict` с `params.ids`.

- [x] **Step 1: тесты**
  - чтение неразложенной записи: пространство то же, все ревизии 1, `savedAt` — `null`, в базе ничего не изменилось;
  - первое изменение раскладывает всё в одной транзакции; собранное обратно равно прежнему `parseWorkspace(data)`; строка `workspaces` побайтно прежняя; порядок записей сохранён;
  - ошибка посреди раскладки → откат, чтение по-прежнему даёт старую запись;
  - запись одной фабрики не меняет ревизии и `updated_at` остальных;
  - два изменения разных фабрик от одного состояния проходят оба; одной — второе `409` с её id, ни одна запись набора не применена;
  - повтор того же запроса после успеха: данные совпадают с сохранёнными или удаляемой записи уже нет → `saved`, а не конфликт;
  - удаление мира с фабриками → `400`; чужой владелец → `409`; без сессии → `401`; 101-й мир и 501-я фабрика → `400`;
  - раскладка старой записи с фабриками без мира, прежними целями и `locale` сохраняет всё, что читалось до неё;
  - `PUT /api/workspace` → `409 api.workspaceConflict`;
  - `removeLegacyPlans` чистит оба вида и возвращает верное число;
  - база, созданная новой версией, открывается проверкой `user_version` прежней (значение 2).
- [x] **Step 2–4:** падение, реализация (`BEGIN IMMEDIATE`; результат `applyChanges` проходит `parseWorkspace` и `validateWorkspaceCatalog`), зелёные тесты. Тесты прежнего `PUT` в `api.test.ts` и `workspace-locale.test.ts` переносятся на новый запрос; каждый перенос — в PR.

### Task 7: Клиент на записях

**Files:** Modify `useWorldWorkspace.ts`, `workspaceSave.ts`, `App.tsx`, `Worlds.tsx`, `RecipeSetup.tsx`; Test `tests/workspace-save.test.ts`, `tests/ui/factory-autosave.spec.ts`

**Interfaces — Consumes:** `diffWorkspace`, ответы задачи 6. **Produces:** `store.savedAt: Record<string, string | null>`; прежний `store.save` удалён, вызывающие переходят на `update`.

- [x] **Step 1: тесты:** правка фабрики шлёт одну запись; `409` по чужой записи набора → перечитать и повторить; по своей → `conflict`; гость по-прежнему пишет одну строку `ficsit-workspace-v1` прежнего вида. Playwright: смена языка в одной вкладке не останавливает автосохранение в другой.
- [x] **Step 2–4:** падение, реализация, зелёные тесты.
- [x] **Step 5:** AGENTS.md «Сохранённые данные» (согласованная раскладка), `docs/invariants.md`, `docs/deploy.md` (откат после раскладки показывает данные на её момент, правки после отката не переносятся), `docs/STATUS.md`; полная проверка этапа.

---

## Этап 3. Фабрика как снимок

### Task 8: Правила снимка

**Files:** Create `packages/domain/factoryWorld.ts`; Modify `worlds.ts`, `sharedResources.ts`, `messages.ts`, `i18n/*`; Test `tests/factory-world.test.ts`, `tests/worlds.test.ts`, `tests/shared-resources.test.ts`

**Interfaces — Produces:**

```ts
export interface SnapshotDiff {
  added: { recipes: string[]; buildings: string[]; milestones: string[] };
  removed: { recipes: string[]; buildings: string[]; milestones: string[] }; // только то, что фабрика использует или включила
  belt?: [string, string]; pipe?: [string, string]; overclock?: boolean;
  detachedNodes: SharedResourceNode[]; empty: boolean;
}
export function newFactoryPlan(catalog: Catalog, world: World, name: string): Plan;
export function factoryLag(factory: Factory, world: World): SnapshotDiff;
export function prepareFactoryUpdate(catalog: Catalog, factory: Factory, world: World): { factory: Factory; diff: SnapshotDiff };
export function prepareFactoryMove(catalog: Catalog, factory: Factory, target: World): { factory: Factory; diff: SnapshotDiff };
export function prepareDefaultWorld(catalog: Catalog, factories: Factory[], id: string, name: string): { world: World; factories: Factory[] };
export function sharedQuotaExcess(workspace: Workspace): { worldId: string; node: SharedResourceNode; allocated: number; factoryIds: string[] }[];
```

- [ ] **Step 1: тесты**
  - `newFactoryPlan`: включено ровно открытое в мире, лента и труба мира;
  - правка мира не меняет ни одной фабрики; переименование мира не делает фабрику отставшей;
  - `factoryLag`: 2 новых рецепта → `added.recipes` из двух; выключенный в фабрике открытый рецепт не считается новым;
  - обновление: новые включены, выключенные ранее остались выключенными, закрытые перечислены и выключены, лента по Р12; `recalculate: true`, если изменились рецепты, здания, транспорт или узлы;
  - мир закрыл разгон при частоте 150 % → `overclock: false` в разнице, частота не меняется молча;
  - узел удалён → источник становится обычным потоком с тем же лимитом, узел в `detachedNodes`;
  - перенос: закрытые в целевом мире выключены, неоткрытые прежде не включены, общий узел отвязан; без выключений `recalculate` не ставится;
  - мир по умолчанию открывает скважины и усилители, если их использует хотя бы одна фабрика, и все добытчики, не выключенные хотя бы в одной; `effectivePlan` каждой фабрики до и после переноса даёт те же включённые наборы, ленту, трубу и источники; пустой набор рецептов допустим;
  - `parseWorkspace` принимает снимок прежней ревизии, отклоняет ревизию больше ревизии мира, чужой мир и неизвестные каталогу ID;
  - сумма квот выше лимита сохраняется и перечислена в `sharedQuotaExcess`, для удалённого узла лимит 0; лимиты берутся из текущего мира, расчёт со старым снимком проходит; ссылка на узел, которого нет в снимке, по-прежнему отклоняется.
- [ ] **Step 2–4:** падение, реализация. `validatePlanSharedResources` проверяет только строение ссылок, превышения лимитов переносятся в отдельную проверку для `effectivePlan`. `samePlan` и `rebaseFactory` теперь считают снимок мира частью фабрики и не подменяют его. `applyWorldUpdate` больше не меняет фабрики; `createFactory` сохраняет снимок, если он уже от этого мира. Тест «apply обновляет обе фабрики» меняется на обратный — это решение дизайна.

### Task 9: Быстрая настройка, правка мира, «Нужен пересчёт»

**Files:** Modify `recipeProgress.ts`, `RecipeSetup.tsx`, `App.tsx`, `Worlds.tsx`, `i18n/*`; Test `tests/recipe-progress.test.ts`, `tests/ui/recipe-progress.spec.ts`

- [ ] **Step 1: тесты:** быстрая настройка меняет мир и открытую фабрику, вторая фабрика не изменена и отстала; в отставшей фабрике — сообщение и «Посмотреть и обновить» (Р13); подпись «Изменятся мир „X“ и эта фабрика; остальные фабрики мира: N»; `recalculate` снимается после расчёта `optimal`/`approximate` и остаётся после `infeasible`, `timeout`, `error` и отмены.
- [ ] **Step 2–4:** падение, реализация, зелёные тесты.
- [ ] **Step 5:** `docs/invariants.md` (снимок, квоты), `docs/deploy.md` (версия этапа 2 не прочитает отставшую фабрику и метку пересчёта; данные при этом целы), `docs/STATUS.md`; полная проверка этапа.

---

## Этап 4. Страница

### Task 10: Карточки миров и строки фабрик

**Files:** Create `WorldCard.tsx`, `FactoryRow.tsx`, `WorldEditor.tsx` (перенос редактора прогресса из `Worlds.tsx`); Modify `Worlds.tsx`, `styles/worlds.css`, `i18n/*`; Test `tests/worlds-page.test.ts`, `tests/ui/worlds.spec.ts`

- [ ] **Step 1: тесты отрисовки:** сводка мира; отставшая фабрика с числами; «Нужен пересчёт»; превышение квоты; время сохранения и его отсутствие; мир без фабрик; пустая страница; гость. Длинные имена не обрезаются в строке.
- [ ] **Step 2: Playwright** по сценариям макета: создать мир и фабрику; обновить по миру с просмотром; конфликт правки мира из двух вкладок (Р16): закрытое в другой вкладке не возвращается без просмотра; перенести с перечнем выключаемого; удалить фабрику; мир с фабриками не удаляется и перечисляет их; Escape закрывает подтверждение и возвращает фокус; ввод названия новой фабрики переживает завершившееся автосохранение; 390, 1200 и 1440 px без переполнения; английский интерфейс.
- [ ] **Step 3–4:** падение, реализация по макету. Подтверждения — под своей строкой, не в модальном окне. В редакторе мира «Применить к миру и N фабрикам» становится «Сохранить прогресс» с числом фабрик, которые отстанут; сбой записи мира показан в редакторе, черновик не теряется; конфликт — по Р16.

### Task 11: Фабрики без мира и файлы

**Files:** Modify `Worlds.tsx`, `i18n/*`; Test `tests/ui/worlds.spec.ts`, `tests/worlds.test.ts`

- [ ] **Step 1: тесты:** «Перенести все в мир» создаёт один мир и не меняет планы; конфликт одной фабрики отменяет весь перенос; старый файл с фабриками без мира попадает в группу «Без мира»; экспорт после импорта читается прежней схемой, если отставших фабрик нет; экран доступности (`accessibility.spec.ts`) и контраст (`contrast.spec.ts`) покрывают страницу с раскрытым подтверждением.
- [ ] **Step 2–3:** падение, реализация, зелёные тесты.
- [ ] **Step 4:** `docs/invariants.md`, `DESIGN.md`, `README.md`, перенос REC-3 из бэклога в историю; полная проверка этапа.

## Вне плана

История версий, второй список рецептов мира, FAC-1, WLD-1, удаление старой единой записи, «Обновить все» для отставших фабрик.
