/**
 * AmveraServerCinema.ts — Кинотеатр «как в реальной жизни»
 *
 * ═══════════════════════════════════════════════════════════════════════════
 *  ПРИНЦИП: ОДНА ЛЕНТА НА ВСЕХ
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Фильм идёт на СЕРВЕРЕ. Клиент — это «зритель в зале», который видит
 *  трансляцию на текущей серверной секунде. Опоздал на 30 минут — увидишь
 *  с 30-й минуты, никаких локальных перемоток. Управлять может ТОЛЬКО админ
 *  через WebSocket. Обычные игроки физически не могут кликнуть по экрану —
 *  все слои iframe защищены pointer-events:none на трёх уровнях.
 *
 *  Серверная модель состояния (см. server/src/ws.ts):
 *    { platform, videoId, isPlaying, baseTime, anchorAt }
 *      currentSec = baseTime + (isPlaying ? (Date.now() - anchorAt)/1000 : 0)
 *
 * ═══════════════════════════════════════════════════════════════════════════
 *  АРХИТЕКТУРА КЛИЕНТА
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Слой 1 — THREE.Mesh (WebGL):
 *    Чёрный экран + синяя рамка + подсветка. Виден с любого расстояния.
 *    Часть 3D-сцены, не зависит от iframe.
 *
 *  Слой 2 — <iframe> overlay (YouTube/Rutube embed):
 *    Прямой embed-URL БЕЗ YouTube IFrame JS API (он ненадёжен в Telegram
 *    WebView, особенно на iOS). Формула:
 *      youtube.com/embed/{ID}?autoplay=1&mute=1&start={sec}&enablejsapi=1
 *      rutube.ru/play/embed/{ID}?autoPlay=1&mute=1&t={sec}
 *    Iframe проецируется на 3D-плоскость через transform: translate+scale
 *    (без layout reflow → не тормозит мультиплеер).
 *
 *  Слой 3 — click-shield (прозрачный div поверх iframe, только YouTube):
 *    Страховка на случай, если какой-то браузер проигнорирует
 *    pointer-events:none на самом iframe.
 *    Для Rutube НЕ создаётся — Rutube требует физический тап по плееру.
 *
 *  Защита от кликов (YouTube):
 *    1. CSS overlay: pointer-events:none  (динамически — только YouTube)
 *    2. Inline iframe: pointer-events:none !important + tabindex=-1
 *    3. click-shield <div> поверх iframe с pointer-events:none
 *
 *  Rutube — интерактивный режим + Cinema Gate:
 *    Rutube в Telegram WebView полностью игнорирует autoPlay=1.
 *    Браузер требует user-gesture для старта воспроизведения.
 *    Решение: при первом приближении к экрану показываем шторку
 *    «🎬 Войти в кинотеатр». Нажатие = user gesture → iframe строится
 *    со звуком с правильной серверной позиции. После первого нажатия
 *    шторка больше не показывается (_cinemaEntered=true).
 *    Повторные заходы в зону: autoPlay+muted=1 (браузер уже «разогрет»
 *    жестом). После загрузки postMessage play/pause работает без rebuild.
 *
 *  Перформанс (раньше ломал мультиплеер):
 *    • transform: translate3d() scale() вместо left/top/width/height
 *      → GPU compositing, без layout reflow
 *    • Обновление стилей только при дельте > POSITION_UPDATE_THRESHOLD_PX
 *    • Frustum-чек раз в 6 кадров (не каждый)
 *    • Деактивация с debounce DEACTIVATE_DEBOUNCE_MS — не дёргаем DOM
 *      при микро-движениях у границы зоны
 *
 *  Звук:
 *    • YouTube: mute=1 (autoplay в TMA), первый тап → unMute postMessage.
 *    • Rutube: Cinema Gate гарантирует user-gesture → iframe со звуком.
 *      Последующие заходы: muted=1 autoplay, тап на плеер включает звук.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 */

import * as THREE from 'three';
import {
  PLATFORM,
  VIDEO_ID,
  DURATION_SECONDS,
  SCREEN_POSITION,
  SCREEN_ROTATION_Y,
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  SERVER_TIME_URL,
  UNLOAD_DISTANCE,
  RESYNC_THROTTLE_MS,
  POSITION_UPDATE_THRESHOLD_PX,
  DEACTIVATE_DEBOUNCE_MS,
  VISIBILITY_CHECK_EVERY_FRAMES,
} from './cinemaConfig';

// ─────────────────────────────────────────────────────────────────────────────
//  Типы
// ─────────────────────────────────────────────────────────────────────────────

interface ServerTimeResponse { ts: number }

/** State кинотеатра, который сервер шлёт всем игрокам через WS. */
export interface CinemaState {
  platform:  'youtube' | 'rutube';
  videoId:   string;
  isPlaying: boolean;
  /** Позиция в видео (сек) на момент anchorAt */
  baseTime:  number;
  /** Серверное Date.now() (мс) — точка отсчёта */
  anchorAt:  number;
  /** Длительность фильма (сек). 0 — автоцикл отключён. */
  duration:  number;
  updatedBy: number;
  updatedAt: number;
}

/** Сообщения, которые админ-панель шлёт через WS. */
export type CinemaControlMsg =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'seek';      sec: number }
  | { action: 'set_video'; platform: 'youtube' | 'rutube'; videoId: string;
      /** Длительность нового фильма в секундах (0 = без автоцикла) */
      duration?: number };

/**
 * API мультиплеера для синхронизации.
 * Если не передан — кинотеатр работает в legacy-режиме (по серверному времени).
 */
export interface CinemaMultiplayerApi {
  /** Является ли текущий игрок админом кинотеатра */
  isAdmin: () => boolean;
  /** Отправить команду серверу (никаких побочных эффектов локально — ждём cinema_state в ответ) */
  sendControl: (msg: CinemaControlMsg) => void;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Константы
// ─────────────────────────────────────────────────────────────────────────────

/** Расстояние, при котором iframe появляется поверх экрана (метры) */
const CINEMA_CLOSE_DIST = UNLOAD_DISTANCE;

/** Минимальный размер iframe в пикселях — чтобы видео оставалось видимым издалека */
const MIN_OVERLAY_SIZE_PX = 24;

/** Цвета в стиле TON */
const COL_SCREEN = 0x000000;
const COL_BORDER = 0x0098EA;
const COL_GLOW   = 0x00c6ff;

/** «Базовый» размер iframe в CSS-пикселях. Реальные размеры достигаются
 *  через CSS transform: scale() от этого базиса — это ключ к перформансу,
 *  так как scale не вызывает layout reflow. */
const IFRAME_BASE_W = 640;
const IFRAME_BASE_H = 360;

// ─────────────────────────────────────────────────────────────────────────────
//  Класс
// ─────────────────────────────────────────────────────────────────────────────

export class AmveraServerCinema {

  // ── Three.js ───────────────────────────────────────────────────────────────
  private readonly _scene:  THREE.Scene;
  private readonly _camera: THREE.PerspectiveCamera;

  private _screenMesh:  THREE.Mesh | null = null;
  private _borderMesh:  THREE.Mesh | null = null;
  private _screenLight: THREE.PointLight | null = null;

  // ── Overlay ───────────────────────────────────────────────────────────────
  /** Корневой div с iframe, крепится к #app. pointer-events: none. */
  private _overlay:  HTMLDivElement  | null = null;
  /** Текущий <iframe> YouTube/Rutube */
  private _iframe:   HTMLIFrameElement | null = null;
  /** Прозрачный div поверх iframe — страховка от кликов (только YouTube) */
  private _clickShield: HTMLDivElement | null = null;
  /** Плавающая кнопка «🔊 Включить звук». Живёт ОТДЕЛЬНО от overlay,
   *  чтобы pointer-events: none на overlay её не задело. */
  private _unmuteBtn: HTMLButtonElement | null = null;
  private _unmuted = false;

  /**
   * «Вход в кинотеатр» — показывается ОДИН РАЗ за сессию при первом
   * приближении к экрану. Нажатие = user gesture → iframe строится сразу
   * со звуком и правильной серверной позицией.
   *
   * После нажатия (_cinemaEntered=true) шторка никогда не показывается
   * снова — при повторном входе в зону iframe просто пересоздаётся.
   */
  private _cinemaGate:    HTMLDivElement | null = null;
  private _cinemaEntered = false; // true после первого нажатия «Войти»

  /** Кешированные значения transform для дельта-проверки */
  private _lastTx = 0;
  private _lastTy = 0;
  private _lastSx = 0;
  private _lastSy = 0;
  private _lastVisible: boolean | null = null;

  // ── Серверное время ───────────────────────────────────────────────────────
  private _serverOffset  = 0;
  private _lastResyncAt  = 0;

  // ── Состояние ─────────────────────────────────────────────────────────────
  private _initialized = false;
  private _active      = false;
  /** Таймер debounce для _deactivate */
  private _deactivateTimer: ReturnType<typeof setTimeout> | null = null;
  /** Счётчик кадров для frustum-чека */
  private _frameCounter = 0;
  /**
   * Таймер автоцикла для Rutube.
   *
   * Rutube iframe НЕ умеет loop — когда видео заканчивается, он просто
   * зависает на финальном кадре. Таймер ставится на оставшиеся секунды
   * до конца фильма (+3с буфер). Когда срабатывает — пересоздаём iframe:
   * к этому моменту сервер уже сбросил baseTime=0 через автоцикл
   * и прислал cinema_state. Итог: все видят начало следующего сеанса.
   *
   * Для YouTube не нужен (loop=1&playlist=ID обрабатывается нативно).
   */
  private _loopTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Мультиплеер / серверный state ─────────────────────────────────────────
  private _mp:    CinemaMultiplayerApi | null = null;
  private _state: CinemaState          | null = null;
  /** Контейнер админ-панели (создаётся лениво при первой активации) */
  private _adminPanel: HTMLDivElement | null = null;
  private _lastAdminTick = 0;

  // ── Кеш / утилиты ────────────────────────────────────────────────────────
  private readonly _screenVec = new THREE.Vector3(
    SCREEN_POSITION.x, SCREEN_POSITION.y, SCREEN_POSITION.z,
  );
  private readonly _projVec  = new THREE.Vector3();
  /** 4 угла экрана в локальных координатах, переиспользуем каждый кадр */
  private readonly _cornerLocal: THREE.Vector3[] = [
    new THREE.Vector3(-SCREEN_WIDTH / 2,  SCREEN_HEIGHT / 2, 0), // TL
    new THREE.Vector3( SCREEN_WIDTH / 2,  SCREEN_HEIGHT / 2, 0), // TR
    new THREE.Vector3( SCREEN_WIDTH / 2, -SCREEN_HEIGHT / 2, 0), // BR
    new THREE.Vector3(-SCREEN_WIDTH / 2, -SCREEN_HEIGHT / 2, 0), // BL
  ];
  /** Нормаль к плоскости экрана в мировых координатах (вычисляется в init) */
  private readonly _screenNormal = new THREE.Vector3();
  /** Ось Y для applyAxisAngle — кешируем, чтобы не создавать каждый кадр */
  private readonly _axisY = new THREE.Vector3(0, 1, 0);
  /** Временный вектор для вычислений каждый кадр */
  private readonly _tmpVec = new THREE.Vector3();
  private          _lastDistLog = 0;

  private readonly _onFirstInteraction: () => void;
  private readonly _onResize: () => void;

  // ─────────────────────────────────────────────────────────────────────────
  //  constructor
  // ─────────────────────────────────────────────────────────────────────────

  constructor(
    scene:      THREE.Scene,
    camera:     THREE.PerspectiveCamera,
    appElement: HTMLElement,
    /** Опционально: API мультиплеера. Если задан — синхронизируемся по state. */
    mp?:        CinemaMultiplayerApi,
  ) {
    this._scene  = scene;
    this._camera = camera;
    this._mp     = mp ?? null;

    // 1. Немедленно ставим WebGL-экран в сцену (виден без YouTube)
    this._buildWebGLScreen();

    // 2. Считаем нормаль экрана (для проверки видимости спереди/сзади).
    //    Plane по умолчанию смотрит в +Z, поворачиваем по SCREEN_ROTATION_Y.
    this._screenNormal.set(0, 0, 1)
      .applyAxisAngle(this._axisY, SCREEN_ROTATION_Y)
      .normalize();

    // 3. Создаём скрытый overlay-контейнер (pointer-events: none)
    this._overlay = this._buildOverlayContainer(appElement);

    // 4. Разблокировка звука при первом касании в любом месте страницы.
    //    Capture-режим: ловим тап ДО того, как его обработает джойстик/canvas.
    //    Passive: не блокируем скролл (и так touch-action:none на canvas).
    this._onFirstInteraction = () => this._handleUnmute();
    window.addEventListener('touchstart', this._onFirstInteraction, { capture: true, passive: true });
    window.addEventListener('pointerdown', this._onFirstInteraction, { capture: true, passive: true });
    window.addEventListener('mousedown',   this._onFirstInteraction, { capture: true });

    // 5. Ресайз — фактический размер пересчитывается каждый кадр в _updateOverlayPos
    this._onResize = () => { this._invalidateLastTransform(); };
    window.addEventListener('resize', this._onResize, { passive: true });

    console.log('[Cinema] 🎬 конструктор завершён, ожидание init()');
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  applyCinemaState() — публичный API, вызывается из мультиплеера
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Применяет state, полученный от сервера через WS.
   * • Если игрок сейчас в зоне экрана — обновляем воспроизведение.
   * • Если нет — просто запоминаем (применится при следующем _activate).
   *
   * Серверный state — единственный источник истины. Никаких локальных
   * перемоток клиент не делает — он только «смотрит» что говорит сервер.
   *
   * AUTOPLAY STRATEGY
   * ─────────────────
   * Браузеры (Chrome, WebKit/Telegram WebView) блокируют autoplay если:
   *   1. Видео немьютировано (mute=0) И нет прямого пользовательского жеста.
   *   2. Rebuild iframe происходит в WS-callback — это НЕ считается жестом.
   *
   * Решение:
   *   • YouTube: при play/pause шлём postMessage playVideo/pauseVideo
   *     в существующий iframe — не пересоздаём его вообще.
   *     Нет rebuild → нет проблемы с autoplay.
   *   • Rutube: нет JS API → вынуждены rebuild, но всегда с muted=true
   *     (autoplay muted-видео разрешён всегда; звук восстанавливается
   *     через кнопку unmute, которая появляется обратно).
   *   • Смена видео или seek с большим delta → полный rebuild в любом случае.
   */
  applyCinemaState(state: CinemaState): void {
    const prev = this._state;
    this._state = state;
    console.log('[Cinema] ⬇️ state получен:', {
      platform:  state.platform,
      videoId:   state.videoId,
      isPlaying: state.isPlaying,
      sec:       Math.floor(this._calcTargetSec()),
    });

    if (!this._active) return;

    // Если шторка «Войти» открыта — обновляем в ней время фильма и ждём тапа.
    // iframe ещё нет, строить его пока не нужно — игрок сам войдёт.
    if (this._cinemaGate && !this._cinemaEntered) {
      const statusEl = this._cinemaGate.querySelector<HTMLDivElement>('[data-role="status"]');
      if (statusEl) {
        const s   = Math.floor(this._calcTargetSec());
        const dur = (state.duration ?? DURATION_SECONDS) || DURATION_SECONDS;
        statusEl.innerHTML = state.isPlaying
          ? `▶ Фильм идёт &nbsp;·&nbsp; ${AmveraServerCinema._formatSec(s)} / ${AmveraServerCinema._formatSec(dur)}`
          : `⏸ Пауза &nbsp;·&nbsp; ${AmveraServerCinema._formatSec(s)} / ${AmveraServerCinema._formatSec(dur)}`;
      }
      return;
    }

    const sameVideo = prev
      ? (prev.videoId === state.videoId && prev.platform === state.platform)
      : false;

    // ── Для одного и того же видео пробуем управлять через postMessage ──
    if (sameVideo && this._iframe?.contentWindow) {
      const prevPlaying = prev?.isPlaying ?? false;
      const nowPlaying  = state.isPlaying;

      // Смотрим, насколько «уехала» позиция относительно ожидаемой
      const expectedSec = prev
        ? (prev.isPlaying
            ? prev.baseTime + (Date.now() - prev.anchorAt) / 1000
            : prev.baseTime)
        : 0;
      const targetSec   = this._calcTargetSec();
      const seekDelta   = Math.abs(targetSec - expectedSec);

      // Если только play/pause без крупного seek — управляем без rebuild
      if (seekDelta < 5) {
        if (state.platform === 'youtube') {
          // YouTube: postMessage play/pause/seekTo (enablejsapi=1)
          try {
            const win = this._iframe.contentWindow;
            if (seekDelta > 1) {
              win.postMessage(
                JSON.stringify({ event: 'command', func: 'seekTo',
                                  args: [Math.floor(targetSec), true] }), '*',
              );
            }
            if (nowPlaying && !prevPlaying) {
              win.postMessage(
                JSON.stringify({ event: 'command', func: 'playVideo', args: '' }), '*',
              );
              if (this._unmuted) {
                win.postMessage(
                  JSON.stringify({ event: 'command', func: 'unMute', args: '' }), '*',
                );
              }
            } else if (!nowPlaying && prevPlaying) {
              win.postMessage(
                JSON.stringify({ event: 'command', func: 'pauseVideo', args: '' }), '*',
              );
            }
            // Успешно управились через postMessage — rebuild не нужен
            this._updateAdminPanelFromState();
            return;
          } catch (err) {
            console.warn('[Cinema] postMessage не удался, fallback rebuild:', err);
          }
        }

        // Rutube: пробуем postMessage play/pause API.
        // Если пользователь уже нажал ▶ (первый запуск), postMessage работает.
        // Если нет — ничего страшного: видео и так не играло, пользователь
        // нажмёт ▶ сам. Rebuild делаем только при СМЕНЕ состояния play/pause.
        if (nowPlaying !== prevPlaying) {
          if (this._iframe?.contentWindow) {
            try {
              const win = this._iframe.contentWindow;
              if (nowPlaying) {
                // Rutube postMessage play — оба формата (строка и объект)
                win.postMessage(JSON.stringify({ type: 'player:play', data: {} }), '*');
                win.postMessage({ type: 'player:play', data: {} }, '*');
                console.log('[Cinema] ▶ Rutube postMessage play');
              } else {
                win.postMessage(JSON.stringify({ type: 'player:pause', data: {} }), '*');
                win.postMessage({ type: 'player:pause', data: {} }, '*');
                console.log('[Cinema] ⏸ Rutube postMessage pause');
              }
              this._updateAdminPanelFromState();
              return;
            } catch (err) {
              console.warn('[Cinema] Rutube postMessage не удался, fallback rebuild:', err);
            }
          }
          // postMessage не удался → rebuild
          this._rebuildIframeFromStateSafe();
          this._updateAdminPanelFromState();
          return;
        }

        // Состояние не изменилось — только обновляем UI
        this._updateAdminPanelFromState();
        return;
      }
    }

    // ── Полный rebuild: смена видео, крупный seek, или первая загрузка ──
    this._rebuildIframeFromState();
    this._updateAdminPanelFromState();
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  init() — вызывать один раз асинхронно
  // ─────────────────────────────────────────────────────────────────────────

  async init(): Promise<void> {
    if (this._initialized) return;
    this._initialized = true;
    console.log('[Cinema] 🎬 init — экран:', SCREEN_POSITION);

    // Получаем серверное время (offset для синхронизации часов клиента)
    try {
      await this._fetchAndCalcOffset();
      console.log(`[Cinema] ✅ offset=${this._serverOffset}мс, старт с ${this._calcTargetSec().toFixed(1)}с`);
    } catch (err) {
      console.warn('[Cinema] ⚠️ /api/time недоступен, старт с 0с:', err);
    }
    // iframe создаётся лениво: только когда игрок подойдёт (_activate)
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  update() — каждый кадр
  // ─────────────────────────────────────────────────────────────────────────

  update(playerPos: THREE.Vector3): void {
    const dist = playerPos.distanceTo(this._screenVec);
    const now  = Date.now();

    // Лог дистанции раз в 3с
    if (now - this._lastDistLog > 3000) {
      this._lastDistLog = now;
      console.log(`[Cinema] 📍 dist=${dist.toFixed(0)}м / ${CINEMA_CLOSE_DIST}м, active=${this._active}`);
    }

    // ── Активация / деактивация с debounce ──
    if (dist <= CINEMA_CLOSE_DIST) {
      // Игрок в зоне → отменяем debounce-таймер, активируем если ещё не
      if (this._deactivateTimer) {
        clearTimeout(this._deactivateTimer);
        this._deactivateTimer = null;
      }
      if (!this._active) this._activate();
    } else {
      // Игрок вышел → запускаем debounce-таймер на деактивацию
      if (this._active && !this._deactivateTimer) {
        this._deactivateTimer = setTimeout(() => {
          this._deactivateTimer = null;
          this._deactivate();
        }, DEACTIVATE_DEBOUNCE_MS);
      }
    }

    // ── Позиционирование оверлея (только если активны) ──
    if (this._active && this._overlay) {
      this._frameCounter++;
      // Frustum-чек делаем реже, transform — каждый кадр (он дешёвый)
      this._updateOverlayTransform();
    }

    // ── Админ-панель: обновляем slider/таймер раз в 500мс ──
    if (this._active && this._adminPanel && now - this._lastAdminTick > 500) {
      this._lastAdminTick = now;
      this._updateAdminPanelFromState();
    }

    // ── Мягкое пульсирование подсветки экрана ──
    if (this._screenLight) {
      this._screenLight.intensity = 2.5 + Math.sin(now * 0.002) * 0.5;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  dispose()
  // ─────────────────────────────────────────────────────────────────────────

  dispose(): void {
    window.removeEventListener('touchstart',  this._onFirstInteraction, true);
    window.removeEventListener('pointerdown', this._onFirstInteraction, true);
    window.removeEventListener('mousedown',   this._onFirstInteraction, true);
    window.removeEventListener('resize',      this._onResize);
    if (this._deactivateTimer) {
      clearTimeout(this._deactivateTimer);
      this._deactivateTimer = null;
    }
    this._destroyIframe();
    this._destroyCinemaGate();
    this._overlay?.remove();
    this._overlay = null;
    this._unmuteBtn?.remove();
    this._unmuteBtn = null;
    this._adminPanel?.remove();
    this._adminPanel = null;
    if (this._screenMesh)  { this._scene.remove(this._screenMesh);  }
    if (this._borderMesh)  { this._scene.remove(this._borderMesh);  }
    if (this._screenLight) { this._scene.remove(this._screenLight); }
    console.log('[Cinema] 🛑 dispose() завершён');
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  WebGL-экран
  // ─────────────────────────────────────────────────────────────────────────

  private _buildWebGLScreen(): void {
    const p  = this._screenVec.clone();
    const ry = SCREEN_ROTATION_Y;

    // Рамка (чуть крупнее, добавляется первой → рисуется «за» экраном)
    this._borderMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(SCREEN_WIDTH + 0.6, SCREEN_HEIGHT + 0.6),
      new THREE.MeshBasicMaterial({ color: COL_BORDER, side: THREE.DoubleSide }),
    );
    this._borderMesh.position.copy(p);
    this._borderMesh.rotation.y = ry;
    // сдвиг на 2см "назад" чтобы не z-fight с экраном
    this._borderMesh.position.x -= Math.sin(ry) * 0.02;
    this._borderMesh.position.z -= Math.cos(ry) * 0.02;
    this._scene.add(this._borderMesh);

    // Чёрный экран
    this._screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT),
      new THREE.MeshBasicMaterial({ color: COL_SCREEN, side: THREE.DoubleSide }),
    );
    this._screenMesh.position.copy(p);
    this._screenMesh.rotation.y = ry;
    this._scene.add(this._screenMesh);

    // Атмосферный свет перед экраном
    this._screenLight = new THREE.PointLight(COL_GLOW, 3, 30);
    this._screenLight.position.set(
      p.x + Math.sin(ry) * 2,
      p.y,
      p.z + Math.cos(ry) * 2,
    );
    this._scene.add(this._screenLight);

    console.log('[Cinema] 🖥️ WebGL-экран добавлен в сцену');
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Overlay-контейнер (полностью прозрачен для кликов)
  // ─────────────────────────────────────────────────────────────────────────

  private _buildOverlayContainer(appEl: HTMLElement): HTMLDivElement {
    const el = document.createElement('div');
    el.id = 'cinema-overlay';
    // Размер всегда IFRAME_BASE_W × IFRAME_BASE_H. Реальные размер и позиция
    // задаются через CSS transform — это GPU-ускоренно и не вызывает reflow.
    // pointer-events:none — главный фикс мультиплеера.
    el.style.cssText = `
      position: fixed;
      left: 0;
      top: 0;
      width: ${IFRAME_BASE_W}px;
      height: ${IFRAME_BASE_H}px;
      transform-origin: 0 0;
      transform: translate3d(-9999px, -9999px, 0);
      z-index: 20;
      pointer-events: none !important;
      border: 2px solid #0098EA;
      border-radius: 6px;
      box-shadow: 0 0 24px rgba(0,152,234,.7), 0 0 60px rgba(0,152,234,.25);
      overflow: hidden;
      background: #000;
      will-change: transform;
      box-sizing: border-box;
      -webkit-user-select: none;
      user-select: none;
      -webkit-touch-callout: none;
    `;
    el.setAttribute('aria-hidden', 'true');
    appEl.appendChild(el);
    return el;
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Универсальный embed URL (Rutube / YouTube)
  // ─────────────────────────────────────────────────────────────────────────

  /** Текущая платформа/ID берутся из state если есть, иначе из конфига */
  private _currentPlatform(): 'youtube' | 'rutube' {
    return this._state?.platform ?? PLATFORM;
  }
  private _currentVideoId(): string {
    return this._state?.videoId ?? VIDEO_ID;
  }

  /**
   * Строит embed-URL в зависимости от платформы.
   *
   * YouTube: enablejsapi=1 позволяет потом слать postMessage(unMute)
   *          без пересоздания iframe.
   * Rutube : нет JS API → unmute через пересоздание iframe.
   */
  private _buildEmbedUrl(startSec: number, muted: boolean, playing: boolean): string {
    const t        = Math.max(0, Math.floor(startSec));
    const platform = this._currentPlatform();
    const videoId  = this._currentVideoId();

    if (platform === 'rutube') {
      // ВАЖНО: параметр muted (не mute!) — стандартное имя для Rutube.
      // Если использовать 'mute', Rutube его игнорирует → видео не замьючено →
      // autoPlay=1 блокируется политикой браузера → видео не стартует.
      const p = new URLSearchParams({
        autoPlay:  playing ? '1' : '0',
        muted:     muted ? '1' : '0',
        t:         String(t),
        skinColor: '0098EA',
      });
      return `https://rutube.ru/play/embed/${videoId}?${p}`;
    }

    // YouTube
    const p = new URLSearchParams({
      autoplay:       playing ? '1' : '0',
      mute:           muted ? '1' : '0',
      loop:           '1',
      playlist:       videoId,
      start:          String(t),
      controls:       '0',           // ← скрываем нативные контролы YouTube
      rel:            '0',
      playsinline:    '1',
      modestbranding: '1',
      enablejsapi:    '1',
      origin:         window.location.origin,
      disablekb:      '1',           // ← блокируем клавиатурное управление
      iv_load_policy: '3',           // ← без всплывающих аннотаций
      fs:             '0',           // ← без кнопки fullscreen
    });
    return `https://www.youtube.com/embed/${videoId}?${p}`;
  }

  /**
   * Создаёт <iframe> с embed URL.
   *
   * Для Rutube: pointer-events: auto — пользователь должен нажать ▶ в плеере
   *   сам (Rutube игнорирует autoPlay в Telegram WebView; браузер требует
   *   user-gesture для начала воспроизведения). Click-shield не добавляем.
   *
   * Для YouTube: pointer-events: none + click-shield (autoplay работает через
   *   mute=1, контролы отключены, пользователям управлять нельзя).
   *
   * @param forceMuted — передать true чтобы принудительно стартовать
   *   с mute=1 (необходимо когда rebuild происходит вне жеста пользователя
   *   и нужен autoplay — иначе браузер заблокирует воспроизведение).
   */
  private _buildIframe(targetSec: number, playing: boolean, forceMuted = false): void {
    if (!this._overlay) return;
    this._destroyIframe();

    const platform = this._currentPlatform();
    const isRutube = platform === 'rutube';

    // Итоговый mute: форсируем если передан forceMuted, иначе берём из состояния пользователя
    const useMuted = forceMuted || !this._unmuted;
    // Если форсировали muted и пользователь хотел звук — для YouTube auto-unMute через postMessage
    const showUnmuteAfter = forceMuted && this._unmuted;

    // ── ВАЖНО: overlay всегда pointer-events: none ───────────────────────
    // Это не мешает iframe с pointer-events: auto получать тапы (CSS-спека:
    // pointer-events:none на родителе не блокирует детей с auto).
    // Зато игровые контролы (джойстик и кнопки) работают без помех —
    // прикосновения к «рамке» overlay проходят насквозь к canvas.
    // (overlay.style.pointerEvents уже 'none' из _buildOverlayContainer)

    // ── 1. Сам iframe ────────────────────────────────────────────────────
    const iframe = document.createElement('iframe');
    iframe.src = this._buildEmbedUrl(targetSec, /* muted= */ useMuted, /* playing= */ playing);
    iframe.width  = String(IFRAME_BASE_W);
    iframe.height = String(IFRAME_BASE_H);
    // Rutube: pointer-events auto — нужен тап для запуска
    // YouTube: pointer-events none — autoplay muted, контролы отключены
    iframe.style.cssText = `
      position: absolute;
      left: 0;
      top: 0;
      width: ${IFRAME_BASE_W}px;
      height: ${IFRAME_BASE_H}px;
      border: none;
      display: block;
      pointer-events: ${isRutube ? 'auto' : 'none !important'};
      -webkit-user-select: none;
      user-select: none;
    `;
    // allow без 'fullscreen' и без allowfullscreen — игрокам не нужен fs
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
    iframe.setAttribute('tabindex',    '-1');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('scrolling',   'no');
    this._iframe = iframe;
    this._overlay.appendChild(iframe);

    // ── Rutube: postMessage play после загрузки (belt-and-suspenders) ────
    // Если autoPlay=1&muted=1 не сработал сам (Telegram WebView строгий),
    // пробуем послать команду play через postMessage сразу после загрузки.
    // В большинстве браузеров это работает если страница уже получила
    // хоть один user-gesture (логин, нажатие кнопки до входа в игру).
    if (isRutube && playing) {
      const capturedIframe = iframe;
      const tryPostPlay = (): void => {
        if (this._iframe !== capturedIframe || !this._active) return;
        try {
          capturedIframe.contentWindow?.postMessage(
            JSON.stringify({ type: 'player:play', data: {} }), '*',
          );
          capturedIframe.contentWindow?.postMessage(
            { type: 'player:play', data: {} }, '*',
          );
        } catch { /* ignore */ }
      };
      iframe.addEventListener('load', () => {
        // Попытка #1 через 600мс (плеер инициализируется)
        setTimeout(tryPostPlay, 600);
        // Попытка #2 через 1.5с (страховка)
        setTimeout(tryPostPlay, 1500);
      }, { once: true });
    }

    // ── 2. Click-shield — только для YouTube ─────────────────────────────
    // Для Rutube не нужен и вреден: он мог бы заблокировать тап по плееру.
    if (!isRutube) {
      const shield = document.createElement('div');
      shield.className = 'cinema-click-shield';
      shield.style.cssText = `
        position: absolute;
        inset: 0;
        pointer-events: none !important;
        background: transparent;
        z-index: 1;
      `;
      shield.setAttribute('aria-hidden', 'true');
      this._clickShield = shield;
      this._overlay.appendChild(shield);
    }

    // ── 3. YouTube forceMuted: авто-unMute через postMessage ──────────────
    // (кнопка «Включить звук» удалена — Rutube теперь интерактивен,
    //  YouTube восстанавливает звук автоматически через postMessage)
    if (showUnmuteAfter && platform === 'youtube') {
      const targetIframe = iframe;
      const tryUnmute = (): void => {
        try {
          targetIframe.contentWindow?.postMessage(
            JSON.stringify({ event: 'command', func: 'unMute',    args: '' }), '*',
          );
          targetIframe.contentWindow?.postMessage(
            JSON.stringify({ event: 'command', func: 'playVideo', args: '' }), '*',
          );
          console.log('[Cinema] 🔊 YouTube авто-unMute после forceMuted rebuild');
        } catch { /* ignore */ }
      };
      setTimeout(tryUnmute, 1500);
      setTimeout(tryUnmute, 3000);
    }

    // ── 4. Автоцикл для Rutube ─────────────────────────────────────────────
    // YouTube обрабатывает loop нативно. Rutube — нет.
    this._clearLoopTimer();
    if (this._currentPlatform() === 'rutube' && playing && DURATION_SECONDS > 0) {
      const remaining = DURATION_SECONDS - Math.max(0, targetSec);
      if (remaining > 0) {
        // +3000мс — небольшой буфер: к этому моменту сервер должен уже
        // прислать cinema_state с baseTime=0. _rebuildIframeFromState() заберёт
        // актуальную позицию из this._state (= начало нового сеанса).
        const delayMs = remaining * 1000 + 3_000;
        this._loopTimer = setTimeout(() => {
          this._loopTimer = null;
          if (this._active) {
            console.log('[Cinema] 🔄 Rutube loop: пересоздаём iframe (конец фильма)');
            this._rebuildIframeFromState();
          }
        }, delayMs);
        console.log(`[Cinema] ⏱ Rutube loop-таймер: ${(delayMs / 1000).toFixed(0)}с до перезапуска`);
      }
    }

    console.log(`[Cinema] 📺 ${this._currentPlatform()} iframe создан, start=${Math.floor(targetSec)}с, playing=${playing}, muted=${!this._unmuted}`);
  }

  /** Сбрасывает loop-таймер (Rutube). Вызывать при destroy/deactivate/новом build. */
  private _clearLoopTimer(): void {
    if (this._loopTimer) {
      clearTimeout(this._loopTimer);
      this._loopTimer = null;
    }
  }

  /**
   * Пересоздаёт iframe из текущего this._state.
   * Вызывается при смене видео, крупном seek и первой активации.
   *
   * forceMuted:
   *  • Пользователь уже дал жест (_unmuted=true) → forceMuted=false → звук.
   *  • Пользователь ещё не тапал → forceMuted=true → autoplay muted работает
   *    без user-gesture (muted=1 разрешён браузером).
   */
  private _rebuildIframeFromState(): void {
    const sec     = this._calcTargetSec();
    const playing = this._state ? this._state.isPlaying : true;
    const force   = playing && !this._unmuted; // muted только если не было жеста
    this._buildIframe(sec, playing, /* forceMuted= */ force);
  }

  /**
   * «Безопасный» rebuild для play/pause переходов Rutube.
   *
   * forceMuted: если пользователь УЖЕ дал жест (_unmuted=true) → можно со звуком.
   * Если не дал → форсируем muted чтобы autoplay (muted=1) хотя бы стартовал.
   */
  private _rebuildIframeFromStateSafe(): void {
    const sec      = this._calcTargetSec();
    const playing  = this._state ? this._state.isPlaying : true;
    // Если пользователь уже взаимодействовал → не форсируем muted (даём звук).
    // Если нет → форсируем muted=true чтобы autoplay политика не заблокировала.
    const force    = playing && !this._unmuted;
    this._buildIframe(sec, playing, /* forceMuted= */ force);
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  «Вход в кинотеатр» — один раз за сессию
  //
  //  Почему нужен: Rutube (и любое видео) в Telegram WebView требует
  //  явного касания пользователя прежде чем начать воспроизведение.
  //  Без этого autoPlay=1 просто игнорируется браузером.
  //
  //  Решение: показываем красивую шторку «🎬 Войти в кинотеатр».
  //  При нажатии мы НАХОДИМСЯ в user-gesture контексте → строим iframe
  //  с forceMuted=false → видео стартует со звуком с правильной позиции.
  //
  //  После первого нажатия (_cinemaEntered=true) шторка больше не
  //  показывается — повторные входы в зону используют autoPlay+muted
  //  (уже без жеста, но к этому моменту браузер достаточно «разогрет»
  //  предыдущим взаимодействием).
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Показывает шторку «Войти в кинотеатр».
   * Вызывается из _activate() если _cinemaEntered===false.
   */
  private _showCinemaGate(): void {
    if (this._cinemaGate) return;

    const playing  = this._state?.isPlaying ?? true;
    const sec      = this._calcTargetSec();
    const duration = (this._state?.duration ?? DURATION_SECONDS) || DURATION_SECONDS;
    const secStr   = AmveraServerCinema._formatSec(Math.floor(sec));
    const durStr   = AmveraServerCinema._formatSec(duration);

    // ── Оверлей-фон ─────────────────────────────────────────────────────
    const gate = document.createElement('div');
    gate.id = 'cinema-gate';
    gate.style.cssText = `
      position: fixed; inset: 0;
      background: rgba(0,0,0,0.82);
      display: flex; align-items: center; justify-content: center;
      z-index: 25;
      pointer-events: auto;
      -webkit-backdrop-filter: blur(4px);
      backdrop-filter: blur(4px);
    `;

    // ── Карточка ─────────────────────────────────────────────────────────
    const card = document.createElement('div');
    card.style.cssText = `
      background: rgba(8,18,38,0.97);
      border: 1px solid #0098EA;
      border-radius: 20px;
      padding: 32px 40px;
      display: flex; flex-direction: column; align-items: center; gap: 14px;
      box-shadow: 0 0 60px rgba(0,152,234,0.35), 0 8px 32px rgba(0,0,0,0.7);
      max-width: 88vw;
      font-family: -apple-system, system-ui, sans-serif;
    `;

    // иконка
    const icon = document.createElement('div');
    icon.textContent = '🎬';
    icon.style.cssText = 'font-size: 52px; line-height: 1;';

    // заголовок
    const title = document.createElement('div');
    title.textContent = 'Кинотеатр';
    title.style.cssText = `
      color: #fff; font-size: 22px; font-weight: 700; letter-spacing: 0.3px;
    `;

    // статус фильма
    const status = document.createElement('div');
    status.setAttribute('data-role', 'status');
    status.style.cssText = `
      color: rgba(255,255,255,0.6); font-size: 13px; text-align: center;
      line-height: 1.5;
    `;
    if (playing) {
      status.innerHTML = `▶ Фильм идёт &nbsp;·&nbsp; ${secStr} / ${durStr}`;
    } else {
      status.innerHTML = `⏸ Пауза &nbsp;·&nbsp; ${secStr} / ${durStr}`;
    }

    // кнопка входа
    const btn = document.createElement('button');
    btn.textContent = playing ? '▶  Войти и смотреть' : '▶  Войти';
    btn.style.cssText = `
      margin-top: 6px;
      background: linear-gradient(135deg, #0098EA 0%, #00c6ff 100%);
      color: #fff; border: none; border-radius: 40px;
      padding: 14px 40px; font-size: 17px; font-weight: 700;
      cursor: pointer; pointer-events: auto;
      touch-action: manipulation;
      box-shadow: 0 4px 20px rgba(0,152,234,0.55);
      letter-spacing: 0.3px;
      transition: opacity 0.15s;
    `;

    // При нажатии: enter cinema with user gesture
    // Защита от двойного срабатывания: на мобильных оба touchend и click
    // могут прийти для одного тапа. _cinemaGate уже null после первого вызова.
    const enter = (e: Event): void => {
      e.stopPropagation();
      if (!this._cinemaGate) return; // двойной тап / touchend + click
      this._destroyCinemaGate();
      this._cinemaEntered = true;
      this._unmuted       = true; // user gesture → разрешаем звук
      this._removeInteractionListeners();
      if (this._active) {
        // Строим iframe прямо здесь — мы в user-gesture контексте
        const nowSec    = this._calcTargetSec();
        const nowPlay   = this._state?.isPlaying ?? true;
        this._buildIframe(nowSec, nowPlay, /* forceMuted= */ false);
        this._updateOverlayTransform();
      }
    };

    btn.addEventListener('click',    enter, { once: true });
    btn.addEventListener('touchend', enter, { once: true });

    card.append(icon, title, status, btn);
    gate.appendChild(card);
    document.body.appendChild(gate);
    this._cinemaGate = gate;
  }

  private _destroyCinemaGate(): void {
    if (this._cinemaGate) {
      this._cinemaGate.remove();
      this._cinemaGate = null;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Кнопка «🔊 Включить звук» — живёт ВНЕ overlay
  // ─────────────────────────────────────────────────────────────────────────

  private _buildUnmuteButton(): void {
    if (this._unmuted || this._unmuteBtn) return;
    const btn = document.createElement('button');
    btn.id = 'cinema-unmute-floating';
    btn.textContent = '🔊 Включить звук';
    btn.style.cssText = `
      position: fixed;
      left: 50%;
      top: 64px;
      transform: translateX(-50%);
      background: rgba(0,152,234,.95);
      color: #fff;
      border: none;
      border-radius: 22px;
      padding: 10px 20px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      z-index: 50;
      pointer-events: auto !important;
      font-family: -apple-system, system-ui, sans-serif;
      box-shadow: 0 2px 12px rgba(0,0,0,.45);
      touch-action: manipulation;
    `;
    btn.addEventListener('click',      () => this._handleUnmute(), { once: true });
    btn.addEventListener('touchstart', () => this._handleUnmute(), { once: true, passive: true });
    document.body.appendChild(btn);
    this._unmuteBtn = btn;
  }

  /**
   * Вызывается при первом касании пользователя (window capture).
   *
   * YouTube: postMessage unMute — мгновенно, без пересоздания iframe.
   *
   * Rutube: НЕ пересоздаём iframe. Причина:
   *   • window touchstart (capture) срабатывает ДО того, как тач доходит до
   *     iframe. Если здесь уничтожить iframe, тап пользователя падает в пустоту
   *     → он вынужден нажимать дважды.
   *   • Rutube сам обрабатывает звук при нажатии ▶ (user-gesture в iframe).
   *   • Следующий rebuild (seek, смена видео) будет с muted=false т.к.
   *     _unmuted=true → useMuted = forceMuted || !true = forceMuted || false.
   *     При forceMuted=false (rebuild по жесту) → звук. При forceMuted=true
   *     (rebuild из WS-коллбека) → muted, но пользователь уже знает о ▶.
   */
  private _handleUnmute(): void {
    if (this._unmuted) return;
    this._unmuted = true;
    this._unmuteBtn?.remove();
    this._unmuteBtn = null;
    this._removeInteractionListeners();

    if (!this._iframe?.contentWindow) return;

    if (this._currentPlatform() === 'youtube') {
      // YouTube IFrame Player API: postMessage без пересоздания iframe
      try {
        this._iframe.contentWindow.postMessage(
          JSON.stringify({ event: 'command', func: 'unMute',    args: '' }), '*',
        );
        this._iframe.contentWindow.postMessage(
          JSON.stringify({ event: 'command', func: 'playVideo', args: '' }), '*',
        );
        console.log('[Cinema] 🔊 YouTube unMute через postMessage');
      } catch (err) {
        // postMessage не сработал → rebuild fallback
        if (this._active) {
          const sec = this._calcTargetSec();
          const playing = this._state?.isPlaying ?? true;
          this._buildIframe(sec, playing, /* forceMuted= */ false);
        }
      }
      return;
    }

    // Rutube: тап пользователя идёт к плееру напрямую (pointer-events:auto).
    // Дополнительно пробуем postMessage unmute — если видео играло в muted-режиме,
    // это может убрать mute без rebuild. Оба формата (строка и объект).
    try {
      this._iframe.contentWindow.postMessage(
        JSON.stringify({ type: 'player:setVolume', data: { volume: 100 } }), '*',
      );
      this._iframe.contentWindow.postMessage(
        { type: 'player:setVolume', data: { volume: 100 } }, '*',
      );
      this._iframe.contentWindow.postMessage(
        JSON.stringify({ type: 'player:play', data: {} }), '*',
      );
      this._iframe.contentWindow.postMessage(
        { type: 'player:play', data: {} }, '*',
      );
    } catch { /* ignore — тап к плееру сработает как user-gesture */ }
    console.log('[Cinema] 🔊 Rutube: postMessage volume+play + тап к плееру');
  }

  private _destroyIframe(): void {
    // Loop-таймер уничтожаем ВМЕСТЕ с iframe — иначе он сработает для
    // мёртвого overlay (игрок уже ушёл или видео сменили).
    this._clearLoopTimer();

    if (this._iframe) {
      this._iframe.src = 'about:blank';
      this._iframe.remove();
      this._iframe = null;
    }
    if (this._clickShield) {
      this._clickShield.remove();
      this._clickShield = null;
    }
    // Кнопку unmute НЕ удаляем при destroyIframe — она глобальная.
    // Удаляется только при успешном unmute или dispose().
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Позиционирование оверлея через transform (без layout reflow)
  // ─────────────────────────────────────────────────────────────────────────

  /** Сбрасывает кеш transform, чтобы следующий update гарантированно
   *  применил стиль (при resize окна или ручной инвалидации). */
  private _invalidateLastTransform(): void {
    this._lastTx = NaN;
    this._lastTy = NaN;
    this._lastSx = NaN;
    this._lastSy = NaN;
    this._lastVisible = null;
  }

  /**
   * Считает где должен быть iframe на экране и применяет transform:
   *   translate3d(x, y, 0) scale(sx, sy)
   *
   * Раньше использовались left/top/width/height — это вызывало layout reflow
   * 60 раз/сек, что блокировало WebSocket-обработку и ломало мультиплеер.
   * Сейчас всё через transform — это GPU compositing, без reflow.
   */
  private _updateOverlayTransform(): void {
    if (!this._overlay) return;

    // ── Проверка 1: нормаль экрана — КАЖДЫЙ кадр (дёшево, просто dot-product) ──
    // Если игрок за экраном — мгновенно скрываем overlay БЕЗ ожидания
    // чек-интервала. Это устраняет лаги при обходе экрана сзади:
    // overlay не рендерится с безумным transform пока чек-таймер «спит».
    this._tmpVec.copy(this._camera.position).sub(this._screenVec);
    if (this._tmpVec.dot(this._screenNormal) < 0) {
      this._setOverlayVisible(false);
      return;
    }

    // ── Проверка 2: центр экрана не за камерой (раз в N кадров) ──
    const doVisibilityCheck = (this._frameCounter % VISIBILITY_CHECK_EVERY_FRAMES) === 0;
    if (doVisibilityCheck) {
      this._projVec.copy(this._screenVec).project(this._camera);
      if (this._projVec.z > 1) {
        this._setOverlayVisible(false);
        return;
      }
    }

    // 3. Проецируем все 4 угла экрана в screen-space
    let minX =  Infinity, minY =  Infinity;
    let maxX = -Infinity, maxY = -Infinity;
    let anyBehindCamera = false;

    const W = window.innerWidth;
    const H = window.innerHeight;

    for (let i = 0; i < 4; i++) {
      this._tmpVec.copy(this._cornerLocal[i]);
      // local → world
      this._tmpVec.applyAxisAngle(this._axisY, SCREEN_ROTATION_Y);
      this._tmpVec.add(this._screenVec);
      // world → NDC
      this._tmpVec.project(this._camera);

      if (this._tmpVec.z > 1) { anyBehindCamera = true; break; }

      const px = ( this._tmpVec.x + 1) / 2 * W;
      const py = (-this._tmpVec.y + 1) / 2 * H;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }

    if (anyBehindCamera) {
      this._setOverlayVisible(false);
      return;
    }

    const w = maxX - minX;
    const h = maxY - minY;

    if (w < MIN_OVERLAY_SIZE_PX || h < MIN_OVERLAY_SIZE_PX) {
      this._setOverlayVisible(false);
      return;
    }
    if (maxX < 0 || maxY < 0 || minX > W || minY > H) {
      this._setOverlayVisible(false);
      return;
    }

    // ── Считаем transform: translate(minX, minY) scale(w/BASE_W, h/BASE_H) ──
    const tx = minX;
    const ty = minY;
    const sx = w / IFRAME_BASE_W;
    const sy = h / IFRAME_BASE_H;

    // Применяем только если дельта существенная (экономим reflow)
    if (
      Math.abs(tx - this._lastTx) > POSITION_UPDATE_THRESHOLD_PX ||
      Math.abs(ty - this._lastTy) > POSITION_UPDATE_THRESHOLD_PX ||
      Math.abs(sx - this._lastSx) > 0.001 ||
      Math.abs(sy - this._lastSy) > 0.001 ||
      this._lastVisible !== true
    ) {
      this._overlay.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      this._lastTx = tx;
      this._lastTy = ty;
      this._lastSx = sx;
      this._lastSy = sy;
    }

    this._setOverlayVisible(true);
  }

  private _setOverlayVisible(visible: boolean): void {
    if (this._lastVisible === visible) return;
    this._lastVisible = visible;
    if (this._overlay) {
      this._overlay.style.opacity    = visible ? '1' : '0';
      this._overlay.style.visibility = visible ? 'visible' : 'hidden';
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Активация / деактивация
  // ─────────────────────────────────────────────────────────────────────────

  private _activate(): void {
    this._active = true;
    this._invalidateLastTransform();
    console.log('[Cinema] ▶️ активирован');

    const needResync = (Date.now() - this._lastResyncAt) > RESYNC_THROTTLE_MS;

    const proceed = (): void => {
      if (!this._active) return;

      if (!this._iframe) {
        if (!this._cinemaEntered) {
          // Первый раз в зоне — показываем шторку «Войти в кинотеатр».
          // Iframe строится только когда игрок нажмёт кнопку (user gesture).
          this._showCinemaGate();
        } else {
          // Уже входил ранее — строим iframe напрямую.
          // _unmuted=true → forceMuted=false → autoplay со звуком
          // (браузер уже получил жест в рамках этой сессии).
          this._rebuildIframeFromState();
        }
      }

      this._updateOverlayTransform();
      this._showAdminPanelIfNeeded();
    };

    if (needResync) {
      this._fetchAndCalcOffset().then(proceed).catch(proceed);
    } else {
      proceed();
    }
  }

  private _deactivate(): void {
    this._active = false;
    console.log('[Cinema] ⏸ деактивирован');
    this._setOverlayVisible(false);
    this._destroyIframe();
    this._destroyCinemaGate(); // шторка исчезает если игрок отошёл до нажатия
    // Панель АДМИНА НЕ скрываем — она нужна всегда, чтобы не терялась.
    // Кнопку unmute оставляем — она нужна как только звук разрешит игрок
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Серверное время (offset часов клиент↔сервер)
  // ─────────────────────────────────────────────────────────────────────────

  private async _fetchAndCalcOffset(): Promise<void> {
    const t0  = Date.now();
    const res = await fetch(SERVER_TIME_URL, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw new Error(`/api/time → ${res.status}`);
    const t1   = Date.now();
    const body = await res.json() as ServerTimeResponse;
    this._serverOffset = (body.ts + (t1 - t0) / 2) - t1;
    this._lastResyncAt = t1;
  }

  /**
   * Текущая позиция в видео (секунды).
   *
   *  • Если есть state от сервера — считаем через baseTime/anchorAt с учётом
   *    рассогласования часов (_serverOffset).
   *  • Если paused — позиция = baseTime (заморожено).
   *  • Если state ещё не пришёл — legacy: всё видео крутится по серверному
   *    времени и DURATION_SECONDS (мини-fallback для оффлайн-сцены).
   *
   * Это и есть «реальный кинотеатр»: позиция = функция серверного времени.
   * Клиент НИЧЕГО не двигает локально — только показывает что говорит сервер.
   */
  private _calcTargetSec(): number {
    if (this._state) {
      if (this._state.isPlaying) {
        // serverNow ≈ clientNow + _serverOffset
        const serverNow = Date.now() + this._serverOffset;
        return Math.max(0, this._state.baseTime + (serverNow - this._state.anchorAt) / 1000);
      }
      return Math.max(0, this._state.baseTime);
    }
    // Legacy fallback (если WS не подключён)
    return (Date.now() + this._serverOffset) / 1000 % DURATION_SECONDS;
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  Утилиты
  // ─────────────────────────────────────────────────────────────────────────

  private _removeInteractionListeners(): void {
    window.removeEventListener('touchstart',  this._onFirstInteraction, true);
    window.removeEventListener('pointerdown', this._onFirstInteraction, true);
    window.removeEventListener('mousedown',   this._onFirstInteraction, true);
  }

  // ─────────────────────────────────────────────────────────────────────────
  //  АДМИН-ПАНЕЛЬ
  //  Видна только админу (CINEMA_ADMIN_ID), только пока он в зоне экрана.
  //  Все действия идут через WS — локально ничего не меняем, ждём cinema_state.
  // ─────────────────────────────────────────────────────────────────────────

  private _showAdminPanelIfNeeded(): void {
    if (!this._mp || !this._mp.isAdmin()) return;
    if (!this._adminPanel) this._buildAdminPanel();
    if (this._adminPanel) this._adminPanel.style.display = 'flex';
    this._updateAdminPanelFromState();
  }

  private _hideAdminPanel(): void {
    if (this._adminPanel) this._adminPanel.style.display = 'none';
  }

  private _buildAdminPanel(): void {
    // ── Корневой контейнер ───────────────────────────────────────────────
    // Позиционируем правее кнопки «Меню» (#btn-shop, bottom + safe-bottom + 14px, left: 50%).
    // calc(50% + 90px) ставит кнопку вплотную справа от центральной кнопки Меню.
    const root = document.createElement('div');
    root.id = 'cinema-admin-panel';
    root.style.cssText = `
      position: fixed;
      left: calc(50% + 90px);
      bottom: calc(var(--safe-bottom, 14px) + 14px);
      z-index: 40; display: none; flex-direction: column; align-items: flex-start; gap: 6px;
      font-family: -apple-system, system-ui, sans-serif; font-size: 13px;
      pointer-events: auto;
    `;

    // ── Плавающая кнопка-тоггл 🎬 ──────────────────────────────────────
    // Всегда видна, открывает/закрывает панель управления.
    // Занимает минимум места — просто иконка в правом нижнем углу.
    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'cinema-admin-toggle';
    toggleBtn.textContent = '🎬';
    toggleBtn.title = 'Управление кинотеатром';
    toggleBtn.style.cssText = `
      width: 44px; height: 44px; border-radius: 50%;
      background: rgba(0,152,234,.95); color: #fff;
      border: 2px solid rgba(255,255,255,.3); font-size: 20px;
      cursor: pointer; pointer-events: auto;
      box-shadow: 0 2px 12px rgba(0,0,0,.5);
      display: flex; align-items: center; justify-content: center;
      touch-action: manipulation;
      align-self: flex-start;
    `;

    // ── Раскрывающаяся панель управления ────────────────────────────────
    const panel = document.createElement('div');
    panel.id = 'cinema-admin-controls';
    panel.style.cssText = `
      display: none; flex-direction: column; gap: 8px;
      background: rgba(8,18,38,.95); color: #fff;
      border: 1px solid #0098EA; border-radius: 14px;
      padding: 10px 14px;
      box-shadow: 0 4px 24px rgba(0,152,234,.4);
      min-width: 270px; max-width: 92vw;
    `;

    let panelOpen = false;
    const togglePanel = (): void => {
      panelOpen = !panelOpen;
      panel.style.display = panelOpen ? 'flex' : 'none';
      toggleBtn.style.background = panelOpen
        ? 'rgba(0,198,255,.95)'
        : 'rgba(0,152,234,.95)';
    };
    toggleBtn.addEventListener('click',      (e) => { e.stopPropagation(); togglePanel(); });
    toggleBtn.addEventListener('touchstart', (e) => { e.stopPropagation(); }, { passive: true });

    // ── Заголовок панели ─────────────────────────────────────────────────
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;';
    const headerTitle = document.createElement('span');
    headerTitle.textContent = '🎬 Кинотеатр';
    headerTitle.style.cssText = 'font-weight:700;letter-spacing:.3px;';
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.style.cssText = `
      background:none;border:none;color:#fff;opacity:.6;font-size:16px;
      cursor:pointer;padding:0 0 0 8px;pointer-events:auto;line-height:1;
    `;
    closeBtn.addEventListener('click', togglePanel);
    header.append(headerTitle, closeBtn);
    panel.appendChild(header);

    // ── Ряд кнопок Play/Pause ────────────────────────────────────────────
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;justify-content:center;';

    const btnPlay  = this._makeBtn('▶ Play',  () => this._mp?.sendControl({ action: 'play' }));
    const btnPause = this._makeBtn('⏸ Pause', () => this._mp?.sendControl({ action: 'pause' }));
    btnPlay.dataset['role']  = 'play';
    btnPause.dataset['role'] = 'pause';
    btnRow.append(btnPlay, btnPause);
    panel.appendChild(btnRow);

    // ── Seek ─────────────────────────────────────────────────────────────
    const seekRow = document.createElement('div');
    seekRow.style.cssText = 'display:flex;align-items:center;gap:8px;';
    const seekLabel = document.createElement('span');
    seekLabel.textContent = '⏱';
    seekLabel.style.cssText = 'width:14px;text-align:center;';
    const seekInput = document.createElement('input');
    seekInput.type  = 'range';
    seekInput.min   = '0';
    seekInput.max   = String(DURATION_SECONDS);
    seekInput.value = '0';
    seekInput.step  = '1';
    seekInput.style.cssText = 'flex:1;accent-color:#0098EA;';
    const seekTime = document.createElement('span');
    seekTime.style.cssText = 'min-width:64px;font-variant-numeric:tabular-nums;font-size:12px;opacity:.85;';
    seekTime.textContent = '0:00';

    seekInput.addEventListener('change', () => {
      const sec = parseInt(seekInput.value, 10) || 0;
      this._mp?.sendControl({ action: 'seek', sec });
    });
    seekInput.dataset['role'] = 'seek';
    seekTime.dataset['role']  = 'time';
    seekRow.append(seekLabel, seekInput, seekTime);
    panel.appendChild(seekRow);

    // ── Смена видео по URL ───────────────────────────────────────────────
    const urlRow = document.createElement('div');
    urlRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;';
    const urlInput = document.createElement('input');
    urlInput.type        = 'text';
    urlInput.placeholder = 'Rutube/YouTube URL…';
    urlInput.style.cssText = `
      flex: 1; min-width: 0;
      background: rgba(0,0,0,.4); color: #fff;
      border: 1px solid #0098EA; border-radius: 8px;
      padding: 6px 10px; font-size: 12px; outline: none;
    `;
    // Длительность нового фильма — нужна серверному автоциклу
    const durInput = document.createElement('input');
    durInput.type        = 'number';
    durInput.placeholder = 'Длина (сек)';
    durInput.min         = '0';
    durInput.style.cssText = `
      width: 90px;
      background: rgba(0,0,0,.4); color: #fff;
      border: 1px solid #0098EA; border-radius: 8px;
      padding: 6px 8px; font-size: 12px; outline: none;
    `;
    const urlBtn = this._makeBtn('Сменить', () => {
      const parsed = AmveraServerCinema._parseVideoUrl(urlInput.value);
      if (!parsed) {
        urlInput.style.borderColor = '#ff4d4d';
        setTimeout(() => { urlInput.style.borderColor = '#0098EA'; }, 1500);
        return;
      }
      const duration = parseInt(durInput.value, 10) || 0;
      this._mp?.sendControl({ action: 'set_video', ...parsed, duration });
      urlInput.value = '';
      durInput.value = '';
    });
    urlRow.append(urlInput, durInput, urlBtn);
    panel.appendChild(urlRow);

    // ── Подпись ──────────────────────────────────────────────────────────
    const hint = document.createElement('div');
    hint.textContent = 'Синхронно для всех игроков';
    hint.style.cssText = 'font-size:11px;opacity:.6;text-align:center;';
    panel.appendChild(hint);

    // ── Собираем всё вместе ───────────────────────────────────────────────
    root.append(panel, toggleBtn);   // panel ВЫШЕ кнопки-тоггла (flex column)
    document.body.appendChild(root);
    this._adminPanel = root;
  }

  private _makeBtn(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.style.cssText = `
      background: #0098EA; color: #fff; border: none; border-radius: 8px;
      padding: 6px 14px; font-size: 13px; font-weight: 600;
      cursor: pointer; pointer-events: auto;
      touch-action: manipulation;
    `;
    btn.addEventListener('click', (e) => { e.preventDefault(); onClick(); });
    return btn;
  }

  /** Обновляет визуальное состояние панели (slider, активная кнопка) */
  private _updateAdminPanelFromState(): void {
    if (!this._adminPanel || !this._state) return;

    const slider = this._adminPanel.querySelector<HTMLInputElement>('[data-role="seek"]');
    const time   = this._adminPanel.querySelector<HTMLSpanElement>('[data-role="time"]');
    const play   = this._adminPanel.querySelector<HTMLButtonElement>('[data-role="play"]');
    const pause  = this._adminPanel.querySelector<HTMLButtonElement>('[data-role="pause"]');

    const sec      = Math.max(0, Math.floor(this._calcTargetSec()));
    const duration = (this._state?.duration ?? DURATION_SECONDS) || DURATION_SECONDS;
    if (slider) {
      slider.max   = String(duration);
      slider.value = String(sec);
    }
    if (time) time.textContent = `${AmveraServerCinema._formatSec(sec)} / ${AmveraServerCinema._formatSec(duration)}`;

    // Подсветка активной кнопки
    if (play && pause) {
      const playing = this._state.isPlaying;
      play.style.opacity  = playing ? '0.55' : '1';
      pause.style.opacity = playing ? '1'    : '0.55';
    }
  }

  /** Парсит URL Rutube/YouTube → { platform, videoId } */
  private static _parseVideoUrl(raw: string):
    { platform: 'youtube' | 'rutube'; videoId: string } | null {
    const s = raw.trim();
    if (!s) return null;

    // Rutube: rutube.ru/video/<hex>/ или /play/embed/<hex>
    const rt = s.match(/rutube\.ru\/(?:video|play\/embed)\/([0-9a-f]{16,})/i);
    if (rt && rt[1]) return { platform: 'rutube', videoId: rt[1] };

    // YouTube: ?v=ID, youtu.be/ID, /embed/ID, /shorts/ID
    const yt =
      s.match(/[?&]v=([A-Za-z0-9_-]{6,})/) ||
      s.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/) ||
      s.match(/youtube\.com\/(?:embed|shorts)\/([A-Za-z0-9_-]{6,})/);
    if (yt && yt[1]) return { platform: 'youtube', videoId: yt[1] };

    // Просто ID (если пользователь скопировал хвост)
    if (/^[0-9a-f]{16,}$/i.test(s))      return { platform: 'rutube',  videoId: s };
    if (/^[A-Za-z0-9_-]{6,15}$/.test(s)) return { platform: 'youtube', videoId: s };

    return null;
  }

  private static _formatSec(sec: number): string {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
  }
}
