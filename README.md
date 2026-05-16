# TMA Metaverse

Telegram Mini App с 3D-метавселенной: Three.js клиент + Node/Express + WebSocket сервер. Поддерживает мультиплеер в реальном времени, TON-кошелёк, Telegram Stars / Premium и набор GLB-персонажей с премиум-эффектами.

Стек: TypeScript 5, Three.js 0.164, Vite 5 (клиент); Express 4, ws, better-sqlite3, JWT, tweetnacl (сервер). Node >= 20.

---

## Быстрый старт

```bash
# Установить зависимости всех воркспейсов
npm run install:all

# Запустить клиент (5173) и сервер (3000) параллельно
npm run dev

# Продакшен-сборка
npm run build
npm start
```

Переменные окружения копируются из `.env.example` → `.env`. Деплой на Amvera описан в `DEPLOY.md` и `amvera.yml`.

---

## Структура проекта

```
tma-metaverse/
├── .env                       # Локальные секреты (BOT_TOKEN, JWT_SECRET, ...)
├── .env.example               # Шаблон переменных окружения
├── .env.production            # Прод-настройки (используется на Amvera)
├── .gitignore
├── DEPLOY.md                  # Инструкция по деплою (Amvera)
├── amvera.yml                 # Конфиг Amvera CI/CD
├── package.json               # Root: npm-workspaces (client + server)
├── package-lock.json
│
├── client/                    # ─── FRONTEND (Vite + TS + Three.js) ──────────
│   ├── index.html             # SPA-обёртка для TMA
│   ├── main.js                # Дополнительный bootstrap-скрипт (если есть)
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts         # Vite-конфиг (HMR, alias, build target)
│   │
│   ├── public/                # Статика (отдаётся как есть)
│   │   ├── characters.json    # Мета-данные персонажей: имена, цены, флаги premium
│   │   ├── tc-icon.svg        # Иконка TonConnect
│   │   ├── tonconnect-manifest.json  # Манифест TonConnect SDK
│   │   └── models/
│   │       └── character/     # GLB-модели персонажей
│   │           ├── BlueSoldier_Female-v1.glb
│   │           ├── Kimono_Male-v1.glb
│   │           ├── Ninja_Male_Hair-v2.glb
│   │           ├── Suit_Male-v1.glb
│   │           ├── VikingHelmet-v3.glb
│   │           └── Wizard-v4.glb
│   │
│   └── src/
│       ├── main.ts            # Точка входа: Loader → Auth → MainMenu → Game
│       ├── style.css          # Глобальные стили + landscape media-queries
│       │
│       ├── api/
│       │   └── auth.ts        # REST-клиент: /api/auth, /api/wallet-auth,
│       │                      # хранилище сессии в localStorage, типы Character
│       │
│       ├── telegram/
│       │   ├── init.ts        # Telegram.WebApp инициализация и тема
│       │   ├── stars.ts       # Telegram Stars / Premium API,
│       │   │                  # fetchOwnedCharacters
│       │   └── tonconnect.ts  # TonConnect SDK интеграция
│       │
│       ├── ui/
│       │   └── haptic.ts      # Унифицированный haptic feedback
│       │
│       ├── screens/           # Экраны (каждый возвращает HTMLElement)
│       │   ├── loader.ts          # Анимация загрузки (три точки)
│       │   ├── gate.ts            # Блокировщик без подарков: кнопки купить /
│       │   │                      # подключить кошелёк
│       │   ├── character-select.ts# Выбор спрайт-персонажа (legacy подарки)
│       │   ├── character-pick.ts  # Виджет выбора GLB-персонажа (используется
│       │   │                      # внутри Gate и Podium)
│       │   ├── podium.ts          # 3D Подиум: showcase GLB-персонажей,
│       │   │                      # Stars-покупка
│       │   └── main-menu.ts       # Главное меню: вход / кошелёк /
│       │                          # сменить персонажа
│       │
│       └── game/              # ─── 3D Engine (Three.js) ─────────────────────
│           ├── index.ts             # initGame(): монтирует canvas, joystick,
│           │                        # jump-btn, shop-btn, chat-overlay;
│           │                        # обрабатывает orientationchange и
│           │                        # visualViewport (клавиатура vs поворот);
│           │                        # запускает MultiplayerClient
│           ├── scene.ts             # GameScene: WebGLRenderer,
│           │                        # PerspectiveCamera, физика прыжка,
│           │                        # AABB-коллизии, RAF-coalesced resize,
│           │                        # screen.orientation подписки
│           ├── world.ts             # buildWorld(): мир (земля, платформы,
│           │                        # рампы, стены, цилиндры — collision shapes)
│           ├── player.ts            # PlayerSprite: 2D-спрайт игрока с
│           │                        # анимацией walk/idle
│           ├── character-controller.ts # CharacterController: GLB-модель +
│           │                        # AnimationMixer (idle / walk / jump)
│           ├── character-loader.ts  # GLTFLoader-обёртка, кеш моделей
│           ├── controls.ts          # JoystickControls: nipplejs виртуальный
│           │                        # джойстик; freeze при isChatting
│           ├── chat.ts              # GameChat: панель чата,
│           │                        # visualViewport-обработчик, NPC демо
│           ├── chat-state.ts        # Глобальный флаг isChatting (для
│           │                        # блокировки управления при фокусе)
│           ├── css2d-labels.ts      # CSS2DRenderer: ники и баблы над головами
│           ├── multiplayer.ts       # MultiplayerClient: WebSocket клиент,
│           │                        # lerp интерполяция, переподключение
│           ├── premium-effects.ts   # ShaderMaterial эффекты для GLB
│           │                        # (gold, cyberpunk, prism)
│           ├── vfx-trail.ts         # Particle trail при беге (премиум)
│           └── textures.ts          # Процедурные/кешированные текстуры
│
└── server/                    # ─── BACKEND (Express + ws + sqlite) ──────────
    ├── package.json
    ├── tsconfig.json
    ├── server.js              # CommonJS-обёртка для Amvera (start = node)
    │
    ├── data/                  # SQLite-файлы (создаются автоматически)
    │
    └── src/
        ├── server.ts          # Express: /api/auth, /api/wallet-auth,
        │                      # /api/validate, /api/stars, /healthz,
        │                      # rate limiting, helmet, CORS, статика клиента
        ├── ws.ts              # WebSocket /ws: JWT-auth, throttle,
        │                      # broadcast move/chat, дублирование сессий
        └── db.ts              # better-sqlite3: players, messages, owned
```

---

## Поток приложения

```
initTelegram()
  → /api/auth (с initData)            ← валидация Telegram HMAC
  → MainMenu (ВСЕГДА)
     ├── «Войти»
     │    ├── валидная wallet-сессия  → Podium (выбор GLB-персонажа)
     │    ├── есть Telegram-подарки   → CharacterSelect → Game
     │    └── нет подарков            → Podium / Gate → Game
     └── «← Назад» из Game            → MainMenu (без перезагрузки)
```

Авторизация: Telegram initData (HMAC-SHA256) ИЛИ TonConnect proof (Ed25519). После проверки выдаётся JWT, который используется для REST и WebSocket.

---

## Протокол мультиплеера (WebSocket `/ws`)

| Направление | Тип       | Полезная нагрузка                                          |
|-------------|-----------|------------------------------------------------------------|
| C → S       | join      | `{ token, character, username }` — первое сообщение         |
| C → S       | move      | `{ x, y, z }` — Y для прыжков                              |
| C → S       | chat      | `{ text }` — до 200 символов                               |
| C → S       | pong      | ответ на ping                                              |
| S → C       | welcome   | `{ userId, players[], recentMessages[] }`                  |
| S → C       | player_join  | `{ player: { userId, username, character, x, y, z } }`  |
| S → C       | player_move  | `{ userId, x, y, z }`                                   |
| S → C       | player_leave | `{ userId }`                                            |
| S → C       | chat      | `{ userId, username, character, text }`                    |
| S → C       | ping      | каждые 25 с                                                |
| S → C       | error     | `{ message }`                                              |

Защита: JWT, 10-сек auth-timeout, throttle 20 move/sec, clamp координат `[-1000..1000]`, вытеснение дубль-сессий, sanitize ника (до 32 символов).

---

## Игровое управление

- **Левый нижний угол** — виртуальный джойстик (nipplejs), движение XZ.
- **Правый нижний угол** — кнопка прыжка + drag-зона вращения камеры.
- **Нижний центр** — кнопка «🎒 Магазин» (возврат в меню).
- **Верхний левый** — кнопка «💬 Чат» и оверлей последних 4 сообщений.
- **Верхний правый** — кнопка «← Меню».

Поворот экрана: джойстик НЕ пропадает. Хендлеры разделены на `visualViewport.resize` (клавиатура) и `orientationchange / screen.orientation.change` (поворот). Класс `.keyboard-shown` ставится только при разнице `window.innerHeight - visualViewport.height > 150px`.

Landscape-режим (`@media (orientation: landscape) and (max-height: 520px)`): меню/Gate/Select/Podium перестраиваются в двухколоночный layout с уменьшенными шрифтами и компактной action-bar.

---

## Скрипты

| Команда                | Действие                                              |
|------------------------|-------------------------------------------------------|
| `npm run install:all`  | Установить root + client + server зависимости         |
| `npm run dev`          | Dev: client (Vite 5173) + server (tsx 3000) одновременно |
| `npm run dev:client`   | Только клиент (HMR)                                   |
| `npm run dev:server`   | Только сервер (tsx watch)                             |
| `npm run build`        | Прод-сборка клиента в `client/dist`                   |
| `npm start`            | Запуск сервера (раздаёт `client/dist`)                |
| `npm run typecheck` (внутри client/ или server/) | `tsc --noEmit` проверка типов |

---

## Поддерживаемые персонажи

Спрайтовые (legacy, через Telegram-подарки):
- 🐸 Пепе / 🐻 Мишка / 🔄 Редо

GLB-модели (через Telegram Stars / TON-кошелёк):
- 🕴️ Агент (Suit) / 💙 Синий Солдат / 🎌 Кимоно / 🥷 Ниндзя / ⚔️ Викинг / 🧙 Волшебник

Премиум-эффекты (gold / cyberpunk / prism) применяются через `setPremiumEffect()` в GameScene.

---

## Лицензия и контакты

Закрытая разработка. Все права защищены.
