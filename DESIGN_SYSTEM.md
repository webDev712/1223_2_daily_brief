# Daily Brief — Design System & UI Implementation Guide

> Документ составлен на основе комплексного аудита 7 дизайн-макетов из Figma:
> - `Main Dashboard.pdf` (Director / Main Dashboard — Desktop `1440px` & Mobile `375px`)
> - `Director Dashboard — Widget States.jpg` (состояния виджетов, сайдбара, ховеры, все типы алертов)
> - `Deparment Lead Board.pdf` (Daily Brief — экран Lead, календарь, правая панель, футер отправки)
> - `Department Manager Board.pdf` (Daily Brief — экран Manager, алерты отделов, таблица работ, поповеры, мобильные экраны Lead & Manager)
> - `Brief History.pdf` (Brief History — Desktop `1440px`, Mobile `375px` + Read-only просмотр прошлого брифа)
> - `Modals_Handoff,_Cover_on_someone,_Shift_ended,_Adding_Tasks_&_Rountines.pdf` (Desktop-модалки и inline-формы)
> - `Modals Mobile.pdf` (Mobile bottom-sheet модалки)

Цель этого документа — дать разработчику и UI-агенту исчерпывающую спецификацию (токены, сетки, типографику, компоненты, состояния, адаптивность и UX-паттерны), чтобы любую **новую страницу**, которой ещё нет в макетах, можно было спроектировать и сверстать в едином стиле новой дизайн-системы.

---

## 1. Философия и визуальный язык

Новый дизайн развивает существующую палитру проекта (`#F7F8FC`, `#0A0C12`, `#4361EE`) в сторону **высокоплотного операционного B2B SaaS-интерфейса (Operational Bento UI)**:

1. **Спокойная поверхность, яркие сигналы:** ~85% интерфейса — нейтральные светлые поверхности (`#F7F8FC` холст + `#FFFFFF` карточки с `1px solid #EAECF0` границей). Цвет появляется **только** для навигационного фокуса (`#4361EE`), статусов и проблем, требующих внимания (`#12B76A`, `#F79009`, `#F04438`, `#7C5CBF`).
2. **Минимум тяжёлых теней:** Карточки опираются на тонкую границу `1px solid #EAECF0` и чёткий контраст фона `#FFFFFF` на `#F7F8FC`. Тени применяются только при `hover` и во всплывающих элементах (поповеры, тултипы, модальные окна).
3. **Самодокументируемая плотность:** Каждая секция и строка несут 2–3 уровня информации без лишнего хрома — заголовок, метаданные через разделитель интерпункт `·`, статус и конкретное действие (CTA).
4. **Единая логика состояний:** Отсутствие данных (`No data`), задержка синхронизации (`Sync delayed`), нерабочий день (`OFF` / `Non-working day`), режим только чтения (`read-only`) и загрузка (`Skeleton`) проектируются как полноценные штатные состояния.

---

## 2. Цветовые токены (Color Tokens)

Все цвета ниже верифицированы напрямую по рендерам макетов и могут быть подключены как CSS Custom Properties в корневом стиле.

### 2.1. Поверхности и границы (Surfaces & Borders)

| Токен | HEX | Использование |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F7F8FC` | Основной фон рабочей области страницы (справа от Sidebar) |
| `--bg-surface` | `#FFFFFF` | Фон карточек, модалок, таблиц, выпадающих меню, инпутов |
| `--bg-subtle` | `#F6F7FB` | Второстепенные вложенные блоки, подложки метрик, карточки в правом рельсе |
| `--bg-muted` | `#F2F4F7` | Треки прогресс-баров, фон segmented-control, заголовки групп таблиц, нерабочие дни (`OFF`) |
| `--bg-sidebar` | `#0A0C12` | Фон левой навигационной панели (Desktop) и верхней шапки (Mobile) |
| `--bg-tooltip` | `#0A0C12` | Фон всплывающих подсказок (tooltips для Sidebar, Heatmap, Info) |
| `--border-default` | `#EAECF0` | Базовая обводка всех карточек, разделители строк таблиц и секций |
| `--border-strong` | `#D0D5DD` | Обводка инпутов, селектов и вторичных outline-кнопок |
| `--backdrop-modal` | `rgba(10, 12, 18, 0.45)` | Затемнение экрана под модалками и bottom-sheets |

### 2.2. Типографика (Text Colors)

| Токен | HEX | Использование |
| :--- | :--- | :--- |
| `--text-primary` | `#101828` | Заголовки страниц и карточек, основные значения KPI, названия задач/отчётов |
| `--text-secondary` | `#667085` | Подзаголовки, метаданные (`Morning · 6:00 AM`), пояснения, вторичные метки |
| `--text-muted` | `#98A2B3` | Заголовки колонок таблиц (`REPORT`, `WHEN`), плейсхолдеры инпутов, сноски (`footnotes`), неактивные иконки в сайдбаре |
| `--text-inverse` | `#FFFFFF` | Текст на `#4361EE` кнопках, активных пунктах меню, тёмных тултипах, сплошных бейджах |

### 2.3. Бренд и интерактивные акценты (Brand & Interactive)

| Токен | HEX | Использование |
| :--- | :--- | :--- |
| `--brand-500` | `#4361EE` | Primary CTA кнопки, активный пункт Sidebar, выбранная вкладка/день календаря, фокус-кольцо, цвет прогресса `In progress` |
| `--brand-600` | `#3651D4` | Hover-состояние Primary-кнопок |
| `--brand-50` | `#EEF1FD` | Мягкий фон у активных чипов, инфо-баннеров (`read-only`), soft-кнопок (`View all`, `Review`, `Video guide`) |
| `--brand-25` | `#F0F4FF` | Лёгкая подсветка `hover` на алертах и строках календаря / выбранных днях |
| `--brand-border` | `#C7D0FA` | Граница у soft-кнопок, active-чипов, рамка сегодняшнего дня (`Today`) в календаре и hover-карточек |

### 2.4. Семантические статусы (Semantic Colors)

| Статус | Основной (иконка/бар/точка) | Текст (высокий контраст) | Фон (баннер/бейдж/ячейка) | Обводка | Применение |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Success / Done** | `#12B76A` | `#027A48` | `#ECFDF3` / `#D1FADF` | `#A6F4C5` | `Submitted`, `Completed`, `All clear`, `>= 90%`, `Accepted` |
| **Warning / Attention** | `#F79009` | `#B45309` | `#FFFAEB` / `#FEF0C7` | `#FDE68A` | `Unassigned`, `Warning`, `Pending confirmation`, `70–89%`, `Handoff banner`, `SMRT sync delayed` |
| **Danger / Critical** | `#F04438` | `#B42318` | `#FEF3F2` / `#FEE4E2` | `#FECACA` | `Critical`, `Past deadline`, `Uncovered`, `Incomplete`, `High finding`, `< 70%`, `Called out` |
| **Purple / Awaiting** | `#7C5CBF` | `#5B3E96` | `#F3EFFA` / `#F2F0FB` | `#DDD6FE` | `Waiting to accept`, `Manager covered`, статусы ролей/передач |
| **Neutral / Pending** | `#98A2B3` | `#667085` | `#F2F4F7` | `#EAECF0` | `Pending`, `Not started`, `No data`, `Day off` |

### 2.5. Палитра аватаров сотрудников

Аватары строятся как круги с двумя заглавными инициалами (`11px–12px`, `font-weight: 600`, белый текст `#FFFFFF`):
- `#4361EE` (синий) — Ariel N., менеджерские/lead акценты
- `#7C5CBF` (фиолетовый) — Serafin R., Luis G.
- `#0EA5A0` (бирюзовый / teal) — Staffer T., Helen D., Diego M.
- `#12B76A` (зелёный) — Kim P., Jordan Lee
- `#2E90FA` (голубой) — Amanda L.
- **Приглушённый / Not started:** фон `#E4E7EC` или `#F2F4F7`, текст `#667085` (сменщики, не начавшие смену).
- **Called out / Unavailable:** фон `#D0D5DD` с приглушённым текстом на красной подложке строки `#FEF3F2`.

---

## 3. Типографика (Typography)

В проекте используется **`Geist`** (`--font-geist-sans`) и **`Geist Mono`** (`--font-geist-mono`) из `app/layout.tsx`.
Для **всех** чисел, счётчиков, процентов, времени и дат обязательно применять `font-variant-numeric: tabular-nums;`, чтобы таблицы, KPI и прогресс-строки не «прыгали» и ровно выравнивались по вертикали.

| Стиль | Размер / Line-height | Вес | Цвет | Пример использования |
| :--- | :--- | :--- | :--- | :--- |
| **KPI Hero Number** | `26px–28px / 1.15` | `700` | `#101828` | `5`, `13`, `112`, `18,420`, `92%` (доп. часть `/ 14 opened` — `14px`, `500`, `#667085`) |
| **Page Title (H1)** | `22px–24px / 1.25` | `700` | `#101828` | `Director Dashboard`, `Brief History`, `Production — Daily Brief` (слово `— Daily Brief` допускает более мягкий контраст или тот же цвет `#667085` / `#101828`) |
| **Section / Card H2** | `16px–18px / 1.3` | `600–700` | `#101828` | `Activity Calendar`, `Requires Attention`, `Department Performance`, заголовок модалки |
| **Sub-card Title (H3)** | `14px–15px / 1.35` | `600` | `#101828` | `My shift`, `On shift today`, `Open findings`, названия задач и отчётов |
| **Body / Default** | `13px–14px / 1.45` | `400–500` | `#101828` / `#667085` | Описания, подзаголовки карточек, содержимое таблиц и форм |
| **Caption / Meta** | `12px / 1.4` | `400–500` | `#667085` | `Morning · 6:00 AM – 2:00 PM`, `Closing · due 1:30 PM`, подписи под KPI |
| **Eyebrow / Table Header** | `11px / 1.3` | `600` | `#98A2B3` | `DEPARTMENT`, `SHIFT`, `REPORT`, `WHEN`, `SOURCE`, `ASSIGNEE`, `LAST 7 DAYS` (`text-transform: uppercase; letter-spacing: 0.04em;`) |
| **Micro Badge** | `11px–12px / 1.2` | `600` | (семантический) | `Critical`, `Warning`, `High`, `Submitted`, `In progress`, `UNCOVERED` |

**Правило разделителей текста:** В мета-строках вместо множества отдельных тегов и рамок используется текстовое разделение через интерпункт с пробелами: `Morning · 6:00 AM – 2:00 PM · Open`, `Routes · driver called out · 12 items have no holder`.

---

## 4. Сетка, размеры, скругления и тени

### 4.1. Геометрия оболочки (App Shell Dimensions)

- **Базовый Desktop артборд:** `1440px`
  - Левый `Sidebar`: `72px` (свёрнутый rail по умолчанию) или `240px` (раскрытая панель).
  - Основной контейнер контента: `flex: 1; background: #F7F8FC; padding: 24px 32px 48px;` (контентная ширина внутри `1440px` при `72px` сайдбаре — `~1304px`).
- **Базовый Mobile артборд:** `375px` (breakpoint `<= 768px`)
  - Верхняя шапка `#0A0C12`: высота `56px`, горизонтальный padding `16px`.
  - Контент страницы: `padding: 16px 20px 88px` (отступ снизу с запасом под sticky bottom bar, если он есть).

### 4.2. Три канонических шаблона страниц (Page Templates)

При создании новой страницы выберите один из 3 базовых шаблонов:

1. **Template A — Overview / Analytics Bento (`Director Dashboard`):**
   - `Page Header` (заголовок, фильтры, статус `TODAY · LIVE`).
   - Ряд KPI-карточек: `grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px;` (на мобилке `repeat(2, 1fr)` и `gap: 10px`).
   - Средние секции (Bento-карточки во всю ширину с 2 внутренними колонками, например: календарь `~42%` + детальная сводка дня `~58%`).
   - Карточка с 3-колоночной сеткой мини-карточек (`Requires Attention`: `grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;`).
   - Аналитический блок (график слева `~38%` + таблица/список справа `~62%`) и полная таблица/матрица снизу.
   - Вертикальный шаг между крупными секциями: `20px–24px`.

2. **Template B — Operational Workspace / Master-Detail (`Daily Brief`):**
   - `Page Header` + горизонтальная лента фильтров/отделов + строка состояния смен.
   - Уведомления/алерты полной ширины под строкой смен (до 2 баннеров: входящие запросы / uncovered alerts).
   - Основная 2-колоночная сетка: `grid-template-columns: minmax(0, 1fr) 360px; gap: 24px; align-items: start;` (на планшетах `< 1100px` — `1fr 320px`, на мобилке `< 900px` — 1 колонка).
   - Левая (основная) колонка: прогресс/сводка -> карточка фильтров + сгруппированная таблица/список.
   - Правый рельс (`Right Rail`): вертикальный стек независимых карточек (`gap: 16px`): метаданные контекста, алерты/findings, команда/участники, рутины, личные задачи, финальный блок действия/подтверждения.

3. **Template C — Directory / History & Accordion (`Brief History`):**
   - `Page Header` + `Toolbar` (слева 2–3 выпадающих фильтра, справа `Search` input `width: 280px–320px`).
   - Интерактивная 4-колоночная полоса KPI-фильтров (`click` по карточке фильтрует таблицу; активная карточка имеет обводку `2px solid #4361EE` и лёгкую тень).
   - Единая большая карточка-таблица (`background: #FFFFFF; border: 1px solid #EAECF0; border-radius: 16px;`) с разделителями по дням/группам (`background: #F7F8FC` или `#F6F7FB`), свёрнутыми строками исключений (`Not opened: ... Show`) и inline-аккордеоном `Details > / Hide ^`, раскрывающим вложенный блок на фоне `#F5F7FE` / `#EEF1FD`.

### 4.3. Скругления (Border Radius) и тени (Elevation)

| Элемент | Border Radius | Тень / Граница |
| :--- | :--- | :--- |
| Главные секции, таблицы, модалки | `16px` | `border: 1px solid #EAECF0;` (без тени по умолчанию) |
| Вложенные карточки, алерт-блоки, баннеры | `12px` | `border: 1px solid #EAECF0;` (или без границы на фоне `#F6F7FB`) |
| Инпуты, селекты, кнопки, ячейки календаря | `8px–10px` | `border: 1px solid #D0D5DD;` (для инпутов и secondary-кнопок) |
| Иконки Sidebar, логотип `H` | `10px–12px` | `40×40px` или `44×44px` |
| Статус-пилюли, фильтры, теги, аватары | `9999px` (pill) или `6px` (квадратные бейджи групп/приоритетов) | Зависит от типа (см. 6.5) |
| Тепловая ячейка Heatmap | `6px` | `48×32px` |
| **Hover карточек / интерактивных блоков** | — | `box-shadow: 0 4px 12px rgba(16, 24, 40, 0.06); border-color: #C7D0FA;` |
| **Поповеры / выпадающие календари** | `16px` | `border: 1px solid #EAECF0; box-shadow: 0 12px 32px -4px rgba(16, 24, 40, 0.12);` |
| **Модальные окна** | `16px` (Desktop) / `20px 20px 0 0` (Mobile sheet) | `box-shadow: 0 20px 24px -4px rgba(16, 24, 40, 0.12);` |

---

## 5. Оболочка приложения: Sidebar & Header

### 5.1. Sidebar (Desktop — из `Director Dashboard — Widget States.jpg`)

Поддерживает два состояния:
1. **Collapsed Rail (`72px`):**
   - Фон `#0A0C12`, вертикальный flex, `padding: 16px 12px`, `gap: 6px`.
   - Сверху: лого-кнопка компании `40×40px`, фон `#4361EE`, `border-radius: 10px`, белая буква/лого (`H`).
   - Иконки разделов: `44×44px` (`border-radius: 10px`), центрированные SVG-иконки `20×20px`.
     - Активный пункт: фон `#4361EE`, иконка `#FFFFFF`.
     - Неактивный: прозрачный фон, иконка `#98A2B3`; hover: `rgba(255, 255, 255, 0.08)`, иконка `#FFFFFF`.
     - При hover появляется тёмный tooltip справа (`background: #0A0C12` или `#101828`, `border-radius: 8px`, текст `12px 500 #FFFFFF`, padding `6px 10px`, стрелка/отступ `10px`).
   - Внизу (`margin-top: auto`): кнопка разворота `>`, иконка `Settings`, круглый аватар пользователя `36×36px`.
2. **Expanded Sidebar (`240px`):**
   - Логотип `H` слева + название компании (`Helen's Cleaners`, `14px`, `600`, `#FFFFFF`) справа от него.
   - Пункты меню: full-width строка `padding: 10px 12px; border-radius: 10px; gap: 12px;` — иконка `18×18px` + текстовая метка (`13px–14px`, `500`).
   - Активный пункт залит `#4361EE` на всю ширину с белым текстом.

### 5.2. Mobile Topbar (`<= 768px`)

- Высота `56px`, фон `#0A0C12`, `padding: 0 16px`, `display: flex; align-items: center; justify-content: space-between;`.
- Слева: лого-квадрат `H` (`32×32px`, `border-radius: 8px`, `#4361EE`) + название компании (`14px`, `600`, `#FFFFFF`).
- Справа (`gap: 12px`): кнопка уведомлений (колокольчик с красной точкой `#F04438` при наличии непрочитанных), круглый аватар пользователя `30×30px` (`MK` / `W`), иконка гамбургер-меню (`#FFFFFF`).

### 5.3. Page Header (Внутри рабочей области)

Состоит из двух зон (`display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;`):
- **Левая зона:**
  - `H1`: Название страницы (`Director Dashboard`, `Brief History`) или составной заголовок (`Production — Daily Brief` + серый pill-бейдж роли `Department Lead` / `Manager` на фоне `#F2F4F7`).
  - Подзаголовок (`13px`, `#667085`): контекст через `·` (`Helen's Cleaners · Thursday, November 19, 2026 · Pacific Time (PT)` или `Thursday, November 19, 2026 · Good morning, Ariel`).
  - Опциональная строка статуса под шапкой (для live-страниц): зелёная точка `6px` `#12B76A` + `TODAY · LIVE` (верхний регистр, `11px`, `700`, `#027A48`) + `Updated 9:42 AM PT · refreshes every 5 min` (`12px`, `#667085`).
- **Правая зона (Action Cluster, `gap: 8px`):**
  - Селекты/кнопки выбора (`All departments ⌄`, `Today · Thu, Nov 19 ⌄`) — высота `36px`, белый фон, `1px solid #D0D5DD`, `border-radius: 8px`.
  - Вторичные action-кнопки с иконкой (`Video guide` — soft blue `#EEF1FD`/`#4361EE`; `Copy for email`, `Save as PDF`, `Export CSV` — белые outline `#D0D5DD`).
  - Квадратные `36×36px` icon buttons (Refresh, Bell с красной точкой).
  - Профиль-блок: выровненные вправо имя (`Will`, `13px`, `600`) и роль (`Owner`, `11px`, `#667085`) + круглый аватар `36×36px`.

---

## 6. Полный каталог компонентов

### 6.1. KPI Metric Cards

Используются в верхних рядах аналитических страниц и как переключаемые фильтры в `Brief History`.

- **Размеры и отступы:** `background: #FFFFFF; border: 1px solid #EAECF0; border-radius: 14px–16px; padding: 16px 20px;`.
- **Структура сверху вниз:**
  1. **Шапка (`display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;`):**
     - Слева: квадратная иконка в мягком контейнере `28×28px` (`border-radius: 8px`, фон под семантику: `#FEF3F2`/`#F04438`, `#ECFDF3`/`#12B76A`, `#FFFAEB`/`#F79009`, `#F3EFFA`/`#7C5CBF`, `#EEF1FD`/`#4361EE`) + название метрики (`13px`, `500`, `#667085`).
     - Справа: шеврон `>` (`14px`, `#98A2B3`) для кликабельных карточек.
  2. **Главное значение:** `26px–28px`, `700`, `#101828`, рядом вторичный контекст (`open`, `/ 14 opened`, `/ 186 items`, `/ 9 on track`) в `14px`, `500`, `#667085`.
  3. **Прогресс-бар (если применимо):** высота `4px–5px`, `border-radius: 9999px`, фон-трек `#F2F4F7`, заполнение может быть одноцветным (`#12B76A`, `#F79009`, `#F04438`, `#4361EE`) или **сегментированным** (напр. `6/9 on track`: зелёный + жёлтый + красный отрезки в одной полосе).
  4. **Нижняя строка (Sub-badges / metadata):** один мини-бейдж слева (напр. `2 high priority` в `#FEF3F2`/`#B42318`, `All clear` в `#ECFDF3`/`#027A48`, `No data` в `#F2F4F7`/`#667085`, `Sync delayed` в `#FFFAEB`/`#B45309`) + нейтральный текст рядом (`1 cross-dept`, `Nothing unresolved`, `0 closed yet`).
- **Состояния (из `Widget States.jpg`):**
  - **Hover:** `border-color: #4361EE;` (или `#C7D0FA`) + `box-shadow: 0 4px 12px rgba(16, 24, 40, 0.06);` + шеврон темнеет.
  - **Active Filter (как в `Brief History`):** `border: 2px solid #4361EE;` + лёгкая внешняя подсветка, синее подчёркивание или текст ссылки (`All briefs`).
  - **Loading (Skeleton):** вместо текста 4 скруглённых серых блока `#F2F4F7` / `#EAECF0` (`border-radius: 6px`), повторяющих высоту иконки, заголовка, цифры и полосы.
  - **Empty / No data:** крупное тире `—` (`26px`, `#101828`), серая полоса, пилюля `No data` (`#F2F4F7`) + пояснение `No SMRT data for...`.

### 6.2. Баннеры и строковые уведомления (Banners)

Горизонтальные плашки полной ширины (`border-radius: 12px; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; gap: 16px;`):
- **Warning / Sync Delayed Banner:** фон `#FFFAEB`, граница `1px solid #FDE68A`. Слева иконка треугольник `#F79009`, жирный заголовок `13px 600 #101828`, подзаголовок `12px #667085`. Справа белая outline-кнопка `Retry sync`.
- **Incoming Action Banner (напр. Handoff):** фон `#FFFAEB`, граница `1px solid #FDE68A`. Иконка стрелок обмена `#F79009`, текст запроса + причина в кавычках и таймстемп. Справа пара кнопок: `Decline` (белая outline) и `Accept` (primary `#4361EE`).
- **Critical Alert Banner (напр. Uncovered station):** фон `#FEF3F2`, граница `1px solid #FECACA`. Иконка `!` в круге `#F04438`, заголовок + описание. Справа кнопки: вторичная (`Take some...` / `I'll take it`) + primary (`Take it` / `Give to someone...`).
- **Info / Read-only Banner:** фон `#EEF1FD`, граница `1px solid #C7D0FA`. Синяя иконка часов/инфо `#4361EE`, пояснение `You're viewing a past brief — Wednesday, Nov 18`, справа белая кнопка `Back to today`.
- **Non-working Day Banner:** белый фон `#FFFFFF`, граница `1px solid #EAECF0`, слева круг `40×40px` `#F2F4F7` с иконкой луны `#667085`, текст + кнопка `Show last working day`.

### 6.3. Фильтры, переключатели и чипсы (Filters, Segmented Controls & Tabs)

- **Segmented Control (напр. `All work · 26` | `My brief · 2`, или `All · 42` | `Below · 9` | `No data · 5`):**
  - Контейнер: `background: #F2F4F7; padding: 3px; border-radius: 10px; display: inline-flex; gap: 2px;`.
  - Неактивная кнопка: прозрачный фон, текст `#667085`, `12px–13px`, `500`, `padding: 6px 12px`.
  - Активная кнопка: `background: #FFFFFF; color: #101828; font-weight: 600; border-radius: 8px; box-shadow: 0 1px 2px rgba(16, 24, 40, 0.06);`.
- **Filter Pill Bar (напр. `DAY TIME`: `Any time 26`, `Opening 6`, `Midday 7`):**
  - Pill `border-radius: 9999px; height: 32px; padding: 0 12px; font-size: 13px;`.
  - Default: `background: #FFFFFF; border: 1px solid #EAECF0; color: #101828;`. Счётчик внутри: `color: #98A2B3; margin-left: 4px;`.
  - Active/Selected: `background: #EEF1FD; border: 1px solid #4361EE; color: #4361EE; font-weight: 600;`.
- **Entity / Department Chip Strip (`CHOOSE DEPARTMENT`):**
  - Горизонтальный ряд чипов (`gap: 8px`, на мобилке горизонтальный `overflow-x: auto` без переноса).
  - Может содержать цветную точку-индикатор `6px` справа от названия (`#F04438` = Needs attention, `#98A2B3` = Shift not opened).
- **Shift / Status Tabs Row:**
  - Активная вкладка смены: `background: #FFFFFF; border: 1px solid #EAECF0; box-shadow: 0 1px 2px rgba(16,24,40,0.05); font-weight: 600; border-radius: 8px; padding: 6px 12px;`.
  - Неактивная/неначатая: `background: #F2F4F7; color: #667085; border-radius: 8px;`.

### 6.4. Таблицы и сгруппированные операционные списки

В новом дизайне таблицы в основном живут **внутри единой белой карточки** (`border: 1px solid #EAECF0; border-radius: 16px; overflow: hidden;`):

- **Шапка таблицы:** `11px`, `600`, `uppercase`, `#98A2B3`, `padding: 12px 20px`, `border-bottom: 1px solid #EAECF0;`.
- **Строки таблицы:** `padding: 14px 20px; border-bottom: 1px solid #EAECF0; align-items: center;`.
  - Минимальная высота строки: `56px–68px` (многострочная ячейка с названием + серым подзаголовком).
  - Особое состояние строки (напр. `UNCOVERED`): вся строка получает лёгкий красный фон `#FEF3F2` (или `#FFF8F8`).
- **Сворачиваемые группы внутри таблицы (Collapsible Status Groups):**
  - Строка-заголовок группы: `background: #F7F8FC` (или `#FFFFFF` с верхним разделителем), иконка шеврона `v`/`>` + **сплошной (solid) цветной бейдж группы** (`border-radius: 6px`, `padding: 3px 8px`, `11px 700 uppercase`) + число элементов рядом + поясняющий текст (`1 Until accepted it stays on your list`).
  - В свёрнутом состоянии (как `DONE`) в одну строку выводится `> [DONE] 11  Last: SMRT Dashboard review · 8:05 AM`.
- **Интерактивный кружок статуса (слева в строке):**
  - `18px–20px` круг:
    - Незавершено (обычное): `border: 1.5px solid #D0D5DD; background: #FFFFFF;`
    - Выполнено (`DONE`): заливка `#12B76A` с белой галочкой `✓`.
    - `UNCOVERED` / `UNASSIGNED`: пунктирный круг (`border: 2px dashed #F04438` или `#F79009`).
    - `WAITING TO ACCEPT`: жёлто-оранжевая иконка обмена стрелками.
- **Inline-элементы ввода прямо в таблице (`RESULT` колонка):**
  - `Yes / No`: два мини-сегмента `height: 28px; padding: 0 12px; border: 1px solid #D0D5DD; border-radius: 6px; background: #FFFFFF;`.
  - `Metric / Count`: компактный инпут `Enter value` (`height: 30px; border: 1px solid #D0D5DD; border-radius: 8px; width: 110px–130px;`) + кнопка подтверждения внутри/рядом (синяя галочка/стрелка).
- **Brief History Expandable Row:**
  - При нажатии `Details >` строка раскрывает вложенный блок (`background: #EEF1FD` или `#F5F7FE`, `padding: 16px 24px`) с мини-секциями `WHAT WAS MISSED`, `FINDINGS`, `TASKS` и синей кнопкой `Open this brief`.

### 6.5. Бейджи, пилюли и точки статуса (Badges & Dots)

В макетах строго разграничены 3 вида бейджей:

1. **Solid Group Headers (Заголовки секций таблиц — сплошная заливка, белый текст, `border-radius: 6px`, `11px`, `700`, uppercase):**
   - `UNCOVERED` / `PAST DEADLINE` / `CARRIED OVER`: фон `#F04438` (или `#D92D20`)
   - `UNASSIGNED · TO DO`: фон `#F79009`
   - `PENDING`: фон `#98A2B3` (или `#667085`)
   - `WAITING TO ACCEPT`: фон `#7C5CBF`
   - `DONE`: фон `#12B76A`
2. **Soft Tinted Pills (Статусы в алертах, модалках, таблицах — мягкий фон, контрастный текст, `border-radius: 9999px` или `6px`, `11px–12px`, `600`):**
   - `Critical` / `High`: фон `#FEF3F2`, текст `#B42318`
   - `Warning` / `Needs acceptance` / `Moderate`: фон `#FFFAEB` (или `#FEF0C7`), текст `#B45309`
   - `Info`: фон `#EEF1FD`, текст `#4361EE`
   - `Submitted` / `Completed` / `All clear` / `Open` (shift): фон `#ECFDF3`, текст `#027A48`
   - `No data` / `Department Lead` / `Manager`: фон `#F2F4F7`, текст `#667085`
3. **Inline Dot + Text (Лёгкий статус без громоздкой рамки):**
   - Круглая точка `6px` + текст (`12px–13px`, `600`):
     - `● In progress` (`#4361EE`)
     - `● Submitted` / `● Accepted` (`#12B76A`)
     - `● Awaiting` / `● Moderate` (`#F79009`)
     - `● High` / `● Incomplete` (`#F04438`)

### 6.6. Кнопки и интерактивные контролы (Buttons)

| Вариант | Визуал | Высота / Padding | Применение |
| :--- | :--- | :--- | :--- |
| **Primary Solid** | `bg: #4361EE; color: #FFFFFF; border-radius: 8px–10px; font-weight: 600;` (hover `#3651D4`) | `36px` (`padding: 0 16px`), small `30px` (`0 12px`) | `Accept`, `Submit my brief`, `Start covering`, `Request handoff`, `Open in Brief History` |
| **Secondary Outline** | `bg: #FFFFFF; border: 1px solid #D0D5DD; color: #101828; border-radius: 8px; font-weight: 500–600;` | `30px–36px` (`padding: 0 12px–14px`) | `Cancel`, `Decline`, `Hand off`, `Take`, `Cover`, `Export CSV`, `Save as PDF` |
| **Soft Tinted CTA** | `bg: #EEF1FD; border: 1px solid transparent (или #C7D0FA); color: #4361EE; border-radius: 8px; font-weight: 600;` | `28px–34px` (`padding: 0 12px`) | `Review`, `Assign`, `Reassign`, `Open queue`, `View all >`, `Video guide` |
| **Quick-Reason Chips** | `bg: #F2F4F7 (или #FFFFFF + border #EAECF0); color: #344054; border-radius: 9999px; font-size: 12px;` | `26px–28px` (`padding: 4px 10px`) | `Running late`, `Equipment issue`, `Leaving early`, `Not my position` |
| **Day Circles** | `34×34px; border-radius: 9999px;` (Selected: `border: 1.5px solid #4361EE; bg: #EEF1FD; color: #4361EE; font-weight: 600;`) | `34×34px` | `Mon Tue Wed Thu Fri Sat Sun` в форме Routine Scheduling |
| **Icon Square Button** | `36×36px; bg: #FFFFFF; border: 1px solid #D0D5DD; border-radius: 8px;` | `36×36px` | Refresh, Bell, Calendar prev/next `< >` |

### 6.7. Аватары и список команды (`On shift today` / `Team on shift`)

- Строка участника: аватар `28px–32px` слева -> две строки текста (Имя жирным + `(you)` если текущий; под ним `Position · role` серым `12px`) -> справа статус и мини-прогресс:
  - Lead-вид: статус (`In progress 1 / 4`, `Completed 3 / 3`, `Pending 0 / 3`) и под ним мини-полоса `height: 3px; width: 64px; border-radius: 9999px;` (`#4361EE` для `In progress`, `#12B76A` для `Completed`, `#F2F4F7` для `Pending`).
  - Manager-вид: компактная дробь `1 / 3`, `2 / 4`, `3 / 3`.
- Строка `called out`: заворачивается в скруглённую плашку `background: #FEF3F2; border-radius: 8px; padding: 8px 10px;` с красным текстом `Michael B. · Press station · called out` и кнопкой `Cover` (для менеджера).
- Следующая смена (`Afternoon · 12:00 – 8:00 PM · Starts 12:00`): заголовок с серой точкой, строки участников с приглушёнными аватарами и текстом `Not started`.

### 6.8. Виджеты визуализации данных (Data Visualization)

1. **Activity Calendar (Desktop & Popover):**
   - Сетка `7 колонок` (`SUN..SAT`), ячейки квадратные или слегка прямоугольные (`border-radius: 10px`).
   - Внутри ячейки число дня (`13px–14px`, `600`) и под ним **1–3 цветные точки `5px` (`gap: 3px`)**: зелёная `#12B76A`, оранжевая `#F79009`, красная `#F04438`.
   - **Состояния дня (из `Widget States.jpg`):**
     - `Normal`: прозрачный/белый фон, число `#101828`.
     - `Hover`: `background: #EEF1FD; border: 1px solid #C7D0FA;`.
     - `Selected`: `background: #4361EE; color: #FFFFFF;` (точки под числом становятся белыми `#FFFFFF`).
     - `Today` (не выбран): `border: 1.5px solid #4361EE; background: #FFFFFF;` с точками статуса.
     - `Non-working day`: `background: #F2F4F7; color: #98A2B3;`.
   - Легенда под календарём: горизонтальные цветные квадратики/точки `8×8px` + подписи + сноска курсивом/серым цветом о праздниках и расписаниях.
   - В `Calendar Date-Picker Popover` сверху добавляются quick-select чипы: `Today`, `Yesterday`, `Last Thursday`.

2. **Bar Chart + Dashed Target Line (`Total production output`):**
   - Столбчатая диаграмма за 7 дней: прошедшие дни — мягкий лавандово-синий `#C7D0FA`, выбранный/последний день (`Yesterday`) — яркий `#4361EE`, `border-radius: 6px 6px 2px 2px`.
   - Горизонтальная пунктирная линия цели (`border-top: 2px dashed #101828`) поверх столбцов с подписью `Target` в легенде и числовым значением (`19.2k`) справа.

3. **Horizontal Target Progress Bars (`Output vs target by department` & `Employee Performance`):**
   - Высота бара `6px–8px`, `border-radius: 9999px`, трек `#F2F4F7`.
   - Цвет заливки по порогам:
     - `>= 100%` (или цель выполнена): `#12B76A` (в Employee KPI) или `#4361EE` (в Department Output при `>= 98%`).
     - `90–99%`: `#F79009` (в Department Output) или `#12B76A` (в Employee KPI `>= 90%`).
     - `< 90%` (или ниже цели): `#F04438` (красный) с красным процентом справа (`75%`, `80%`, `89%`).
   - Справа в таблице сотрудников — pill-кнопка заметок с иконкой чата (`💬 2`, `💬 1`).

4. **Department Performance Heatmap Matrix (`Last 7 closed days`):**
   - Таблица-теплокарта: по строкам отделы (сортировка от проблемных к лучшим), по колонкам дни (`THU 12 .. WED 18` + выделенная синяя колонка `TODAY 19` + `7-DAY AVG`, `VS PREV 7D`, `NOT CLOSED`).
   - Ячейки теплокарты (`width: ~46px–52px; height: 32px; border-radius: 6px; font-weight: 600; font-size: 12px; position: relative;`):
     - `>= 90%`: фон `#D1FADF` / `#ECFDF3`, текст `#027A48`.
     - `70–89%`: фон `#FEF0C7` / `#FFFAEB`, текст `#B45309`.
     - `< 70%`: фон `#FEE4E2` / `#FEF3F2`, текст `#B42318`.
     - `Day off`: фон `#F2F4F7`, текст `#98A2B3` (`OFF`).
     - `TODAY` (не закрыт): `background: #FFFFFF; border: 1.5px solid #C7D0FA; color: #4361EE;` (`38%`).
     - **Угловая точка-модификатор:** кружок `6px` в правом верхнем углу ячейки (`top: 3px; right: 3px;`) указывает на исключение (`#F04438` uncovered, `#F79009` unassigned, `#7C5CBF` manager-covered).
   - **Tooltip ячейки при hover (из `Widget States.jpg`):**
     - Ячейка получает тёмную рамку/кольцо (`border: 1.5px solid #101828;`).
     - Над ней появляется тёмный тултип `#0A0C12` (`border-radius: 10px; padding: 10px 12px; color: #FFFFFF; font-size: 12px;`) со строками: заголовок `Route Prep · Mon, Nov 16`, процент, маркер-точка детали (`● 6 items uncovered`) и кем закрыто (`Shift closed by Marcus K.`).

### 6.9. Карточки ленты внимания (`Requires Attention`)

Единый шаблон для всех 9 типов операционных инцидентов (зафиксированных в `Widget States.jpg`):
- **Сетка:** `grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;` (в полном каталоге или на экране состояний — `2` колонки).
- **Карточка:** `background: #FFFFFF; border: 1px solid #EAECF0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; justify-content: space-between; gap: 12px;`
  - **Верхняя часть:** слева иконка в мягком цветном круге/квадрате `28×28px` + заголовок (`13px 600 #101828`) + подзаголовок (`12px #667085`) с описанием; справа — бейдж уровня (`Critical` красный, `Warning` жёлтый, `Info` синий).
  - **Нижняя часть:** слева аватар `22×22px` + ответственный и роль/отдел (`Marcus K. · Manager on duty`); справа — soft-кнопка конкретного действия (`Reassign`, `Open queue`, `Assign`, `Close shift`, `Remind`, `Review`, `Notify`, `View`).
- **Hover-состояние:** фон становится мягко-голубым `#F0F4FF`, рамка `#4361EE` (`1px`–`1.5px`).

### 6.10. Модальные окна и Bottom Sheets

1. **Контейнер:**
   - **Desktop:** по центру экрана, `width: 100%; max-width: 520px–560px; max-height: 85vh; overflow-y: auto; background: #FFFFFF; border-radius: 16px; padding: 24px;`.
   - **Mobile (`<= 768px`):** прижатый к низу экрана `bottom-sheet`, `width: 100%; border-radius: 20px 20px 0 0; padding: 12px 16px 24px; max-height: 90vh;` со светло-серой ручкой перетаскивания сверху (`width: 36px; height: 4px; border-radius: 9999px; background: #D0D5DD; margin: 0 auto 12px;`).
2. **Шапка модалки:** Заголовок (`16px–18px`, `700`) + опциональный серый подзаголовок (`12px–13px`, `#667085`) + кнопка закрытия `×` справа (`#667085`).
3. **Паттерн выбора маршрута (Radio Option Cards):**
   - Большие кликабельные карточки (`border-radius: 12px; padding: 12px 14px; border: 1px solid #EAECF0; display: flex; align-items: flex-start; gap: 12px;`).
   - Выбранная карточка: `border: 1.5px solid #4361EE; background: #FFFFFF (или #F8FAFF);` и заполненный синий radio-круг.
   - Внутри карточки могут быть бейдж предупреждения (`Needs acceptance` жёлтый) или статус (`Open` зелёный).
4. **Паттерн быстрого выбора человека (Selected Person Card / Picker List):**
   - Выбранный сотрудник в виде отдельной карточки (`border: 1px solid #EAECF0; border-radius: 12px; padding: 10px 14px;`) с аватаром, именем, должностью и ссылкой `Change` справа.
   - На мобилке (`Modals Mobile.pdf` -> `Assign`): встроенный `Search people` (`Name or position...`) + прокручиваемый список сотрудников с нагрузкой справа (`1 / 3 today`, `3 / 3 today`) + footer-ссылка `Someone from another department... >`.
5. **Паттерн 3-позиционного решения (`Your shift ended at 2:00 PM`):**
   - Для каждой незавершённой задачи строится отдельная внутренняя карточка (`border: 1px solid #EAECF0; border-radius: 12px; padding: 14px;`) с:
     - Названием и сроком (`Opening · was due 9 AM · Invenasset` в красном `#B42318`).
     - 3-позиционным segmented-control: `Hand off | Carry over | Not done` на серой подложке `#F2F4F7`.
     - Полем причины или выбором получателя, появляющимся сразу под выбранной вкладкой.
6. **Информационная плашка перед футером:**
   - Внизу перед кнопками часто выводится поясняющая серая плашка (`background: #F6F7FB; border-radius: 10px; padding: 10px 12px; font-size: 12px; color: #667085;` с иконкой `(i)`): напр. `"Not done" needs a reason. Your manager sees every decision in today's summary.`
7. **Футер модалки:** выравнивание кнопок вправо (`gap: 10px`), слева `Cancel` / `Later` (outline), справа `Primary CTA` (на мобилке 2 кнопки делят ширину пополам `grid-template-columns: 1fr 1fr; gap: 10px;`).
8. **Inline-формы добавления (`My routines`, `Role routines`, `My tasks`, `Tasks`):**
   - Раскрываются прямо внутри карточки правого рельса в сером внутреннем контейнере (`background: #F2F4F7 / #F6F7FB; border-radius: 12px; padding: 14px;`).
   - Активный input обводится синей рамкой `1.5px solid #4361EE`.
   - Для задач поддерживаются шорткаты с подсказкой `Press Enter to add · Esc to cancel`.

### 6.11. Карточки правого рельса и финальный блок (`Daily Brief`)

- **Key-Value Info Card (`My shift`, `Brief submitted`):**
  - Строки `display: flex; justify-content: space-between; align-items: center; padding: 6px 0; font-size: 13px;`: слева метка `#667085`, справа значение `font-weight: 600 #101828` (или компактный селект).
- **Checklist Card (`Tasks`, `My routines`):**
  - Чекбокс `16×16px` (`border-radius: 4px; border: 1.5px solid #D0D5DD;` для задач, круг для рутин) + текст + опциональная мета-строка (`Daily · Set by Serafin R.`).
- **Sticky / Bottom Pre-Submit Card (`Before your brief is submitted`):**
  - Маркированный список оставшихся блокеров с цветными точками (`6px`: `#F79009` / `#12B76A`), зелёное правило авто-закрытия, full-width primary-кнопка `Review & submit`, ниже outline-кнопка `Can't finish something?` и мелкая поясняющая сноска.
  - На мобилке дополняется прилипшим нижним баром (`Taken 4 · Done 1 | Review & submit`).

---

## 7. Состояния, Edge Cases и правила UX-текстов

При проектировании новой страницы **обязательно** закладывать все 5 состояний:

1. **Loading State:** Не показывать крутящийся спиннер вместо всей страницы. Карточки KPI и блоки используют аккуратные скелетоны (`#F2F4F7`, `border-radius: 6px`) в точных габаритах контента.
2. **Empty / No Data State:** Понятное тире `—`, серый бейдж `No data`, и 1 строка объяснения причины (напр., `Front of House, Route Prep and Routes aren't tracked in SMRT`).
3. **Sync / Partial Error State:** Не блокировать весь экран при сбое внешней интеграции (SMRT / Invenasset). Показать верхний жёлтый баннер `SMRT sync delayed` с кнопкой `Retry sync`, оставив операционные данные доступными (`Operational data is live`).
4. **Read-Only State:** Для прошлых дней или отправленных брифов добавить пилюлю `read-only` в шапку, синий инфо-баннер сверху с кнопкой `Back to today`, а элементы ввода превратить в статический текст со временем выполнения (`Yes · Done 7:05 AM`).
5. **Non-working / Holiday State:** Дни без активных смен не считаются провалом (`Not Started`, `OFF`, серые ячейки в календаре). Если часть отделов работает, показывать точную сводку (`8 of 9 departments are off. Washbox is scheduled (1 shift)`).

---

## 8. Адаптивность (Desktop `1440px` -> Mobile `375px`)

| Элемент | Desktop (`>= 1024px`) | Mobile (`<= 768px`) |
| :--- | :--- | :--- |
| **Навигация** | Левый тёмный rail `72px` (или `240px`) | Верхний dark bar `56px` + drawer по гамбургеру |
| **KPI Row** | `grid-template-columns: repeat(4, 1fr)` | `grid-template-columns: repeat(2, 1fr); gap: 10px;` |
| **Фильтры-чипсы** | Wrap в строку | Однострочный горизонтальный скролл (`overflow-x: auto; white-space: nowrap;`) |
| **2-колоночный Workspace** | Основная колонка + правый rail `360px` | Единый вертикальный стек (основное -> карточки правого рельса вниз) |
| **Строка таблицы** | Таблица с 5–7 колонками (`REPORT`, `WHEN`, `SOURCE`, `ASSIGNEE`, `RESULT`) | Вертикальная карточка строки: кружок статуса слева, заголовок + метаданные одной строкой через `·`, справа кнопка действия + кнопка меню `•••` |
| **Календарь месяц** | Сетка 7×5 всего месяца | Горизонтальная лента текущей недели (`SUN..SAT` 7 дней) с прокруткой/стрелками |
| **Матрица отделов** | Общая таблица с колонками дней | Стек карточек по одному отделу (`Route Prep 62%` -> мини-полоса 7 дней) |
| **Модалки** | Центрированное окно `max-width: 540px` | Bottom-sheet на всю ширину с ручкой сверху и 2 равными кнопками внизу |

---

## 9. Как реализовать новую (ещё не существующую) страницу в этом стиле

Чтобы новая страница выглядела частью единого продукта (независимо от того, это настройки биллинга, аналитика оборудования, расписания или каталог отчётов), соблюдайте следующий алгоритм:

### Шаг 1. Выберите шаблон и каркас
- Страница даёт **обзор/аналитику по компании** -> **Template A (Bento)** (`Page Header` + `4 KPI` + `2-col Bento` + `Table/Matrix`).
- Страница про **операционную работу с очередью/объектами** -> **Template B (Master-Detail)** (`Page Header` + `Filter Pills` + `1fr List/Table` + `360px Right Rail`).
- Страница про **журнал/список записей/аудит** -> **Template C (Directory + Accordion)** (`Toolbar Filters + Search` + `4 Filter KPI Cards` + `Grouped Table with inline Details`).

### Шаг 2. Привяжите к существующему App Shell
- Используйте текущий `Sidebar` и фон контентной области `#F7F8FC` (`body > .sidebar + div > div:last-child` в `app/globals.css`).
- Не добавляйте градиенты, лишние рамки вокруг заголовка или кастомные цвета, отсутствующие в разделе 2.

### Шаг 3. Соберите Page Header по стандарту
- Слева: `<h1>` (`22px–24px`, `700`, `#101828`) + опциональный серый `role/mode pill` + подзаголовок с `·`.
- Справа: максимум 3–4 компактных контрола высотой `36px` (фильтры, export/action, профиль).

### Шаг 4. Применяйте унифицированные CSS-классы для новых страниц

Для любой новой страницы используйте следующий базовый набор токенов и классов в её `page.css` (или общем дизайн-слое), не ломая существующие стили `origin/main` на старых страницах:

```css
.ds-page {
  --ds-canvas: #F7F8FC;
  --ds-surface: #FFFFFF;
  --ds-subtle: #F6F7FB;
  --ds-muted: #F2F4F7;
  --ds-border: #EAECF0;
  --ds-border-strong: #D0D5DD;
  --ds-text: #101828;
  --ds-text-secondary: #667085;
  --ds-text-muted: #98A2B3;
  --ds-brand: #4361EE;
  --ds-brand-hover: #3651D4;
  --ds-brand-soft: #EEF1FD;
  --ds-brand-border: #C7D0FA;
  --ds-success: #12B76A;
  --ds-success-text: #027A48;
  --ds-success-bg: #ECFDF3;
  --ds-warning: #F79009;
  --ds-warning-text: #B45309;
  --ds-warning-bg: #FFFAEB;
  --ds-danger: #F04438;
  --ds-danger-text: #B42318;
  --ds-danger-bg: #FEF3F2;
  --ds-purple: #7C5CBF;
  --ds-purple-bg: #F3EFFA;

  display: flex;
  flex-direction: column;
  gap: 20px;
  color: var(--ds-text);
  font-variant-numeric: tabular-nums;
}

.ds-card {
  background: var(--ds-surface);
  border: 1px solid var(--ds-border);
  border-radius: 16px;
  padding: 20px;
}

.ds-card-interactive {
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
  cursor: pointer;
}

.ds-card-interactive:hover {
  border-color: var(--ds-brand-border);
  box-shadow: 0 4px 12px rgba(16, 24, 40, 0.06);
}

.ds-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.ds-workspace-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 24px;
  align-items: start;
}

.ds-btn-primary {
  height: 36px;
  padding: 0 16px;
  border-radius: 8px;
  background: var(--ds-brand);
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 600;
  border: 1px solid transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.ds-btn-primary:hover {
  background: var(--ds-brand-hover);
}

.ds-btn-outline {
  height: 36px;
  padding: 0 14px;
  border-radius: 8px;
  background: var(--ds-surface);
  color: var(--ds-text);
  border: 1px solid var(--ds-border-strong);
  font-size: 13px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.ds-btn-soft {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  background: var(--ds-brand-soft);
  color: var(--ds-brand);
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.ds-pill {
  height: 32px;
  padding: 0 12px;
  border-radius: 9999px;
  background: var(--ds-surface);
  border: 1px solid var(--ds-border);
  color: var(--ds-text);
  font-size: 13px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ds-pill.is-active {
  background: var(--ds-brand-soft);
  border-color: var(--ds-brand);
  color: var(--ds-brand);
  font-weight: 600;
}

.ds-table-header {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ds-text-muted);
}

@media (max-width: 1024px) {
  .ds-workspace-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 768px) {
  .ds-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .ds-card {
    border-radius: 14px;
    padding: 16px;
  }
}
```

### Шаг 5. Предрелизный визуальный чеклист для новой страницы
- [ ] Фон страницы `#F7F8FC`, карточки `#FFFFFF` с `1px solid #EAECF0`, радиус `16px`.
- [ ] В таблицах, KPI, процентах и времени включён `tabular-nums`.
- [ ] Тексты не перегружены бейджами — вторичная информация оформлена серым текстом через `·`.
- [ ] В наличии состояния: **Default**, **Hover**, **Selected/Active**, **Loading (Skeleton)**, **Empty (`—` / `No data`)** и **Mobile (`375px`)**.
- [ ] Нет лишних ярких теней и случайных цветов вне палитры токенов (`#4361EE`, `#12B76A`, `#F79009`, `#F04438`, `#7C5CBF`).
- [ ] На мобилке фильтры прокручиваются горизонтально без переноса в 3 этажа, а модалки открываются как bottom-sheet с кнопками на всю ширину.
