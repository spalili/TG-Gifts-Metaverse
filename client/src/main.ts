/**
 * TMA Metaverse — client/src/main.ts
 *
 * Поток:
 *   initTelegram() → Loader → /api/auth → MainMenu (ВСЕГДА)
 *     ├─ нажать "Войти":
 *     │   ├─ wallet-сессия валидна → showPodiumScreen()
 *     │   ├─ есть подарки          → CharacterSelect → initGame
 *     │   └─ нет подарков          → Gate → initGame
 *     └─ «Назад» из игры           → MainMenu (без перезагрузки)
 *
 * URL-параметры:
 *   ?mock=1       — мок с подарками
 *   ?mock=noGifts — мок без подарков (Gate)
 */

import './style.css';

import { initTelegram, getTwa }          from './telegram/init';
import { clearWalletSession }           from './api/auth';
import {
  authenticate,
  validateToken,
  loadWalletSession,
  type GiftCount,
  type Character,
} from './api/auth';
import { createLoaderScreen }            from './screens/loader';
import { createMainMenuScreen }          from './screens/main-menu';
import { createCharacterSelectScreen }   from './screens/character-select';
import { createPodiumScreen }            from './screens/podium';
import { createShopScreen }              from './screens/shop';
import { fetchOwnedCharacters } from './telegram/stars';
import { initGame }                      from './game/index';

// ── App root ──────────────────────────────────────────────────────────────────
const app = document.getElementById('app')!;
app.innerHTML = `
  <canvas id="game-canvas"></canvas>
  <div id="game-stub"></div>
`;

// ── Auth-состояние (живёт всю сессию, без повторной авторизации) ──────────────
let authGifts:        GiftCount[] = [];
let authUsername      = 'Игрок';
let authToken         = '';
let authUserId        = 0;
let lastCharacter:    Character | null = null;  // запомним последний выбор
let walletConnected   = false;                  // есть валидная wallet-сессия

// ── Screen manager ────────────────────────────────────────────────────────────
let currentScreen: HTMLElement | null = null;

function showScreen(screen: HTMLElement): void {
  if (currentScreen) {
    const old = currentScreen;
    old.classList.remove('active');
    old.classList.add('fade-out');
    setTimeout(() => old.remove(), 450);
  }
  app.appendChild(screen);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => screen.classList.add('active')),
  );
  currentScreen = screen;
}

function hideAllScreens(): void {
  if (!currentScreen) return;
  const old = currentScreen;
  old.classList.remove('active');
  old.classList.add('fade-out');
  setTimeout(() => old.remove(), 450);
  currentScreen = null;
}

// ── Telegram username ─────────────────────────────────────────────────────────
function resolveTelegramUsername(fallback: string): string {
  const twa = getTwa();
  if (!twa) return fallback;

  // Метод 1: initDataUnsafe (предпочтительный — уже распарсен SDK)
  const unsafe = (twa as unknown as {
    initDataUnsafe?: { user?: { username?: string; first_name?: string; last_name?: string } }
  }).initDataUnsafe;

  if (unsafe?.user) {
    const u = unsafe.user;
    if (u.username)   return u.username;
    if (u.first_name) return u.first_name + (u.last_name ? ` ${u.last_name}` : '');
  }

  // Метод 2: парсим initData вручную (URL-encoded JSON)
  if (twa.initData) {
    try {
      const match = twa.initData.match(/user=([^&]+)/);
      if (match) {
        const user = JSON.parse(decodeURIComponent(match[1])) as {
          username?: string; first_name?: string; last_name?: string;
        };
        if (user.username)   return user.username;
        if (user.first_name) return user.first_name + (user.last_name ? ` ${user.last_name}` : '');
      }
    } catch { /* ignore */ }
  }

  return fallback;
}

// ── Главное меню ──────────────────────────────────────────────────────────────
function showMainMenu(): void {
  showScreen(
    createMainMenuScreen({
      username:  authUsername,
      character: lastCharacter,
      onEnter:   handleEnterMetaverse,
      onShop:    () => void showShopScreen(),

      onChangeCharacter: () => {
        lastCharacter = null;  // сбросить выбор → откроет 3D Подиум
        void showPodiumScreen();
      },

      onWalletConnected: (token, userId, _walletUname) => {
        authToken       = token;
        authUserId      = userId;
        // Ник НЕ меняем — authUsername уже содержит имя из Telegram initData.
        // _walletUname от сервера может быть адресом кошелька, игнорируем.
        authGifts       = [];
        walletConnected = true;
        lastCharacter   = null;  // сбросить — чтобы показать выбор персонажа
        showMainMenu();
      },

      onWalletDisconnected: () => {
        walletConnected  = false;
        lastCharacter    = null;
        showMainMenu();
      },
    }),
  );
}

// ── Логика входа в метавселенную ──────────────────────────────────────────────
function handleEnterMetaverse(): void {
  const hasGifts = authGifts.some(g => g.count > 0);

  if (lastCharacter) {
    // Уже играли — входим сразу с тем же персонажем
    enterGame(lastCharacter);
    return;
  }

  if (hasGifts) {
    // Есть Telegram-подарки → выбор из спрайт-персонажей (legacy)
    showScreen(
      createCharacterSelectScreen(authGifts, (character) => {
        lastCharacter = character;
        enterGame(character);
      }),
    );
  } else {
    // Всегда показываем 3D-Подиум (ТЗ §1) — с кошельком или без
    void showPodiumScreen();
  }
}

// ── Магазин премиум-эффектов ─────────────────────────────────────────────────
async function showShopScreen(): Promise<void> {
  const shopEl = await createShopScreen({
    token:     authToken,
    userId:    authUserId,
    // Превью на последнем выбранном персонаже (или 'suit' если ещё не выбрали)
    character: lastCharacter ?? 'suit',
    onBack:    () => showMainMenu(),
  });
  showScreen(shopEl);
}

// ── 3D Подиум (ТЗ §1) ────────────────────────────────────────────────────────
async function showPodiumScreen(): Promise<void> {
  // Загружаем список купленных персонажей с бэкенда
  // (на данном этапе все 6 персонажей доступны бесплатно — список используется
  //  только когда подключим Telegram Stars Invoice).
  const owned = await fetchOwnedCharacters(authToken).catch(() => [] as string[]);

  const podiumEl = await createPodiumScreen({
    ownedCharacters: owned,
    currentUserId:   authUserId,
    onEnter: (character) => {
      lastCharacter = character;
      enterGame(character);
    },
    onBack: () => showMainMenu(),
  });

  showScreen(podiumEl);
}

// ── Запуск игры ───────────────────────────────────────────────────────────────
function enterGame(character: Character): void {
  hideAllScreens();
  setTimeout(
    () =>
      initGame(
        character,
        authUsername,
        authToken,
        authUserId,
        // onBack — возврат в главное меню
        () => {
          lastCharacter = character; // сохраняем последний выбор
          showMainMenu();
        },
        // onShop — возврат к выбору персонажа (Подиум)
        () => {
          lastCharacter = character;
          void showPodiumScreen();
        },
      ),
    450,
  );
}

// ── Mock mode ─────────────────────────────────────────────────────────────────
function parseMockParam(): { active: boolean; noGifts: boolean } {
  const p = new URLSearchParams(window.location.search);
  return {
    active:  p.has('mock'),
    noGifts: p.get('mock') === 'noGifts' || p.has('noGifts'),
  };
}

// ── Error screen ─────────────────────────────────────────────────────────────
function showError(message: string, debugInfo?: string): void {
  if (currentScreen) {
    currentScreen.innerHTML = `
      <div style="text-align:center; max-width:320px; padding:0 16px">
        <div style="font-size:3.5rem; margin-bottom:18px">⚠️</div>
        <p style="font-size:1rem; font-weight:700; margin-bottom:10px">Ошибка подключения</p>
        <p style="font-size:0.85rem; color:var(--tg-hint); line-height:1.6">${message}</p>
        ${debugInfo ? `<pre style="margin-top:14px;font-size:0.7rem;text-align:left;background:#111;padding:10px;
          border-radius:8px;overflow-x:auto;color:#aaffaa;white-space:pre-wrap;word-break:break-all">${debugInfo}</pre>` : ''}
        <button onclick="location.reload()" style="margin-top:22px;padding:14px 32px;
          background:var(--tg-button);color:var(--tg-button-text);border:none;border-radius:13px;
          font-size:0.92rem;font-weight:600;cursor:pointer">
          Попробовать снова
        </button>
      </div>
    `;
    currentScreen.classList.add('active');
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  initTelegram();
  showScreen(createLoaderScreen());

  const mock = parseMockParam();

  try {
    // ── Проверяем wallet-сессию (но НЕ пропускаем меню) ───────────────────
    if (!mock.active) {
      const saved = loadWalletSession();
      if (saved) {
        try {
          const result = await validateToken(saved.token);
          // Предпочитаем Telegram-имя; wallet username — только крайний fallback
          authUsername     = resolveTelegramUsername(result.username || saved.username);
          authToken        = saved.token;
          authUserId       = saved.user_id;
          authGifts        = [];
          walletConnected  = true;
          lastCharacter    = null;  // потребуется выбор персонажа
          // Показываем главное меню (не прыгаем сразу в игру)
          showMainMenu();
          return;
        } catch {
          clearWalletSession();
          walletConnected = false;
        }
      }
    }

    if (mock.active) {
      await new Promise<void>(r => setTimeout(r, 700));
      authUsername = 'mock_user';
      authUserId   = 999_999_999;
      authGifts = mock.noGifts
        ? [{ character: 'pepe',   count: 0 },
           { character: 'mishka', count: 0 },
           { character: 'redo',   count: 0 }]
        : [{ character: 'pepe',   count: 2 },
           { character: 'mishka', count: 1 },
           { character: 'redo',   count: 0 }];
    } else {
      const initData = getTwa()?.initData ?? '';
      const result   = await authenticate(initData);
      authGifts    = result.gifts;
      authToken    = result.token;
      authUserId   = result.user_id;
      authUsername = resolveTelegramUsername(result.username || 'Игрок');
    }

    // Всегда показываем главное меню
    showMainMenu();

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[main] Ошибка авторизации:', err);

    const twa = window.Telegram?.WebApp;
    const rawInitData = twa?.initData ?? '(undefined)';
    const debugInfo = [
      `window.Telegram: ${window.Telegram ? 'YES' : 'NO'}`,
      `WebApp: ${twa ? 'YES' : 'NO'}`,
      `initData.length: ${twa?.initData?.length ?? 'N/A'}`,
      `initData[0..60]: ${rawInitData.slice(0, 60)}`,
      `platform: ${twa?.platform ?? 'N/A'}`,
      `version: ${twa?.version ?? 'N/A'}`,
      `hash: ${window.location.hash.slice(0, 60)}`,
    ].join('\n');

    showError(message, debugInfo);
  }
}

main();
