# Сторонние компоненты и лицензии

## Roboto

- Файл: `src/assets/font-roboto.json`, `src/assets/font-data.js` (контуры глифов).
- Copyright 2011 Google Inc. All Rights Reserved.
- Лицензия: Apache License, Version 2.0.
- https://www.apache.org/licenses/LICENSE-2.0
- https://fonts.google.com/specimen/Roboto

Данные глифов используются для перевода текста в контуры внутри приложения; в поставку не входят файлы шрифтов как таковые.

## polygon-clipping

- Автор: Mike Bostock / contributors.
- Версия: 0.15.7.
- Лицензия: MIT.
- https://github.com/mfogel/polygon-clipping

Используется для объединения, вычитания и пересечения контуров.

## clipper-lib

- Автор: Angus Johnson.
- Версия: 6.4.2.
- Лицензия: Boost Software License 1.0.
- http://www.angusj.com/delphi/clipper.php
- https://github.com/junmer/clipper-lib

Используется для наружных/внутренних контуров (ClipperOffset). Копия лицензии: `src/vendor/clipper-LICENSE.txt`.

## PDF.js

- Автор: Mozilla и contributors.
- Версия: 4.10.38.
- Лицензия: Apache License 2.0.
- https://mozilla.github.io/pdf.js/

Используется для импорта PDF/AI как растровых страниц. В сборку входит браузерная сборка `pdf.mjs` и worker.

## Electron

- Лицензия: MIT.
- https://www.electronjs.org/
- В portable-сборку входят бинарные файлы Electron и Chromium; их лицензии находятся рядом с приложением (`LICENSE.electron.txt`, `LICENSES.chromium.html`).

## Инструменты сборки

- esbuild — MIT, https://esbuild.github.io/
- electron-builder — MIT, https://www.electron.build/
- playwright-core — Apache-2.0, используется только для тестов и скриншотов.
- Pillow — HPND, используется только для генерации иконки и тестового изображения.

## Шрифты тестового изображения

Тестовый `tests/sample.png` создан программно; системный шрифт Arial используется только во время генерации тестовой картинки и не входит в приложение.
