# Редизайн «Плановый отдел»: этап 5 — состояния и движение

> **Для исполнителей-агентов:** обязательный навык — superpowers:subagent-driven-development; шаги отмечаются чекбоксами `- [ ]`.

Дата: 2026-11-30. Статус: реализован и слит в `master`.

**Цель:** отчёт переживает перезагрузку, ход расчёта виден честно, интерфейс получает сдержанное движение.

**Архитектура:** кеш отчёта — отдельный модуль над `localStorage`, который подключается только к основному расчёту `App`; план, ссылки и workspace не меняются. Ход расчёта берётся из уже приходящих частичных отчётов. Движение — только CSS поверх токенов; начальное состояние анимации задаётся в `@keyframes from`, поэтому без анимации элемент сразу виден.

**Стек:** React 19, Vite 7, CSS, Vitest, Playwright 1.63.

**Спецификация:** [дизайн](2026-11-26-ui-redesign-design.md), разделы «Состояния и движение» и «Последний отчёт после перезагрузки»; [общий план](2026-11-26-ui-redesign-implementation.md), этап 5.

## Глобальные ограничения

- Действуют ограничения общего плана. `packages/solver` и `packages/domain` не меняются.
- Записей не больше 10; одна запись — до 1 МиБ (1 048 576 символов JSON), все вместе — до 2 МиБ.
- Быстрый заказ, заказ по ссылке и проверка снабжения кеш не читают и не пишут.
- Каждая новая строка есть в `ru.tsx` и `en.tsx`.
- Анимация не скрывает содержимое без поддержки анимаций; при `prefers-reduced-motion` состояние меняется без перемещения.
- Коммиты — только по указанию пользователя; «готово» означает рабочее дерево с зелёными проверками.

## Уточнения к спецификации

Измерено 2026-11-30 на коммите 54f01c7, Node 24.20 в Docker.

| Находка | Решение |
| --- | --- |
| После «Принять вариант» план заменяется на план варианта (`useSolver.ts:72`), отпечаток отправленного плана больше не совпадает | Запись хранит ещё `accepted: { id, planHash }`; чтение совпадает по любому из двух отпечатков |
| Порядок ключей плана меняется при чтении черновика через Zod: у контрольного заказа из 14 продуктов `JSON.stringify` до и после различаются, у плана по умолчанию совпадают | Отпечаток — SHA-256 от канонического JSON (ключи отсортированы рекурсивно) |
| Десять записей по 1 МиБ больше обычной квоты `localStorage`. Реальные отчёты: 27 КБ (план по умолчанию), 142 КБ (14 продуктов) | Общий предел 2 МиБ; при ошибке записи данных пользователя кеш удаляется и запись повторяется один раз |
| Версия каталога не меняется при правке решателя, отчёт прежней сборки показался бы как текущий | В отпечаток входит `solverBuild` — адрес собранного worker с хешем содержимого (`./solver.worker?worker&url`) |
| После перезагрузки фабрика не открыта (`App.tsx:48`), поэтому чтения «при монтировании» для фабрик мало | Чтение при каждой смене области редактирования |
| `useSolver` используют ещё `QuickOrder.tsx:77` и `SupplyGaps.tsx:32` | Кеш — необязательный параметр, его передаёт только `App.tsx:107` |
| Решатель продолжает поиск, только если JSON планов прежних вариантов совпадает с новыми (`packages/solver/variants.ts:54`); после перезагрузки порядок ключей другой, а `smoothPowerExtraMachines`, `resourcesFirst`, `recipesFirst` решатель дописывает вариантам в конец | Любой вызов `useSolver` отправляет `solverPlan(plan)` (`useSolver.ts:143`, `solverPlan.ts`): порядок `parseCatalogPlan`, три настройки последними. Если порядок разойдётся, поиск начнётся заново, результат не исказится |
| Отчёт, у которого все варианты со статусом `error` и нет рабочих планов, — сбой запуска worker, а не расчёт | Такой отчёт не кешируется (`useSolver.ts:20,132`) |
| Проверка формы не покрывает каждое поле отчёта | Восстановленный отчёт проверяется формой, `parseCatalogPlan` каждого решённого плана и границей отрисовки `RestoredReportBoundary`: ошибка показа снимает его с пометкой «повреждён», ошибка свежего отчёта не глотается |
| «Продолжить оптимизацию» досчитывает выборку вариантов, а не хвост списка (`variants.ts:58`): `total - pending.length + 1` показал бы чужой номер | Номер — позиция `pending[0]` в `report.variants` (`SolveProgress.tsx:5`); если `pending` пуст или id не найден, номера нет. Пока решается первый вариант, полоса бежит, а не стоит пустой |
| Живая область, вставленная вместе с текстом, читается не всегда | На экране один постоянно смонтированный sr-only статус хода расчёта (`PlanResults.tsx`, `QuickOrder.tsx`) и один — сообщений кеша (`ReportCacheNote.tsx`); видимые панель и плашки без роли |

Сознательное ограничение: отчёт отменённого или остановленного по времени расчёта не сохраняется, потому что кеш пишется только по завершении (`done` без `error`).

## Фокус ревью

1. **План изменён до чтения кеша.** Пока считается хеш, пользователь правит план или запускает расчёт — запись не показывается и не затирает новый расчёт. Тест — задача 5.2.
2. **Выход из аккаунта во время записи.** Отложенная запись не возвращает отчёт вышедшего пользователя. Тест — задача 5.1.
3. **Нет места при сохранении черновика.** Кеш уступает место, черновик сохраняется. Тест — задача 5.1.
4. **Запись с неизвестной формой** (другая вкладка, ручная правка) не роняет экран: явное сообщение, расчёт доступен. Тесты — 5.1 и 5.2.
5. **Анимация и проверки контраста.** Полупрозрачный кадр появления не даёт ложных падений `contrast.spec.ts`. Тест — задача 5.4.

## Файлы

| Файл | Ответственность |
| --- | --- |
| `apps/web/src/reportCache.ts` (новый) | формат, чтение, запись, вытеснение, очистка, запись данных пользователя с уступкой места |
| `apps/web/src/useSolver.ts` | сохранение по завершении и принятию, восстановление |
| `apps/web/src/ReportCacheNote.tsx` (новый) | пометка «восстановлен» и сообщения кеша |
| `apps/web/src/SolveProgress.tsx` (новый) | ход расчёта |
| `apps/web/src/styles/motion.css` (новый) | токены и правила движения |
| `apps/web/src/quickOrderPlan.ts`, `QuickOrder.tsx` | цепочка быстрого заказа |

---

### Задача 5.1. Модуль кеша

**Файлы:** создать `apps/web/src/reportCache.ts`, `tests/report-cache.test.ts`; изменить `App.tsx:146`, `planStorage.ts:20`, `useConstructionMarks.ts:50`, `SchematicPosition.tsx:28`.

**Даёт:**

```ts
export const REPORT_CACHE_KEY = 'planovy-otdel:report-cache:v1';
export interface ReportIdentity { scope: string; planJson: string; catalogVersion: string; solverBuild: string }
export type CachedReport =
  | { kind: 'hit'; report: ProductionVariants; acceptedId: string | null; savedAt: string }
  | { kind: 'miss' } | { kind: 'corrupt' };
export function reportCacheScope(owner: string | null, factoryId: string | null): string;
export function canonicalJson(value: unknown): string;
export function readCachedReport(storage: Pick<Storage, 'getItem'>, identity: ReportIdentity): Promise<CachedReport>;
export function writeCachedReport(storage: Pick<Storage, 'getItem' | 'setItem'>, entry: ReportIdentity & {
  report: ProductionVariants; accepted?: { id: string; planJson: string }; savedAt: string;
}, isCurrent?: () => boolean): Promise<'saved' | 'too-large' | 'failed' | 'skipped'>;
export function clearOwnerReports(storage: Pick<Storage, 'getItem' | 'setItem'>, owner: string): Promise<void>;
export function setUserItem(storage: Pick<Storage, 'setItem' | 'removeItem'>, key: string, value: string): void;
```

Решения:
- Область: `guest`, `guest:factory:<factoryId>`, `user:<owner>:draft`, `user:<owner>:factory:<factoryId>`; части кодируются `encodeURIComponent` (по ревью PR: фабрика с ID `draft` делила область с черновиком).
- Записи и очистка идут через одну очередь модуля, чтобы поздний хеш не обогнал более новую запись. `isCurrent` проверяется непосредственно перед `setItem`.
- Запись той же области заменяется. Вытеснение — по `savedAt`, пока записей больше 10 или сумма больше 2 МиБ.
- Форма при чтении: `variants` — непустой массив, у каждого строки `id` и `label.code`, объект `plan`, известный `result.status`, массивы `products`, `steps`, `resources`, `warnings`, `diagnostics`; иначе `corrupt`. То же требуется от `workingPlans`, если они есть. У отчёта Парето (`report.pareto`) `variants` может быть пустым.
- `writeCachedReport` поверх повреждённого ключа начинает новый список: кеш восстановим расчётом.
- `setUserItem` при исключении удаляет `REPORT_CACHE_KEY` и повторяет `setItem` один раз; второе исключение выходит наружу.

- [x] **Шаг 1. Падающие тесты** (хранилище — `Map` с квотой в тесте):
  - `запись и чтение того же плана, каталога и сборки → hit с тем же отчётом`;
  - `порядок ключей плана не влияет: отчёт контрольного заказа находится после parseCatalogPlan`;
  - `принятый вариант: план варианта → hit и acceptedId; исходный план → hit и acceptedId null`;
  - `другой план, версия каталога, сборка решателя, область → miss`; `ключа нет → miss`;
  - `повреждённый JSON и неизвестная форма → corrupt, ключ не переписан`;
  - `11-я запись вытесняет самую старую`; `сумма больше 2 МиБ вытесняет самые старые`;
  - `отчёт больше 1 МиБ → too-large, ключ не изменён`;
  - `QuotaExceededError → failed, исключение не выходит`;
  - `две записи подряд без ожидания → остаётся вторая`;
  - `clearOwnerReports('u1') удаляет только user:u1:*, в том числе после незавершённой записи`;
  - `isCurrent вернул false → skipped, ключ не изменён`;
  - `setUserItem: нет места → кеш удалён, значение записано`; `места нет и без кеша → исключение`.
- [x] **Шаг 2.** `pnpm test tests/report-cache.test.ts` — падают.
- [x] **Шаг 3.** Реализовать; четыре места записи перевести на `setUserItem`. Сигнатуры `saveGuestWorkspace` и записи позиций расширить `removeItem`.
- [x] **Шаг 4.** `pnpm test`, `pnpm typecheck` — проходят.

### Задача 5.2. Подключение кеша

**Файлы:** `useSolver.ts`, `App.tsx`, `Profiles.tsx`, `ReportCacheNote.tsx`, `ru.tsx`, `en.tsx`; тест `tests/ui/report-cache.spec.ts`.

**Использует:** всё из 5.1. **Даёт:** `useSolver(catalog, plan, kind?, cache?: { scope: string | null })`; в результате хука — `restoredAt: string | null`, `cacheIssue: 'too-large' | 'failed' | 'corrupt' | null`.

Решения:
- `scope` равен `null`, пока workspace не загружен, и в режиме заказа (`isolated`): кеш не читается и не пишется.
- Чтение — при смене `scope` на непустой, если нет работающего worker и показанный отчёт не относится к текущему плану. После хеширования повторно сверяются область, план и отсутствие нового расчёта.
- При `hit`: `report`, `solvedInput` = текущий план, `baseline` = null; при `acceptedId` — вариант выбран и `choosing` = false. Без `acceptedId` первый решённый вариант показывает существующий автопоказ.
- Запись по `done` без `error` и после `choose`. Область запоминается при запуске расчёта; при несовпадении с текущей запись пропускается. Восстановленный отчёт при `choose` пишется с прежним `savedAt`.
- `calculate` сбрасывает `restoredAt` и `cacheIssue`.
- `Profiles`: после успешного `POST /auth/logout` — `clearOwnerReports(localStorage, user.id)`, затем прежние действия.

Тексты:

| Ключ | Русский | English |
| --- | --- | --- |
| `restored(when)` | `Отчёт восстановлен из браузера. Рассчитан ${when}.` | `Report restored from this browser. Calculated ${when}.` |
| `tooLarge` | `Отчёт слишком большой для сохранения в браузере. После перезагрузки рассчитайте заново.` | `The report is too large to keep in this browser. Recalculate after reloading.` |
| `failed` | `Браузер не сохранил отчёт. После перезагрузки рассчитайте заново.` | `The browser did not keep the report. Recalculate after reloading.` |
| `corrupt` | `Сохранённый отчёт повреждён и не показан. Рассчитайте заново.` | `The saved report is damaged and is not shown. Recalculate.` |

- [x] **Шаг 1. Падающие сценарии Playwright:**
  - `расчёт → перезагрузка → «Результаты»: табло с теми же числами и пометкой «восстановлен», черновик не изменился`;
  - `принят второй вариант → перезагрузка → показан он, «Принять вариант» нет`;
  - `перезагрузка → правка плана → «Требуется пересчёт», табло нет, пометки «восстановлен» нет`;
  - `фабрика мира: расчёт → перезагрузка → открыть фабрику → отчёт восстановлен; у другой фабрики его нет`;
  - `выход → вход → перезагрузка → отчёта аккаунта нет`;
  - `повреждённый ключ → сообщение, «Рассчитать» работает`;
  - `быстрый заказ и проверка снабжения ключ кеша не меняют`;
  - `правка плана сразу после загрузки: чтение кеша задержано подменой crypto.subtle.digest → отчёт не показан`.
- [x] **Шаг 2.** Запустить — падают.
- [x] **Шаг 3.** Реализовать.
- [x] **Шаг 4.** `report-cache.spec.ts`, `variants.spec.ts`, `pareto.spec.ts`, `worlds.spec.ts`, `quick-order.spec.ts`, `language.spec.ts` — проходят; в сборке ровно один файл `solver.worker-*.js`.

### Задача 5.3. Ход расчёта

**Файлы:** `SolveProgress.tsx`, `useSolver.ts` (`startedAt: number | null`), `ProductionVariants.tsx`, `ParetoResults.tsx`, `QuickOrder.tsx:84`, `Results.tsx:98-102`, `ru.tsx`, `en.tsx`; тест — `tests/solve-progress.test.ts` и `tests/ui/variants.spec.ts`.

**Даёт:** `currentVariant(report: ProductionVariants | null, pending: string[]): { index: number; total: number } | null` — чистая функция в `SolveProgress.tsx`; `total` = число вариантов, `index` = позиция `pending[0]` (см. «Уточнения»); `null` до первого частичного отчёта, для Парето и заказа.

Тексты: `Решаем вариант ${k} из ${n}` / `Solving option ${k} of ${n}`; до первого ответа — прежняя `results.balancing`; быстрый заказ — прежняя `quickOrder.calculating`. Время — `м:сс`, вне живой области, чтобы экранный диктор не читал его каждую секунду. Панель видна всё время расчёта, в том числе при раннем выборе варианта; находится вне `.results-column`. Пока идёт расчёт, пустая иллюстрация «Результат не рассчитан» не показывается.

- [x] **Шаг 1. Падающие тесты:** `4 варианта, pending 4 → 1 из 4; pending 1 → 4 из 4; null-отчёт и Парето → null`; Playwright с `holdLaterVariants`: `после первого варианта — «Решаем вариант 2 из 4», время растёт, пустой иллюстрации и success-плашки нет`; `быстрый заказ: время без «варианта k»`.
- [x] **Шаг 2.** Запустить — падают (юнит-тесты; сценарии Playwright без отдельного RED, см. `docs/STATUS.md`). **Шаг 3.** Реализовать.
- [x] **Шаг 4.** `variants.spec.ts`, `planner-layout.spec.ts`, `pareto.spec.ts`, `quick-order.spec.ts` — проходят. Изменяется `variants.spec.ts:154`: `.results-column .spinner` → `.results-column .solve-progress`, рядом проверка видимой `.solve-progress`.

### Задача 5.4. Движение (`impeccable animate`)

**Файлы:** `styles/motion.css`, `styles.css` (импорт), `ResultBoard.tsx`, `Results.tsx`, `SolveProgress.tsx`, `DESIGN.md` (строки 270, 285, 438), `contrast.spec.ts`, `visual-freeze.spec.ts`; тест `tests/ui/motion.spec.ts`.

Токены: `--motion-fast: 120ms`, `--motion-base: 180ms`, `--motion-slow: 240ms`, `--motion-ease: cubic-bezier(0.2, 0, 0, 1)`. Анимируются только `opacity`, `transform` и цвет.

| Что | Как | При reduced-motion |
| --- | --- | --- |
| Табло появляется | панели `opacity` 0→1 и сдвиг 6 px, `--motion-slow` | сразу на месте |
| «Дальше строим» сменился | название и параметры с ключом `step.id`: `opacity` и сдвиг 4 px, `--motion-base`; `.board-actions` без ключа, иначе кнопка пересоздаётся и теряет фокус | текст меняется сразу |
| Ячейка и сегмент «Построено» | цвет ячейки; сегмент — `scaleX` вместо `width`, `--motion-base` | сразу новое состояние |
| Раздел раскрыт | тело раздела `opacity`, `--motion-base` | сразу |
| Лента хода расчёта | доля `(k-1)/n` через `scaleX`; до первого ответа — бегущая полоса | статичная полоса |

- [x] **Шаг 1. Падающие сценарии:** `обычный режим: после расчёта у панелей табло есть анимация (animationName не none)`; `reducedMotion: 'reduce': отметка меняет «Дальше строим» и ячейку, document.getAnimations() пуст, панели непрозрачны`; `фокус: после «Отметить построенными» с клавиатуры фокус остаётся на кнопке действия`.
- [x] **Шаг 2.** Запустить — падают. **Шаг 3.** Реализовать; `contrast.spec.ts` и `visual-freeze.spec.ts` — `page.emulateMedia({ reducedMotion: 'reduce' })`.
- [x] **Шаг 4.** `motion.spec.ts`, `result-board.spec.ts`, `contrast.spec.ts`, `accessibility.spec.ts` — проходят; `DESIGN.md` проходит `@google/design.md lint` без ошибок.

### Задача 5.5. Ленивые иконки

**Файлы:** `controls.tsx:19`; тест в `tests/ui/planner-layout.spec.ts`.

`loading="lazy"` и `decoding="async"` стоят до `src`. Иконки связей схемы — SVG `<image>` (`Schematic.tsx:156`), они не меняются.

- [x] **Шаг 1. Падающий сценарий:** `«Рецепты» 1440×900: часть иконок каталога не запрошена до прокрутки; после прокрутки к последней карточке её иконка загружена`.
- [x] **Шаг 2–4.** Падает → реализовать → проходит.

### Задача 5.6. Вся цепочка быстрого заказа

**Файлы:** `quickOrderPlan.ts`, `QuickOrder.tsx`, `quickOrder.css`, `ru.tsx`, `en.tsx`; тесты `tests/quick-order.test.ts`, `tests/ui/quick-order.spec.ts`.

**Даёт:** `productionBlocks(production: ConstructionGroup[]): { cyclic: boolean; groups: ConstructionGroup[] }[]` в порядке `orderDependencies`; `firstProductionBlock` возвращает её первый элемент или `null`.

Под первым блоком — свёрнутый `<details>` «Вся цепочка · ${n} блоков» (склонение через `plural`; English: `Full chain · ${n} blocks`), нумерованный список всех блоков той же разметкой машины. При одном блоке раздела нет.

- [x] **Шаг 1. Падающие тесты:** `20 пластин: два блока, плавильня раньше конструктора, простаивающих линий нет`; `цикл остаётся одним блоком с cyclic`; Playwright: `раздел свёрнут, открывается с клавиатуры, показывает конструктор`.
- [x] **Шаг 2–4.** Падает → реализовать → проходит (юнит-тесты; сценарий Playwright без отдельного RED, см. `docs/STATUS.md`).

### Задача 5.7. Документация и проверки

- [x] `docs/STATUS.md` — раздел этапа; `docs/invariants.md`, «Интерфейс» и «Миры, фабрики и сохранения» — кеш, ход расчёта, движение; `DESIGN.md` — в 5.4.
- [x] `impeccable harden` по состояниям кеша и хода расчёта.
- [ ] `pre-ship` и `local/pre-pr-checklist.md`: `pnpm typecheck`, `pnpm test`, `pnpm build`, полный Playwright на смерженном дереве в Docker; детектор impeccable по URL 1920 и 390 — находок не больше 5 и 4.

## Порядок

5.1 → 5.2 → 5.3 → 5.4; 5.5 и 5.6 независимы. Исполнители идут по одному: 5.2, 5.3 и 5.6 меняют `ru.tsx` и `en.tsx`. После каждой задачи — ревью субагентом, в конце — ревью ветки.
