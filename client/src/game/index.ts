/**
 * game/index.ts — точка входа в 3D-мир.
 *
 * Скрывает stub, показывает canvas, создаёт GameScene,
 * добавляет кнопку «← Меню», джойстик, кнопку прыжка, чат и мультиплеер.
 *
 * Согласно ТЗ §1 (UI Layout):
 *   - Левый нижний угол:  Виртуальный джойстик
 *   - Правый нижний угол: Зона вращения камеры + кнопка прыжка
 *   - Нижний центр:       Кнопка «💬 Чат» и «🎒 Меню/Магазин»
 *   - Верхний левый угол: Полупрозрачный оверлей истории чата (3-4 строки)
 */
import type { Character }      from '../api/auth';
import { GameScene }           from './scene';
import { GameChat }            from './chat';
import { MultiplayerClient }   from './multiplayer';
import { getTwa }              from '../telegram/init';
import { hapticImpact }        from '../ui/haptic';
import { AmveraServerCinema }  from './AmveraServerCinema';
import { loadActivePerks }     from '../api/auth';

// ── Глобальные синглтоны ──────────────────────────────────────────────────────
let activeScene: GameScene          | null = null;
let activeChat:  GameChat           | null = null;
let activeMP:    MultiplayerClient  | null = null;

export async function initGame(
  character: Character,
  username  = 'Игрок',
  token     = '',
  userId    = 0,
  /** Вызывается при нажатии «← Меню» — возвращает в главное меню */
  onBack?: () => void,
  /** Вызывается при нажатии «🎒 Магазин» — открывает выбор персонажа */
  onShop?: () => void,
): Promise<void> {
  // ── Premium-перки: что игрок выбрал в магазине ──────────────────────────
  const activePerks = loadActivePerks(userId);

  // ── Убираем stub ─────────────────────────────────────────────────────────
  const stub = document.getElementById('game-stub');
  if (stub) { stub.classList.remove('active'); stub.innerHTML = ''; }

  // ── Canvas ───────────────────────────────────────────────────────────────
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) { console.error('[initGame] #game-canvas не найден'); return; }
  canvas.classList.add('active');

  // ── Joystick zone ─────────────────────────────────────────────────────────
  let joystickZone = document.getElementById('joystick-zone');
  if (!joystickZone) {
    joystickZone = document.createElement('div');
    joystickZone.id = 'joystick-zone';
    document.getElementById('app')?.appendChild(joystickZone);
  }

  // ── Кнопка «← Меню» ──────────────────────────────────────────────────────
  let backBtn = document.getElementById('btn-back-game');
  if (!backBtn) {
    backBtn = document.createElement('button');
    backBtn.id          = 'btn-back-game';
    backBtn.textContent = '← Меню';
    document.getElementById('app')?.appendChild(backBtn);
  }

  // ── Кнопка прыжка ─────────────────────────────────────────────────────────
  let jumpBtn = document.getElementById('btn-jump');
  if (!jumpBtn) {
    jumpBtn = document.createElement('button');
    jumpBtn.id = 'btn-jump';
    jumpBtn.innerHTML = `
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M14 22 L14 8" stroke="white" stroke-width="3" stroke-linecap="round"/>
        <path d="M8 13 L14 7 L20 13" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="14" cy="24" r="2.5" fill="white" opacity="0.5"/>
      </svg>
    `;
    document.getElementById('app')?.appendChild(jumpBtn);
  }

  // ── Кнопка «🎒 Меню/Магазин» (нижний центр, ТЗ §1) ──────────────────────
  let shopBtn = document.getElementById('btn-shop');
  if (!shopBtn) {
    shopBtn = document.createElement('button');
    shopBtn.id        = 'btn-shop';
    shopBtn.innerHTML = `<span class="shop-btn-icon">🎒</span><span class="shop-btn-label">Магазин</span>`;
    document.getElementById('app')?.appendChild(shopBtn);
  }

  // ── Чат-оверлей (верхний левый угол, 3-4 строки, ТЗ §1) ─────────────────
  let chatOverlay = document.getElementById('chat-overlay');
  if (!chatOverlay) {
    chatOverlay = document.createElement('div');
    chatOverlay.id = 'chat-overlay';
    document.getElementById('app')?.appendChild(chatOverlay);
  }

  // ── Dispose previous session ──────────────────────────────────────────────
  activeScene?.dispose(); activeScene = null;
  activeChat?.dispose();  activeChat  = null;
  activeMP?.dispose();    activeMP    = null;

  // ── Scene ─────────────────────────────────────────────────────────────────
  activeScene = new GameScene(canvas, joystickZone, character);

  if (username && username !== 'Игрок') {
    activeScene.setPlayerUsername(username);
  }

  // Применяем активные перки локального игрока (применятся когда модель загрузится)
  if (activePerks.length > 0) {
    activeScene.setActivePerks(activePerks);
  }

  // ── Кинотеатр создаётся ниже, ПОСЛЕ MultiplayerClient (см. секцию ниже).
  //    Это нужно чтобы передать в cinema API синхронизации (isAdmin + sendControl).

  // ── Прим. эффектов для Агента теперь происходит автоматически
  //    внутри scene.ts после загрузки GLB (без лагового setTimeout)

  // ── Обработка кнопки прыжка ───────────────────────────────────────────────
  const doJump = (): void => {
    if (activeScene?.requestJump()) {
      hapticImpact('light');
    }
  };

  // Touch — мгновенная реакция (touchstart)
  jumpBtn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    doJump();
  }, { passive: false });

  // Mouse — для тестирования на десктопе
  jumpBtn.addEventListener('mousedown', doJump);

  // ── Chat ──────────────────────────────────────────────────────────────────
  const appEl = document.getElementById('app')!;
  activeChat  = new GameChat(appEl, username, character);

  // CSS2D баббл над персонажем при отправке сообщения
  activeChat.onBubble = (text: string) => {
    activeScene?.showChatBubble(text);
    // Добавляем строку в оверлей
    if (chatOverlay) addOverlayMessage(chatOverlay, username, text);
  };

  // Shop кнопка — открывает выбор персонажа (Подиум) или главное меню
  shopBtn?.addEventListener('click', () => {
    hapticImpact('medium');
    // Очищаем сцену перед переходом (без вызова onBack/onShop — cleanup ниже)
    vv?.removeEventListener('resize', _keyboardHandler);
    window.removeEventListener('orientationchange', _orientationHandler);
    screenOrient?.removeEventListener?.('change', _orientationHandler);
    appEl.classList.remove('keyboard-shown');
    activeScene?.dispose(); activeScene = null;
    activeChat?.dispose();  activeChat  = null;
    activeMP?.dispose();    activeMP    = null;

    canvas.classList.remove('active');
    joystickZone?.remove();
    backBtn?.remove();
    jumpBtn?.remove();
    shopBtn?.remove();
    chatOverlay?.remove();

    getTwa()?.MainButton.hide();

    if (onShop) {
      onShop();
    } else if (onBack) {
      onBack();
    } else {
      location.reload();
    }
  });

  // ── Multiplayer ───────────────────────────────────────────────────────────
  if (token && userId) {
    activeMP = new MultiplayerClient(
      activeScene.sceneObj,
      activeChat,
      userId,
      token,
      character,
      username,
      () => ({
        x: activeScene!.playerPosition.x,
        // playerY = jumpHeight (высота поверхности под ногами, 0 на земле).
        // НЕ playerPosition.y, который содержит baseY=1.2 смещение спрайта —
        // именно это смещение вызывало "полёт" у удалённых игроков.
        y: activeScene!.playerY,
        z: activeScene!.playerPosition.z,
      }),
      activePerks,  // ← начальный набор премиум-перков для рассылки другим
    );
    activeChat.setWsSend((text) => activeMP?.sendChat(text));
    activeScene.onTick = (delta) => activeMP?.tick(delta);
  }

  // ── Кинотеатр под открытым небом ─────────────────────────────────────────
  // Создаётся после MP — чтобы передать API синхронизации (isAdmin + sendControl).
  // Серверный cinema_state приходит первым в welcome, дальше — broadcast при
  // любом действии админа. Все игроки видят один кадр.
  {
    const appElCinema = document.getElementById('app');
    if (appElCinema && activeScene) {
      const cinema = new AmveraServerCinema(
        activeScene.sceneObj,
        activeScene.cameraObj,
        appElCinema,
        activeMP
          ? {
              isAdmin:     () => !!activeMP?.isCinemaAdmin,
              sendControl: (msg) => activeMP?.sendCinemaControl(msg),
            }
          : undefined,
      );

      cinema.init().catch((err: unknown) => {
        console.error('[Cinema] Ошибка инициализации:', err);
      });

      // Когда сервер шлёт обновление cinema_state — применяем
      if (activeMP) {
        activeMP.onCinemaState = (state) => cinema.applyCinemaState(state);
      }

      activeScene.setCinema(cinema);
    }
  }

  // ── Keyboard visibility (ТЗ §3) ──────────────────────────────────────────
  // Используем visualViewport API: высота visualViewport уменьшается ТОЛЬКО при
  // появлении экранной клавиатуры. Поворот экрана меняет window.innerHeight, но
  // visualViewport.height изменяется пропорционально → жёсткой разницы нет, и
  // джойстик НЕ пропадает.
  //
  // На orientationchange:
  //   1. Удаляем класс keyboard-shown, чтобы джойстик не остался скрытым.
  //   2. Дёргаем resize, чтобы scene.ts пересчитал canvas/CSS2D.
  const vv = window.visualViewport;

  const _keyboardHandler = (): void => {
    if (!vv) return;
    const diff = window.innerHeight - vv.height;
    // > 150px устойчиво отделяет клавиатуру от системных подстроек (toolbar, и т. д.)
    if (diff > 150) {
      appEl.classList.add('keyboard-shown');
    } else {
      appEl.classList.remove('keyboard-shown');
    }
  };

  const _orientationHandler = (): void => {
    // На поворот: класс keyboard-shown гарантированно сбрасывается,
    // канвас/CSS2D пересчитываются ниже в scene.ts через resize.
    appEl.classList.remove('keyboard-shown');
    // Дёрнуть resize через RAF, чтобы visualViewport успел обновиться
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
      _keyboardHandler();
    });
  };

  vv?.addEventListener('resize', _keyboardHandler);
  window.addEventListener('orientationchange', _orientationHandler);
  // screen.orientation в современных WebView сильнее обвязан с реальным поворотом
  const screenOrient = (screen as Screen & { orientation?: { addEventListener?: typeof addEventListener } }).orientation;
  screenOrient?.addEventListener?.('change', _orientationHandler);

  // ── Back logic ────────────────────────────────────────────────────────────
  const handleBack = (): void => {
    vv?.removeEventListener('resize', _keyboardHandler);
    window.removeEventListener('orientationchange', _orientationHandler);
    screenOrient?.removeEventListener?.('change', _orientationHandler);
    appEl.classList.remove('keyboard-shown');
    activeScene?.dispose(); activeScene = null;
    activeChat?.dispose();  activeChat  = null;
    activeMP?.dispose();    activeMP    = null;

    canvas.classList.remove('active');
    joystickZone?.remove();
    backBtn?.remove();
    jumpBtn?.remove();
    shopBtn?.remove();
    chatOverlay?.remove();

    getTwa()?.MainButton.hide();

    if (onBack) {
      onBack();
    } else {
      location.reload();
    }
  };

  backBtn.onclick = handleBack;

  const twa = getTwa();
  if (twa) {
    const bb = (twa as unknown as {
      BackButton?: { show(): void; onClick(fn: () => void): void; hide(): void }
    }).BackButton;
    if (bb) {
      bb.show();
      bb.onClick(handleBack);
    }
  }
}

// ── Чат-оверлей: добавить строку (верхний левый угол, ТЗ §1) ─────────────────

const OVERLAY_MAX_LINES = 4;
const OVERLAY_LINE_TTL  = 7000; // 7 секунд

function addOverlayMessage(container: HTMLElement, nick: string, text: string): void {
  const line = document.createElement('div');
  line.className = 'chat-overlay-line';
  line.innerHTML = `<b>${esc(nick)}</b>: ${esc(text.slice(0, 60))}`;
  container.appendChild(line);

  // Держим не более OVERLAY_MAX_LINES строк
  while (container.children.length > OVERLAY_MAX_LINES) {
    container.removeChild(container.firstChild!);
  }

  // Автоскрытие через 7 секунд
  setTimeout(() => {
    line.classList.add('overlay-line-fade');
    setTimeout(() => line.remove(), 500);
  }, OVERLAY_LINE_TTL);
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
