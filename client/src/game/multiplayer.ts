/**
 * game/multiplayer.ts — WebSocket клиент мультиплеера
 *
 * Подключается к /ws, синхронизирует в реальном времени:
 *   - Позиции других игроков (спрайты / GLB с lerp-интерполяцией)
 *   - Сообщения чата
 *
 * Протокол:
 *   → join | move | chat | pong
 *   ← welcome | player_join | player_move | player_leave | chat | ping | error
 *
 * Throttle: позиция отправляется не чаще 1 раза в 100 мс (10 fps)
 * Reconnect: авто-переподключение через 3 сек при обрыве
 */

import * as THREE          from 'three';
import type { Character, GLBCharacter }  from '../api/auth';
import { isGLBCharacter }  from '../api/auth';
import { PlayerSprite }    from './player';
import { CharacterController } from './character-controller';
import type { GameChat }   from './chat';
import { PerkManager }     from './perks/PerkManager';

// ─── Типы ────────────────────────────────────────────────────────────────────

interface RemotePlayerState {
  userId:    number;
  username:  string;
  character: Character;
  /** Последняя подтверждённая позиция с сервера */
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Спрайт (для 2D персонажей: pepe, mishka, redo) */
  sprite: PlayerSprite | null;
  /** GLB контроллер (для 3D персонажей: suit, ninja, ...) */
  glbCtrl: CharacterController | null;
  /** Ссылка на объект для позиционирования */
  object3d: THREE.Object3D;
  /** Накопленное время (для анимации) */
  moveTimer: number;
  /** Менеджер премиум-перков удалённого игрока (создаётся когда есть group) */
  perks:    PerkManager | null;
  /** Какие перки активны (хранится для применения после загрузки GLB) */
  perkIds:  string[];
}

interface WsMsg {
  type: string;
  [key: string]: unknown;
}

// ─── Кинотеатр: типы для синхронизации с сервером ───────────────────────────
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

export type CinemaControlMsg =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'seek';      sec: number }
  | { action: 'set_video'; platform: 'youtube' | 'rutube'; videoId: string;
      /** Длительность нового фильма в секундах (0 = без автоцикла) */
      duration?: number };

// ─── Класс ────────────────────────────────────────────────────────────────────

export class MultiplayerClient {
  private ws:             WebSocket | null = null;
  private connected       = false;
  private destroyed       = false;

  /** userId → удалённый игрок */
  private readonly remotePlayers = new Map<number, RemotePlayerState>();

  /** Фактический онлайн (включая себя) */
  private _onlineCount = 1;

  /** Последняя отправленная позиция (для throttle) */
  private lastSentX = 0;
  private lastSentY = 0;
  private lastSentZ = 0;
  private readonly MOVE_INTERVAL_MS = 100; // 10 fps
  /** Счётчик тиков с последней реальной отправки — форсируем позицию раз в 2 сек
   *  даже без движения, чтобы только что подключившиеся видели нас сразу */
  private _ticksSinceForce = 0;
  private readonly FORCE_SEND_TICKS = 20; // 20 × 100мс = 2 сек

  /** Интервал отправки позиции */
  private moveInterval: ReturnType<typeof setInterval> | null = null;

  // ── Стабильность соединения ───────────────────────────────────────────────
  /** Экспоненциальный backoff для переподключений (мс) */
  private _reconnectDelay = 3_000;
  /** Время последнего входящего сообщения от сервера (мс) */
  private _lastMsgAt = 0;
  /** Таймаут мёртвого соединения: если нет сообщений 45с — форсируем reconnect.
   *  Сервер шлёт ping каждые 25с → 45с = пропущено ~1.8 пинга → явно мертво. */
  private readonly DEAD_CONN_MS = 45_000;

  /** Колбэк, который вызывается при получении нового cinema_state от сервера */
  public onCinemaState: ((state: CinemaState) => void) | null = null;
  /** ID игрока, которому разрешено управлять кинотеатром (приходит в welcome) */
  private _cinemaAdminId: number | null = null;

  /** Активные перки локального игрока — будут отправлены в join и при изменении */
  private _myPerks: string[] = [];

  constructor(
    private readonly scene:     THREE.Scene,
    private readonly chat:      GameChat,
    private readonly myUserId:  number,
    private readonly token:     string,
    private readonly character: Character,
    private readonly username:  string,
    /** Getter текущей позиции своего персонажа (включая Y для прыжка) */
    private readonly getMyPos: () => { x: number; y: number; z: number },
    /** Стартовый набор активных перков локального игрока */
    initialPerks: string[] = [],
  ) {
    this._myPerks = [...initialPerks];
    this.connect();
  }

  // ── WebSocket ──────────────────────────────────────────────────────────────

  private connect(): void {
    if (this.destroyed) return;

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url   = `${proto}://${location.host}/ws`;

    try {
      this.ws = new WebSocket(url);
    } catch (err) {
      console.warn('[mp] WebSocket недоступен:', err);
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.connected        = true;
      this._reconnectDelay  = 3_000; // сбрасываем backoff при успешном коннекте
      this._lastMsgAt       = Date.now();
      // Авторизуемся + заявляем персонажа + активные перки
      this._send({
        type:      'join',
        token:     this.token,
        character: this.character,
        username:  this.username,
        perks:     this._myPerks,
      });

      // Запускаем отправку позиции
      this.moveInterval = setInterval(() => this._flushMove(), this.MOVE_INTERVAL_MS);
    };

    this.ws.onmessage = (e) => {
      this._lastMsgAt = Date.now(); // обновляем при каждом входящем сообщении
      try {
        this._handleMessage(JSON.parse(e.data) as WsMsg);
      } catch { /* ignore parse errors */ }
    };

    this.ws.onclose = () => {
      this.connected = false;
      if (this.moveInterval) { clearInterval(this.moveInterval); this.moveInterval = null; }
      if (!this.destroyed) {
        this.chat.addSystem('⚠️ Соединение потеряно — переподключение через 3 с...');
        this.scheduleReconnect();
      }
    };

    this.ws.onerror = () => { /* onclose handle it */ };
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return;
    setTimeout(() => this.connect(), this._reconnectDelay);
    // Экспоненциальный backoff: 3s → 4.5s → 6.75s → … → 30s max
    this._reconnectDelay = Math.min(this._reconnectDelay * 1.5, 30_000);
  }

  private _send(data: object): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  // ── Отправка позиции (throttled) ──────────────────────────────────────────

  private _flushMove(): void {
    if (!this.connected) return;

    // ── Проверка мёртвого соединения ──────────────────────────────────────
    // Если сервер молчит дольше DEAD_CONN_MS — WS завис (Telegram убил фон,
    // NAT-таймаут и т.п.). Закрываем сами, scheduleReconnect подхватит.
    if (this._lastMsgAt > 0 && Date.now() - this._lastMsgAt > this.DEAD_CONN_MS) {
      console.warn('[mp] 💀 Нет сообщений от сервера 45с — принудительный реконнект');
      this.ws?.close();
      return;
    }

    const { x, y, z } = this.getMyPos();
    this._ticksSinceForce++;

    // Отправляем если сдвинулись ИЛИ раз в FORCE_SEND_TICKS (для presence)
    const dx       = Math.abs(x - this.lastSentX);
    const dy       = Math.abs(y - this.lastSentY);
    const dz       = Math.abs(z - this.lastSentZ);
    const moved    = dx > 0.01 || dy > 0.02 || dz > 0.01;
    const forceNow = this._ticksSinceForce >= this.FORCE_SEND_TICKS;

    if (!moved && !forceNow) return;

    if (forceNow) this._ticksSinceForce = 0;
    this.lastSentX = x;
    this.lastSentY = y;
    this.lastSentZ = z;
    this._send({ type: 'move', x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3) });
  }

  // ── Входящие сообщения ────────────────────────────────────────────────────

  private _handleMessage(msg: WsMsg): void {
    switch (msg.type) {

      // ── welcome: получаем текущий снимок мира ────────────────────────────
      case 'welcome': {
        // Сервер шлёт игроков с полями {userId, username, character, x, y, z, perks}
        const players = (msg['players'] as Array<{
          userId: number; username: string; character: string;
          x?: number; y?: number; z?: number; perks?: string[];
        }>) ?? [];
        for (const p of players) {
          void this._addRemotePlayer(
            p.userId,
            p.username,
            p.character as Character,
            p.x ?? 0,
            p.z ?? 0,
            p.y,
            p.perks ?? [],
          );
        }

        // Последние сообщения чата
        const msgs = (msg['recentMessages'] as Array<{
          username: string; character: string; text: string;
        }>) ?? [];
        for (const m of msgs) {
          this.chat.addMessage({
            username:  m.username,
            character: m.character as Character,
            text:      m.text,
            type:      'npc',
          });
        }

        this._onlineCount = players.length + 1;
        this.chat.updateOnlineCount(this._onlineCount);
        this.chat.addSystem(`🌐 Мультиплеер активен — онлайн: ${this._onlineCount}`);

        // Начальный state кинотеатра — отдаём наружу (Cinema подцепится)
        const cinemaAdminId = msg['cinemaAdminId'];
        if (typeof cinemaAdminId === 'number') this._cinemaAdminId = cinemaAdminId;

        const initialCinema = msg['cinema'] as CinemaState | undefined;
        if (initialCinema && this.onCinemaState) this.onCinemaState(initialCinema);
        break;
      }

      // ── cinema_state: пуш текущего состояния от сервера ─────────────────
      case 'cinema_state': {
        const state = msg['state'] as CinemaState | undefined;
        if (state && this.onCinemaState) this.onCinemaState(state);
        break;
      }

      // ── player_join ───────────────────────────────────────────────────────
      case 'player_join': {
        const p = msg['player'] as {
          userId: number; username: string; character: string;
          x: number; y?: number; z: number; perks?: string[];
        };
        if (p.userId === this.myUserId) break;
        void this._addRemotePlayer(
          p.userId, p.username, p.character as Character,
          p.x, p.z, p.y, p.perks ?? [],
        );
        // Используем фактический размер карты + себя, чтобы избежать рассинхронизации счётчика
        this._onlineCount = this.remotePlayers.size + 1;
        this.chat.updateOnlineCount(this._onlineCount);
        this.chat.addSystem(`👤 ${p.username} вошёл в мир`);
        break;
      }

      // ── perks_update ─────────────────────────────────────────────────────
      case 'perks_update': {
        const userId = msg['userId'] as number;
        const perks  = (msg['perks'] as string[] | undefined) ?? [];
        if (userId === this.myUserId) break; // свой апдейт уже применили локально
        const rp = this.remotePlayers.get(userId);
        if (rp) {
          rp.perkIds = perks;
          rp.perks?.setActive(perks);
        }
        break;
      }

      // ── player_move ───────────────────────────────────────────────────────
      case 'player_move': {
        const userId = msg['userId'] as number;
        const x = msg['x'] as number;
        const y = msg['y'] as number | undefined;
        const z = msg['z'] as number;
        const rp = this.remotePlayers.get(userId);
        if (rp) {
          rp.targetX = x;
          rp.targetZ = z;
          if (y !== undefined) rp.targetY = y;
        }
        break;
      }

      // ── player_leave ──────────────────────────────────────────────────────
      case 'player_leave': {
        const userId = msg['userId'] as number;
        const rp = this.remotePlayers.get(userId);
        if (rp) {
          this.chat.addSystem(`👤 ${rp.username} покинул мир`);
          this._removeRemotePlayer(userId);
          // Пересчёт по факту, чтобы не уйти в отрицательные при ошибочных дубль-событиях
          this._onlineCount = this.remotePlayers.size + 1;
          this.chat.updateOnlineCount(this._onlineCount);
        }
        break;
      }

      // ── chat ──────────────────────────────────────────────────────────────
      case 'chat': {
        const userId = msg['userId'] as number;
        // Своё сообщение уже показано локально при отправке — пропускаем
        if (userId === this.myUserId) break;
        this.chat.addMessage({
          username:  msg['username'] as string,
          character: msg['character'] as Character,
          text:      msg['text'] as string,
          type:      'npc',
        });
        break;
      }

      // ── ping → pong ───────────────────────────────────────────────────────
      case 'ping':
        this._send({ type: 'pong' });
        break;

      // ── error ─────────────────────────────────────────────────────────────
      case 'error':
        console.warn('[mp] Ошибка от сервера:', msg['message']);
        break;
    }
  }

  // ── Управление удалёнными игроками ───────────────────────────────────────

  private async _addRemotePlayer(
    userId:    number,
    username:  string,
    character: Character,
    x: number,
    z: number,
    y?: number,
    perkIds: string[] = [],
  ): Promise<void> {
    if (this.remotePlayers.has(userId)) return; // уже есть
    if (this.destroyed) return;

    if (isGLBCharacter(character)) {
      // ── GLB персонаж: используем CharacterController ──────────────────────
      const ctrl = new CharacterController(character as GLBCharacter);

      // Сервер передаёт Y игрока в welcome/player_join (для прыжков и подъёма на платформы)
      const initialY = y ?? 0;
      const state: RemotePlayerState = {
        userId, username, character,
        targetX: x, targetY: initialY, targetZ: z,
        sprite:  null,
        glbCtrl: ctrl,
        object3d: ctrl.group,
        moveTimer: 0,
        perks:   null,
        perkIds,
      };
      this.remotePlayers.set(userId, state);

      ctrl.group.position.set(x, initialY, z);
      this.scene.add(ctrl.group);

      // Имя над головой (canvas-спрайт прикреплённый к группе)
      this._attachLabel(ctrl.group, username);

      // Загружаем модель асинхронно
      try {
        await ctrl.load();
        if (this.destroyed || !this.remotePlayers.has(userId)) {
          // Успели удалить пока грузилось — убираем из сцены
          ctrl.dispose();
          return;
        }
        ctrl.idle();
        // PerkManager — создаём ПОСЛЕ загрузки модели на группу контроллера
        state.perks = new PerkManager(ctrl.group, this.scene, false);
        if (state.perkIds.length > 0) state.perks.setActive(state.perkIds);
      } catch (err) {
        console.warn('[mp] Не удалось загрузить GLB для', character, err);
      }

    } else {
      // ── Спрайт-персонаж ───────────────────────────────────────────────────
      const sprite = new PlayerSprite(this.scene, character);
      const initialY = y ?? sprite.sprite.position.y;
      sprite.sprite.position.set(x, initialY, z);

      // Имя над головой
      this._attachLabel(sprite.sprite, username);

      // Перки на спрайт-персонажах не вешаем — у них нет THREE.Group, и сценарий
      // редкий (старые персонажи). При необходимости можно создать пустую группу
      // и положить туда sprite, но пока пропускаем.
      this.remotePlayers.set(userId, {
        userId, username, character,
        targetX: x, targetY: initialY, targetZ: z,
        sprite,
        glbCtrl: null,
        object3d: sprite.sprite,
        moveTimer: 0,
        perks:    null,
        perkIds,
      });
    }
  }

  private _removeRemotePlayer(userId: number): void {
    const rp = this.remotePlayers.get(userId);
    if (!rp) return;

    rp.perks?.dispose();

    if (rp.glbCtrl) {
      rp.glbCtrl.dispose();
    } else if (rp.sprite) {
      rp.sprite.dispose();
    }

    this.remotePlayers.delete(userId);
  }

  /** Рисуем имя игрока как Canvas-спрайт над головой */
  private _attachLabel(parent: THREE.Object3D, name: string): void {
    const canvas = document.createElement('canvas');
    canvas.width  = 256;
    canvas.height = 48;
    const ctx = canvas.getContext('2d')!;

    // Фон
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 10);
    ctx.fill();

    // Текст
    ctx.fillStyle    = '#ffffff';
    ctx.font         = 'bold 22px system-ui, sans-serif';
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 18), canvas.width / 2, canvas.height / 2);

    const tex   = new THREE.CanvasTexture(canvas);
    const mat   = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const label = new THREE.Sprite(mat);
    label.scale.set(2.2, 0.45, 1);
    // Ник над головой.
    // Для GLB персонажей group.position.y = jumpHeight (0 на земле),
    // модель в группе — голова на ~1.7–1.9 единиц у scale=1.0
    // Агент (scale=2.0) — голова на ~3.6. Используем 2.4 — работает для всех.
    label.position.set(0, 2.4, 0);

    parent.add(label);
  }

  // ── Tick: вызывается каждый кадр из GameScene ─────────────────────────────

  /**
   * Интерполирует позиции удалённых игроков.
   * Вызывать из GameScene.onTick(delta).
   */
  tick(delta: number): void {
    for (const rp of this.remotePlayers.values()) {
      const obj = rp.object3d;

      const dx   = rp.targetX - obj.position.x;
      const dy   = rp.targetY - obj.position.y;
      const dz   = rp.targetZ - obj.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);

      // Lerp: плавно двигаемся к целевой позиции
      const lerpK = Math.min(1, 12 * delta);
      obj.position.x += dx * lerpK;
      obj.position.z += dz * lerpK;

      // Y интерполируется быстрее — прыжок выглядит отзывчивей
      const lerpY = Math.min(1, 18 * delta);
      obj.position.y += dy * lerpY;

      if (rp.glbCtrl) {
        // GLB: обновляем AnimationMixer + переключаем walk/idle
        const isMoving = dist > 0.05;
        if (isMoving) {
          rp.glbCtrl.walk();
          // Поворот в сторону движения
          if (Math.abs(dx) > 0.01 || Math.abs(dz) > 0.01) {
            const angle = Math.atan2(dx, dz);
            obj.rotation.y = angle;
          }
        } else {
          rp.glbCtrl.idle();
        }
        rp.glbCtrl.update(delta);

      } else if (rp.sprite) {
        // Спрайт: анимация
        const isMoving = dist > 0.05;
        rp.sprite.update(delta, isMoving, dx);
      }

      // Premium-перки удалённых игроков
      if (rp.perks) {
        const isMoving = dist > 0.05;
        rp.perks.update(delta, obj.position, isMoving);
      }
    }
  }

  /**
   * Меняем активные перки локального игрока:
   *   • запоминаем (для последующих reconnect-ов)
   *   • шлём 'set_perks' серверу — он отвалидирует и раздаст 'perks_update'
   *     всем остальным клиентам.
   */
  setActivePerks(perks: string[]): void {
    this._myPerks = [...perks];
    this._send({ type: 'set_perks', perks });
  }

  /** Отправляет chat-сообщение через WebSocket */
  sendChat(text: string): void {
    this._send({ type: 'chat', text });
  }

  /** Отправляет команду управления кинотеатром (сервер проверит, что отправитель — админ) */
  sendCinemaControl(payload: CinemaControlMsg): void {
    this._send({ type: 'cinema_control', ...payload });
  }

  /** ID админа кинотеатра (приходит в welcome). Null до подключения. */
  get cinemaAdminId(): number | null {
    return this._cinemaAdminId;
  }

  /** Является ли текущий пользователь админом кинотеатра */
  get isCinemaAdmin(): boolean {
    return this._cinemaAdminId !== null && this.myUserId === this._cinemaAdminId;
  }

  /** Количество удалённых игроков в мире */
  get remoteCount(): number {
    return this.remotePlayers.size;
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  dispose(): void {
    this.destroyed = true;
    if (this.moveInterval) clearInterval(this.moveInterval);
    this.ws?.close();
    for (const [id] of this.remotePlayers) {
      this._removeRemotePlayer(id);
    }
  }
}
