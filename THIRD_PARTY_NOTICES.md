# Происхождение данных и изображений

Начальные стабильные идентификаторы, исходный `data.json` и изображения взяты из
[KirkMcDonald/satisfactory-calculator](https://github.com/KirkMcDonald/satisfactory-calculator),
автор Kirk McDonald и участники проекта, commit
`c5664fc8fba4ff7dcb3f29f84f74278f497e9bb6`.
Лицензия upstream — Apache License 2.0; полный неизменённый текст находится в
`packages/game-data/source/LICENSE.upstream`. Исходный JSON сохранён как
`packages/game-data/source/upstream.json`. Код интерфейса и решателя upstream не заимствован.

`catalog.json` — изменённое производное: нормализованная структура, русская локализация,
обновлённые рецепты, мощность, правила утилизации, добыча и транспорт. Изменения
относительно upstream записаны в `packages/game-data/audit-report.json`.

Игровые названия, тексты, механические данные и изображения Satisfactory принадлежат
Coffee Stain Studios / соответствующим правообладателям. Лицензия кода upstream
не переносится автоматически на игровые изображения. Это неофициальный персональный
инструмент; он не связан с Coffee Stain Studios.

Снимки `menu-assets.json`, `research-assets.json` и `buildable-defaults.json`
получены из assets и RU/EN локализации установленной сборки 24656030 (CL 502094).
Это компактные производные игровых данных, а не заимствованный код интерфейса.
Для извлечения использован CUE4Parse 1.2.2.202609 (Apache-2.0); его DLL,
зависимости и полные игровые пакеты в проект не включаются. Источники и SHA-256
сохранены в самих снимках и `packages/game-data/source/provenance.json`.

Дампы `Docs-en-US.json.gz` и `Docs-ru.json.gz` — побайтовые gzip-копии файлов
CommunityResources из локально установленного Satisfactory, Steam build `24656030`.
Исходная кодировка UTF-16LE с BOM сохранена. Данные игры не объявляются Apache-2.0.
SHA256, дата и происхождение хранятся в `packages/game-data/source/provenance.json`.
169 иконок в `apps/web/public/icons/` (предметы, здания и добытчики) скопированы
без изменения из каталога `images/` репозитория
[KirkMcDonald/satisfactory-calculator](https://github.com/KirkMcDonald/satisfactory-calculator)
на commit `c5664fc8fba4ff7dcb3f29f84f74278f497e9bb6`; их оригинальные пути и Git blob SHA
записаны в `packages/game-data/source/icon-manifest.json`.

Дополнительная проверка мощности проведена по
[Converter](https://satisfactory.wiki.gg/wiki/Converter),
[Quantum Encoder](https://satisfactory.wiki.gg/wiki/Quantum_Encoder) и
[Particle Accelerator](https://satisfactory.wiki.gg/wiki/Particle_Accelerator)
из Official Satisfactory Wiki, 2026-09-06. Сохранены только механические факты
и ссылки в `packages/game-data/source/power-evidence.json`; тексты статей не копировались.

Количества узлов ресурсов и спутников скважин по чистоте взяты из страниц
[Resource node](https://satisfactory.wiki.gg/wiki/Resource_node) и
[Resource Well](https://satisfactory.wiki.gg/wiki/Resource_Well) Official
Satisfactory Wiki, прочитаны 2026-10-03. Сохранены только числовые факты и
ссылки в `packages/game-data/source/map-resources.json`; тексты не копировались.

## Решатель

Используется HiGHS через `highs-js` 1.15.2 (MIT),
[исходный проект](https://github.com/lovasoa/highs-js). Лицензия скопирована в
`packages/solver/LICENSE.highs-js`. `scripts/prepare-highs.mjs` генерирует изменённую
обёртку: чтение pretty-таблицы заменено чтением полного текстового решения, чтобы
не терять точность потоков. WASM-решатель не изменён. Сгенерированные файлы содержат
уведомление об изменении; они восстанавливаются при установке, сборке и тестировании.

## Раскладка схемы

Раскладка производственной схемы использует Eclipse Layout Kernel через
[elkjs](https://github.com/kieler/elkjs) 0.10.2 (EPL-2.0), автор Kiel University
и участники проекта. Текст лицензии:
[Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/). Библиотека
подключается как есть, без изменений.

## Шрифты интерфейса

Шрифты раздаются со своего сервера из пакетов Fontsource 5.3.0 и подключаются
как есть. Все три шрифта распространяются по лицензии
[SIL Open Font License 1.1](https://openfontlicense.org); её текст лежит
в файле `LICENSE` каждого пакета.

- [Golos Text](https://github.com/googlefonts/golos-text), пакет
  `@fontsource/golos-text`. Copyright 2019 The Golos Text Project Authors.
- [Fira Sans Condensed](https://github.com/mozilla/Fira), пакет
  `@fontsource/fira-sans-condensed`. Копирайт в файле лицензии пакета — Google Inc.
- [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), пакет
  `@fontsource/jetbrains-mono`. Copyright 2020 The JetBrains Mono Project Authors.
