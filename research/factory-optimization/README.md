# Оптимизация крупных заводов

[Открыть обзор](index.html) · [Проверить основания выводов](proofs/README.md) · [Выбрать следующий опыт](hypotheses.md)

**Полный заказ — от 199 до 203 машин.** На [203](solutions/factory-203.json) есть допустимый план. [204](solutions/factory-204.json) — исходный ориентир. [202](solutions/partial-factory-202.json) дают только 99,2455% каждого продукта. При импорте линии закреплены. Для свободного поиска есть [исходный заказ](fixtures/order.json) и [уменьшенный заказ](fixtures/partial-order.json).

## Запуск в PowerShell

Стенд рассчитан на расположение `research/factory-optimization` в этом репозитории. Снимок экспериментов — `daba084`. Нужны зависимости проекта, подготовленный HiGHS WASM, Node.js 24 и Python 3.10 x64. Установка проекта описана в [корневом README](../../README.md). Для просмотра HTML ничего устанавливать не нужно.

Из корня проекта при первом запуске

```powershell
node scripts/prepare-highs.mjs
Set-Location research/factory-optimization
python -m venv .venv
.venv/Scripts/python -m pip install --only-binary=:all: -r requirements.txt
```

Далее из каталога исследования

```powershell
.venv/Scripts/python scripts/run.py list
.venv/Scripts/python scripts/check.py
.venv/Scripts/python scripts/run.py verify
```

`check.py` проверяет ссылки обзора, состав первых серий, отклонение ошибочных параметров, параллельный запуск двух одинаковых задач и неизменность снимков. `verify` повторяет проверку трёх планов, сравнение модели, рациональную реконструкцию двух полных планов и проверку ограничений Бендерса. Для этих команд нужны включённые проверки Python, не используйте `-O`.

### Примеры коротких прогонов

```powershell
.venv/Scripts/python scripts/run.py audit --seconds 2
.venv/Scripts/python scripts/run.py 01 union --seconds 3
.venv/Scripts/python scripts/run.py 02 seed --seconds 3
.venv/Scripts/python scripts/run.py 03 demand --seconds 2
.venv/Scripts/python scripts/run.py 04 reverse --seconds 2
.venv/Scripts/python scripts/run.py 04 combo --seconds 2
```

Команда печатает каталог `.runs/<серия>-<опыт>-<идентификатор>`. Внутри лежат `command.json`, временные копии скриптов и входов. Результаты 01 и 02 пишутся в `runs` и `proofs`, третьей и четвёртой серий — в `proof3` и `proof4`. Аудит печатает JSON в консоль. Временная копия первой ступени создаётся из текущего `packages/solver/solve.ts`. При изменении точки вставки запуск прерывается.

**Каждый запуск независим.** Для продолжений и комбинаций используются копии сохранённых входов, включая результаты предыдущих этапов. Например, `04 combo` берёт архивные reverse, screen, extended и benders. Новые результаты из соседних папок автоматически не подхватываются. В рабочем каталоге могут находиться исходные JSON других этапов. Смотрите имя опыта в `command.json` и соответствующий файл. Для `04 extend` итог называется `extended.json`, для `04 focus` — `probe*.json`.

| Серия | Что можно повторить |
|---|---|
| [00](reports/perf-large-factories.html) | Аудит, фоновые измерения в [context](results/context/). |
| [01](reports/perf-experiments.html) | [42 измерения](results/01-performance/). Контроль stock, варианты cuts, greedy, minus, time, union и unioncuts. |
| [02](reports/perf-optimum.html) | [120 измерений](results/02-optimum/). Флаги решателя, ослабление модели, верхняя граница, повтор и seed. |
| [03](reports/perf-203.html) | [Измерения](results/03-lower-bounds/). Для поиска SCIP выбирайте better и 25 с. Исторические пределы времени для dg600, active203 и swap4 — 600, 180 и 360 с соответственно. |
| [04](reports/perf-202.html) | [Измерения](results/04-search-202/). Контроль baseline, обратный поиск reverse, exclude, screen, adaptive и extend, benders, combo. Дополнительно доступны near, polish, repeat, final, partial, swaps, audit и focus. |

Параметр `--case` для аудита, 01 и 02 выбирает заказ. По умолчанию all включает все рецепты, base использует настройки по умолчанию, control берётся из [тестового заказа](../../tests/largeOrderFixture.ts). Для 02 параметр `--kind solo` оставляет первую ступень, `--kind full` запускает варианты целиком.

`--seconds` — положительное целое, задаёт бюджет поиска. Подготовка, сериализация и проверка могут увеличить фактическое время. Для 01, аудита и full по умолчанию 25 с, для solo и 03 — 60 с. Число в имени опыта не задаёт лимит. Для основных опытов 04 по умолчанию 180 с. В screen время распределяется между 190 задачами, в focus между тремя, в adaptive и extend по весам исторических этапов. Локальные near, polish, repeat, final получают 90, 100, 100 и 60 с. Для проверок без поиска, partial и swaps лимит не применяется. Короткий бюджет может истечь до достижения нужной ступени. Успешный выход команды не гарантирует оптимальности. Читайте статус решателя.

## Как устроен архив

- [Скрипт запуска](scripts/run.py) и [эксперименты](experiments/) — рабочие версии. Прежняя директория `output` для запуска не нужна. Имена core3, model3 и round4 сохранены для сопоставления с журналами серий.
- [Матрица и неравенства](models/) · [доказательства](proofs/) · [сохранённые решения](solutions/) · [измерения](results/). В файлах verified лежат исходные потоки и метрики, в factory — импортируемые планы.
- [Архив исходных скриптов](results/context/original-scripts.zip) сохраняет 35 исторических файлов, включая генераторы отчётов. Внутренние пути относятся к прежнему окружению. Скрипту запуска архив не нужен.
- [Пять автономных отчётов](reports/) сохранены побайтово. Встроенные в них архивы, команды и пути соответствуют старым запускам. Для текущего стенда используйте команды выше.
- [Зависимости Python](requirements.txt) устанавливаются локально. Каталоги `.venv` и `.runs` исключены из Git. Результаты с ограничением времени зависят от загрузки процессора и версий решателей. Повторные запуски не перезаписывают историю.
