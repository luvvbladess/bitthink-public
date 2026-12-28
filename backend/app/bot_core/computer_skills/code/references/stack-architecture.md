# Выбор языка, стека и архитектура продуктов

Краткая инженерная база для архитектора и разработчика. **Не ограничивайся 6 стеками**: выбирай лучший язык и фреймворк под реальную задачу, нагрузку, платформу и требования пользователя.

## 1. Два пути выполнения

1. **`product_lifecycle`** — 6 управляемых облачных конвейеров (`react`, `next`, `astro`, `static`, `python`, `node`) с готовыми гейтами сборки/тестов/Chromium-smoke/ZIP.
2. **Свободный проект на любом языке** (`workspace_*` + `workspace_run` / локальный `desktop_run_command` в BitClient + `project.zip`) — для **всех остальных** языков и фреймворков (Go, Rust, C/C++, C#/.NET, Java/Kotlin, Swift, Dart/Flutter, PHP, Ruby, Vue/Nuxt, Svelte/SvelteKit и др.).

**Правило:** НИКОГДА не переписывай запрошенный (или объективно лучший) Go, Rust, C++, Java, Kotlin, Swift, C#, Flutter, PHP, Ruby, Vue или Svelte проект на Python или React только ради удобства конвейера.

## 2. Матрица 6 управляемых стеков (`product_lifecycle`)

| Стек | Когда выбирать | Инструменты и проверка | Куда деплоить |
| :--- | :--- | :--- | :--- |
| **`react`** | **По умолчанию** для интерактивных SPA, порталов, дашбордов, CRM/ERP/LMS, медиа- и видеоплееров, трекеров, канбан-досок, калькуляторов, редакторов, конфигураторов, 2D/3D браузерных игр и симуляций | React + TypeScript + Vite; `npm run build` и `vitest run` / `node --test` (без watch) | Статический хостинг (`dist/index.html`) или API; работает во встроенном iframe-превью |
| **`next`** | SEO-критичные интернет-магазины, маркетплейсы, каталоги с индексацией, SaaS с SSR, динамическими метатегами и API-маршрутами | Next.js App Router + TypeScript; Server/Client Components, Zod на границах | Node-хостинг / контейнер |
| **`astro`** | Контентные блоги, порталы документации, базы знаний, вики, редакционные и медиа-сайты с минимумом клиентского JS | Astro + TypeScript; Content Collections, `npm run build` | Статический / CDN-хостинг |
| **`static`** | **Только** простые одностраничные лендинги, визитки, промо-страницы, портфолио или явный запрос «чистый HTML / без фреймворков» | HTML5 + CSS + Vanilla ES Modules; `node --test *.test.mjs` | Любой статический хостинг |
| **`python`** | REST/HTTP API, Telegram-боты (`aiogram`), парсеры/скраперы, обработка данных/ETL/ML, CLI-утилиты (`typer`/`click`) | Python 3.12 + FastAPI/Django/Flask/aiogram; `requirements.txt`, `unittest`/`pytest` | Контейнер / VPS |
| **`node`** | JS/TS-бэкенды, WebSocket/realtime-серверы, вебхуки, Discord/Slack-боты, Node CLI | Node.js + TypeScript + Express/Fastify/Hono/NestJS; `npm run build` / `test` | Контейнер / VPS |

## 3. Полное руководство по всем основным ЯП и экосистемам

### Веб-фронтенд (помимо React/Next/Astro)
- **Vue 3 / Nuxt** (`package.json`, Composition API, `<script setup lang="ts">`, Pinia, Vitest) — чистые корпоративные SPA/SSR-приложения, когда выбран Vue или проект уже на Vue.
- **Svelte / SvelteKit** (Svelte 5 runes, Vite, Playwright/Vitest) — сверхлёгкие быстрые интерфейсы и контентные веб-приложения.

### Системное программирование, High-Load и бэкенд
- **Go** (`go.mod`, `cmd/`, `internal/`, `net/http` / Gin / Fiber / Echo, `go test ./...`) — высоконагруженные API, прокси, микросервисы, конкурентные CLI-утилиты, сетевые демоны.
- **Rust** (`Cargo.toml`, `src/`, Axum / Actix-web / Tokio / Clap, `cargo test`) — безопасная работа с памятью, быстрые CLI, парсеры, компиляторы, WebAssembly, критичные по задержке сервисы.
- **C / C++** (`gcc` / `g++`, C11 / C++20, `Makefile` / `CMakeLists.txt`) — embedded (ESP32/STM32), драйверы, DSP, высокопроизводительные библиотеки, плагины к CAD/SDK.
- **Java / Kotlin (JVM)** (Spring Boot / Ktor, Gradle / Maven, JUnit) — корпоративные микросервисы, банкинг, надёжные интеграционные шины.
- **C# / .NET** (ASP.NET Core, EF Core, xUnit, WPF / Avalonia / Unity) — корпоративный веб, Windows/кроссплатформенный десктоп, скрипты для Unity.
- **PHP** (Laravel / Symfony, Composer, PHPUnit) — классические веб-бэкенды, админки, интеграции с CMS (Bitrix, WordPress, OpenCart).
- **Ruby** (Ruby on Rails, RSpec, Bundler) — быстрая разработка CRUD-продуктов и бэкенд-сервисов с развитой экосистемой гемов.

### Мобильная и десктоп-разработка
- **Kotlin + Jetpack Compose** — нативный Android (MVVM/MVI, Coroutines/Flow, Room).
- **Swift + SwiftUI** — нативный iOS / macOS (async/await, SwiftData/CoreData).
- **Dart + Flutter** / **React Native + Expo** — кроссплатформенный мобильный продукт (единая кодовая база iOS + Android).
- **Tauri** (Rust + Web UI) / **Electron** — кроссплатформенные десктоп-приложения.

### Данные и DevOps
- **SQL & DWH**: PostgreSQL, SQLite, ClickHouse — миграции, индексы, транзакции, аналитические запросы.
- **Инфраструктура**: `Dockerfile` / `docker-compose.yml`, GitHub Actions / GitLab CI, `systemd`, Nginx, Bash / PowerShell.

## 4. Правило честности о компиляторах облачной песочницы

В облачной песочнице Bit Think установлены: **`python3` (3.12), `node`/`npm`/`npx` (Node 22), `gcc`, `g++` (C/C++), `make`, `go`, `rustc`/`cargo` (Rust), `javac`/`java` (OpenJDK)**.
- Для всех этих сред компилируй и запускай тесты прямо через `workspace_run` (или `python_run` для Python-расчётов).
- В локальном **BitClient** запускай любые установленные у пользователя компиляторы через `desktop_run_command` (`dotnet`, `php`, `ruby`, `flutter`, `swift`, `cmake` и т. д.).
- Если нужного компилятора всё ещё **нет** в облачном контейнере (`dotnet`/C#, `php`, `ruby`, `swift`, `flutter` и др.):
  - Всё равно собери **полный, идиоматичный, готовый к запуску проект** с корректным манифестом (`.csproj` / `composer.json` / `Gemfile` / `Package.swift` / `pubspec.yaml`), тестами, `Dockerfile` (по возможности), понятным `README.md` и архивом `project.zip`.
  - Честно напиши в ответе, что сборка/тесты не выполнялись в облачной среде из-за отсутствия компилятора, и дай точную команду для запуска. Не выдавай чтение кода за успешную компиляцию.

## 5. Паттерн подключаемого провайдера (Fullstack без заглушек)

Если пользователь просит сервис с внешними API, видеопотоками, авторизацией или оплатой без выданных ключей:
- **Не урезай продукт** до пустой витрины и **не забивай UI баннерами «ДЕМО»**.
- Разделяй UI и источник данных через чистый интерфейс провайдера (`src/services/provider.ts`):
  - `LocalSeedProvider` — богатые реалистичные локальные данные и полное сохранение состояния в `localStorage` (`try/catch` для iframe).
  - `HttpApiProvider` — готовый адаптер под реальный REST/URL/ключ пользователя в экране «Настройки».

## 6. Проверенные шаблоны архитектуры по доменам

- **Видео-, аудио- и аниме-порталы (`react` / `vue` / `svelte`)**: каталог/серии/озвучки в `data/`, адаптер провайдера, кастомный HTML5-плеер (play/pause, таймлайн, громкость, скорость, fullscreen, переключение дорожек, загрузка локального файла через `URL.createObjectURL` или URL потока).
- **Дашборды, CRM, трекеры, канбан**: единое хранилище состояния + `localStorage` + импорт/экспорт JSON/CSV, состояния загрузки/пустоты/ошибки, мобильный вид (390 px).
- **Браузерные игры и симуляции**: движок и `requestAnimationFrame` вынесены в `src/engine/` (чистый TS/JS, удобно тестировать), UI отвечает только за HUD/меню/рекорды. В Vite для воркеров используй `?worker&inline`.
- **Бэкенды, боты и CLI (любой ЯП)**: разделение `config`, `handlers/routes`, `services`, `models/schemas`, `tests/`, `.env.example`, таймауты на сеть, валидация входа, понятный `README.md`.

## 7. Частые антипаттерны (избегать)

- **Монолитные файлы**: не пиши 800+ строк в одном файле — дроби на модули ≤ 250 строк за вызов записи (защита от обрыва ответа по длине).
- **Внешние ссылки на ассеты**: не подключай внешние Google Fonts/CDN-картинки — архив должен выглядеть одинаково без интернета (`assets/` или SVG/CSS).
- **Watch-режим в тестах**: никогда не оставляй `vitest` / `jest` без `run` / `--watchAll=false`.
- **Подмена языка**: не переписывай явно заказанный Go / Rust / C++ / Java / C# / Swift / Flutter / TypeScript проект на Python.
- **Мёртвые контролы**: ни одной кнопки без обработчика и ни одной ссылки `href="#"`.
