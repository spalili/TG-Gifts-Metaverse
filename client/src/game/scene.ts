/**
 * game/scene.ts — GameScene
 *
 * WebGLRenderer, PerspectiveCamera, game-loop, управление персонажем.
 * Физика прыжка + AABB коллизии + тени.
 */
import * as THREE from 'three';
import type { Character } from '../api/auth';
import { isGLBCharacter } from '../api/auth';
import { buildWorld, updateWorldAnimations, getCollisionShapes } from './world';
import type { CollisionShape } from './world';
import { PlayerSprite }        from './player';
import { JoystickControls }    from './controls';
import { CharacterController } from './character-controller';
import { CSS2DLabels }         from './css2d-labels';
import { chatState }           from './chat-state';
import { applyPremiumEffect, updatePremiumEffects, clearPremiumEffects }
  from './premium-effects';
import { VFXTrail } from './vfx-trail';
import type { PremiumEffectType } from './premium-effects';
import { PerkManager } from './perks/PerkManager';

// ── Константы ─────────────────────────────────────────────────────────────────
const PLAYER_SPEED    = 11; // было 7 — увеличено по запросу
const CAM_LERP        = 0.09;
const CAM_RADIUS      = 15;
const CAM_PHI_DEFAULT = Math.PI / 6;
const CAM_PHI_MIN     = 0.06;
const CAM_PHI_MAX     = 1.35;
const CAM_SENS_H      = 0.005;
const CAM_SENS_V      = 0.004;

/** Начальная скорость прыжка */
const JUMP_VELOCITY   = 10.5;
/** Ускорение свободного падения */
const GRAVITY         = 24;
/** Высота земли (Y = 0 → спрайт стоит на плоскости) */
const GROUND_Y        = 0;

export class GameScene {
  private renderer: THREE.WebGLRenderer;
  private scene:    THREE.Scene;
  private camera:   THREE.PerspectiveCamera;
  private clock:    THREE.Clock;
  private player:   PlayerSprite;
  private controls: JoystickControls;
  private stats:    { begin(): void; end(): void } | null = null;

  // ── Орбитальная камера ─────────────────────────────────────────────────────
  private camRadius = CAM_RADIUS;
  private camTheta  = 0;
  private camPhi    = CAM_PHI_DEFAULT;

  // ── Прыжок ────────────────────────────────────────────────────────────────
  /** Вертикальная скорость (единиц/с). 0 когда стоим на земле. */
  private jumpVelocity = 0;
  /** Текущая высота над землёй (абсолютная Y поверхности под ногами) */
  private jumpHeight   = GROUND_Y;
  private isGrounded   = true;

  // ── Коллизии ──────────────────────────────────────────────────────────────
  private collisionShapes: CollisionShape[] = [];

  // ── GLB-персонаж ──────────────────────────────────────────────────────────
  private charCtrl:      CharacterController | null = null;
  private _wasGrounded   = true;
  private _wasMoving     = false;
  private _playerName    = '';  // username из Telegram, для label

  // ── CSS2DRenderer (ники и бабблы) ─────────────────────────────────────────
  private _css2d: CSS2DLabels | null = null;

  // ── VFX Trail (премиум-шлейф) ─────────────────────────────────────────────
  private _vfxTrail: VFXTrail | null = null;

  // ── Premium-перки (модульная система, navешивается на любую модель) ──────
  private _perks: PerkManager | null = null;
  private _pendingPerks: string[] = [];

  // ── Кинотеатр под открытым небом ──────────────────────────────────────────
  // Тип задаётся lazy через import() чтобы не создавать circular dependency
  // и не тянуть YT IFrame API в бандл до того, как сцена реально создана.
  private _cinema: { update(pos: THREE.Vector3): void; dispose(): void } | null = null;

  /**
   * Регистрирует экземпляр AmveraServerCinema.
   * Вызывать из game/index.ts после `new AmveraServerCinema(...)`.
   * После регистрации cinema.update() будет вызываться каждый кадр.
   */
  setCinema(c: { update(pos: THREE.Vector3): void; dispose(): void }): void {
    this._cinema = c;
  }

  // ── Touch / Mouse ─────────────────────────────────────────────────────────
  private _camTouch: { id: number; x: number; y: number } | null = null;
  private _mouseDown = false;
  private _mouseLast = { x: 0, y: 0 };

  // ── Переиспользуемые векторы ──────────────────────────────────────────────
  private readonly _targetCamPos = new THREE.Vector3();
  private readonly _lookAt       = new THREE.Vector3();

  public onTick: ((delta: number) => void) | null = null;

  get sceneObj():      THREE.Scene    { return this.scene; }
  /** Камера — нужна AmveraServerCinema для world-to-screen проекции */
  get cameraObj(): THREE.PerspectiveCamera { return this.camera; }
  get playerPosition(): THREE.Vector3 { return this.player.sprite.position; }
  /** Высота поверхности под ногами (0 на земле, >0 на платформе/в прыжке).
   *  Используется мультиплеером для синхронизации Y без смещения baseY спрайта. */
  get playerY(): number { return this.jumpHeight; }

  setPlayerUsername(name: string): void {
    this._playerName = name;
    this.player.setUsername(name);
    // Если GLB-модель уже загружена — добавляем label сразу
    if (this.charCtrl) this._attachGlbLabel();
  }

  /**
   * Устанавливает активный набор премиум-перков локального игрока.
   * Можно вызывать ДО загрузки GLB — список запомнится и применится
   * автоматически когда модель загрузится.
   */
  setActivePerks(perkIds: string[]): void {
    if (this._perks) {
      this._perks.setActive(perkIds);
    } else {
      this._pendingPerks = [...perkIds];
    }
  }

  // ── Bound handlers ────────────────────────────────────────────────────────
  private readonly _onResize:        () => void;
  private readonly _onOrientation:   () => void;
  private readonly _onTouchStart:    (e: TouchEvent) => void;
  private readonly _onTouchMove:     (e: TouchEvent) => void;
  private readonly _onTouchEnd:      (e: TouchEvent) => void;
  private readonly _onMouseDown:     (e: MouseEvent) => void;
  private readonly _onMouseMove:     (e: MouseEvent) => void;
  private readonly _onMouseUp:       () => void;

  /** Coalesce-флаг: ресайз сворачивается до одного вызова за кадр */
  private _resizeRAF: number | null = null;
  /** Подписка на screen.orientation (может отсутствовать в старых WebView) */
  private _screenOrient:
    { addEventListener?: (t: string, fn: () => void) => void; removeEventListener?: (t: string, fn: () => void) => void } | null = null;

  constructor(canvas: HTMLCanvasElement, joystickZone: HTMLElement, character: Character) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias:       false,
      powerPreference: 'high-performance',
      alpha:           false,
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x0d0d1a, 1);
    // sRGB — корректное воспроизведение цветов текстур (без этого модели белые/серые)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Тени — PCFSoft для мягких краёв, на мобиле приемлемо
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type    = THREE.PCFSoftShadowMap;

    this.scene  = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 200);
    this.camera.position.set(
      0,
      CAM_RADIUS * Math.sin(CAM_PHI_DEFAULT) + 1,
      CAM_RADIUS * Math.cos(CAM_PHI_DEFAULT),
    );
    this.camera.lookAt(0, 1, 0);

    buildWorld(this.scene);
    this.collisionShapes = getCollisionShapes();
    this.clock    = new THREE.Clock();
    this.player   = new PlayerSprite(this.scene, character);
    this.controls = new JoystickControls(joystickZone);

    // ── CSS2DLabels (поверх canvas) ───────────────────────────────────────
    const appEl = canvas.parentElement;
    if (appEl) {
      this._css2d = new CSS2DLabels(appEl);
    }

    // ── GLB-персонаж: скрываем спрайт и загружаем 3D-модель ──────────────
    if (isGLBCharacter(character)) {
      this.player.sprite.visible = false;
      this.charCtrl = new CharacterController(character);
      this.scene.add(this.charCtrl.group);
      this.charCtrl.load()
        .then(() => {
          // После загрузки прикрепляем CSS2D-лейбл если ник уже известен
          if (this._playerName) this._attachGlbLabel();
          // Агент: применяем prism-эффект сразу после загрузки модели.
          // Это компилирует шейдер на GPU ещё до первых кадров движения,
          // устраняя freeze который возникал при отложенном setTimeout(800ms).
          if (character === 'suit') {
            this.setPremiumEffect('prism');
            // Принудительная компиляция шейдера прямо сейчас,
            // чтобы избежать одно-кадрового фриза при первом рендере с новым материалом
            this.renderer.compile(this.scene, this.camera);
          }

          // Premium-перки: создаём менеджер на группе модели и применяем
          // отложенный список (если успели запросить setActivePerks до загрузки).
          if (this.charCtrl) {
            this._perks = new PerkManager(this.charCtrl.group, this.scene, true);
            if (this._pendingPerks.length > 0) {
              this._perks.setActive(this._pendingPerks);
              this._pendingPerks = [];
            }
          }
        })
        .catch(err =>
          console.warn('[CharacterController] Не удалось загрузить модель:', err),
        );
    }

    this.initStats();

    // ── Bind ─────────────────────────────────────────────────────────────
    // Coalesce resize → один _handleResize за кадр (важно при rapid orientation flip)
    this._onResize = (): void => {
      if (this._resizeRAF !== null) return;
      this._resizeRAF = requestAnimationFrame(() => {
        this._resizeRAF = null;
        this._handleResize();
      });
    };

    // orientationchange срабатывает раньше, чем visualViewport обновляет размеры.
    // Делаем двойной RAF + fallback на 250ms, чтобы поймать финальные размеры.
    this._onOrientation = (): void => {
      requestAnimationFrame(() => requestAnimationFrame(() => this._handleResize()));
      setTimeout(() => this._handleResize(), 250);
    };

    this._onTouchStart = (e: TouchEvent) => {
      // Заморозка при активном чате (ТЗ §3: isChatting flag)
      if (chatState.isChatting) return;
      for (const t of Array.from(e.changedTouches)) {
        if (this._camTouch) break;
        if (t.clientX > window.innerWidth / 2) {
          this._camTouch = { id: t.identifier, x: t.clientX, y: t.clientY };
        }
      }
    };

    this._onTouchMove = (e: TouchEvent) => {
      if (!this._camTouch) return;
      if (chatState.isChatting) { this._camTouch = null; return; }
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this._camTouch.id) continue;
        const dx = t.clientX - this._camTouch.x;
        const dy = t.clientY - this._camTouch.y;
        this._camTouch.x = t.clientX;
        this._camTouch.y = t.clientY;
        this._rotateCamera(dx, dy);
        break;
      }
    };

    this._onTouchEnd = (e: TouchEvent) => {
      if (!this._camTouch) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this._camTouch.id) { this._camTouch = null; break; }
      }
    };

    this._onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || e.clientX <= window.innerWidth / 2) return;
      this._mouseDown = true;
      this._mouseLast = { x: e.clientX, y: e.clientY };
    };

    this._onMouseMove = (e: MouseEvent) => {
      if (!this._mouseDown) return;
      const dx = e.clientX - this._mouseLast.x;
      const dy = e.clientY - this._mouseLast.y;
      this._mouseLast = { x: e.clientX, y: e.clientY };
      this._rotateCamera(dx, dy);
    };

    this._onMouseUp = () => { this._mouseDown = false; };

    window.addEventListener('resize',               this._onResize,      { passive: true });
    window.addEventListener('orientationchange',    this._onOrientation, { passive: true });
    // visualViewport.resize ловит появление клавиатуры и реальный поворот в WebView
    window.visualViewport?.addEventListener('resize', this._onResize);
    // screen.orientation.change — самое надёжное событие поворота
    this._screenOrient = (screen as Screen & { orientation?: typeof screen.orientation }).orientation ?? null;
    this._screenOrient?.addEventListener?.('change', this._onOrientation);

    canvas.addEventListener('touchstart',  this._onTouchStart,  { passive: true });
    canvas.addEventListener('touchmove',   this._onTouchMove,   { passive: true });
    canvas.addEventListener('touchend',    this._onTouchEnd,    { passive: true });
    canvas.addEventListener('touchcancel', this._onTouchEnd,    { passive: true });

    canvas.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mouseup',   this._onMouseUp);

    this._showCameraHint(canvas.parentElement);

    this.renderer.setAnimationLoop(this._tick.bind(this));
  }

  // ── Прыжок (вызывается из index.ts по кнопке) ─────────────────────────────
  /**
   * Запрашивает прыжок. Возвращает true если прыжок был выполнен
   * (персонаж на земле), false если уже в воздухе.
   */
  requestJump(): boolean {
    if (!this.isGrounded) return false;
    this.jumpVelocity = JUMP_VELOCITY;
    this.isGrounded   = false;
    return true;
  }

  // ── Коллизии: найти высоту поверхности под точкой XZ ─────────────────────
  /**
   * Возвращает наибольшую Y поверхности (платформа / рампа / земля),
   * на которой может стоять игрок в позиции (x, z).
   */
  private _groundYAt(x: number, z: number): number {
    const R  = 0.45; // радиус «ног» игрока
    let gY   = GROUND_Y;

    for (const s of this.collisionShapes) {
      if (s.type === 'platform') {
        if (x > s.minX - R && x < s.maxX + R &&
            z > s.minZ - R && z < s.maxZ + R) {
          if (s.topY > gY) gY = s.topY;
        }
      } else if (s.type === 'ramp') {
        if (x > s.minX - R && x < s.maxX + R &&
            z > s.minZ        && z < s.maxZ) {
          const t    = Math.max(0, Math.min(1, (z - s.minZ) / (s.maxZ - s.minZ)));
          const rY   = s.yAtMinZ + t * (s.yAtMaxZ - s.yAtMinZ);
          if (rY > gY) gY = rY;
        }
      }
    }
    return gY;
  }

  // ── Коллизии: сдвиг XZ с учётом стен ─────────────────────────────────────
  /**
   * Принимает текущую позицию (ox, oz) и желаемую (nx, nz).
   * Возвращает скорректированную (x, z), не входящую в BoxWall / CylinderWall.
   * playerY — текущая высота игрока (чтобы игнорировать стены выше головы).
   */
  private _resolveWalls(
    ox: number, oz: number,
    nx: number, nz: number,
    playerY: number,
  ): { x: number; z: number } {
    const R  = 0.45;
    let rx   = nx;
    let rz   = nz;

    for (const s of this.collisionShapes) {

      // ── CylinderWall ──────────────────────────────────────────────────────
      if (s.type === 'cylinder') {
        if (playerY > s.maxY + R || playerY + 2.0 < s.minY) continue;
        const dx   = rx - s.cx;
        const dz   = rz - s.cz;
        const dist = Math.sqrt(dx * dx + dz * dz);
        const min  = s.radius + R;
        if (dist < min && dist > 0.001) {
          const sc = min / dist;
          rx = s.cx + dx * sc;
          rz = s.cz + dz * sc;
        }
        continue;
      }

      // ── BoxWall ───────────────────────────────────────────────────────────
      if (s.type === 'boxwall') {
        if (playerY > s.maxY + R || playerY + 2.0 < s.minY) continue;
        const eMinX = s.minX - R, eMaxX = s.maxX + R;
        const eMinZ = s.minZ - R, eMaxZ = s.maxZ + R;

        // Тест X: новый X, старый Z
        if (rx > eMinX && rx < eMaxX && oz > eMinZ && oz < eMaxZ) {
          rx = nx > ox ? eMinX : eMaxX;
        }
        // Тест Z: (возможно исправленный) X, новый Z
        if (rx > eMinX && rx < eMaxX && rz > eMinZ && rz < eMaxZ) {
          rz = nz > oz ? eMinZ : eMaxZ;
        }
      }
    }

    return { x: rx, z: rz };
  }

  // ── Вращение камеры ───────────────────────────────────────────────────────
  private _rotateCamera(dx: number, dy: number): void {
    this.camTheta -= dx * CAM_SENS_H;
    this.camPhi    = Math.max(CAM_PHI_MIN,
                    Math.min(CAM_PHI_MAX, this.camPhi - dy * CAM_SENS_V));
  }

  // ── Game loop ─────────────────────────────────────────────────────────────
  private _tick(): void {
    const delta = Math.min(this.clock.getDelta(), 0.05);

    this.stats?.begin();

    const { x: jx, z: jz } = this.controls.velocity;
    const isMoving = this.controls.isMoving;

    // ── Движение XZ ──────────────────────────────────────────────────────
    let worldMoveX = 0;
    let worldMoveZ = 0;

    const oldX = this.player.sprite.position.x;
    const oldZ = this.player.sprite.position.z;

    if (isMoving) {
      worldMoveX =  jx * Math.cos(this.camTheta) + jz * Math.sin(this.camTheta);
      worldMoveZ = -jx * Math.sin(this.camTheta) + jz * Math.cos(this.camTheta);
    }

    let newX = oldX + worldMoveX * PLAYER_SPEED * delta;
    let newZ = oldZ + worldMoveZ * PLAYER_SPEED * delta;

    // XZ коллизии со стенами и цилиндрами
    const resolved = this._resolveWalls(oldX, oldZ, newX, newZ, this.jumpHeight);
    newX = resolved.x;
    newZ = resolved.z;

    this.player.sprite.position.x = newX;
    this.player.sprite.position.z = newZ;

    // ── Физика прыжка с поддержкой платформ (ось Y) ───────────────────────
    if (this.isGrounded) {
      // Проверяем: не ушёл ли пол из-под ног (шаг с платформы)
      const gY = this._groundYAt(newX, newZ);
      if (gY < this.jumpHeight - 0.1) {
        // Пол пропал — начинаем падение
        this.isGrounded   = false;
        this.jumpVelocity = 0;
      } else {
        // Следуем за поверхностью (рампа / земля)
        this.jumpHeight = gY;
      }
    }

    if (!this.isGrounded) {
      this.jumpVelocity -= GRAVITY * delta;
      const prevH = this.jumpHeight;
      const nextH = prevH + this.jumpVelocity * delta;

      // Ищем поверхность, через которую пролетаем снизу вниз
      let landY    = -Infinity;
      const R      = 0.45;

      // Земля (нижний предел)
      if (prevH >= GROUND_Y && nextH <= GROUND_Y) {
        landY = GROUND_Y;
      }

      // Платформы и рампы
      for (const s of this.collisionShapes) {
        let sY: number | null = null;

        if (s.type === 'platform') {
          if (newX > s.minX - R && newX < s.maxX + R &&
              newZ > s.minZ - R && newZ < s.maxZ + R) {
            sY = s.topY;
          }
        } else if (s.type === 'ramp') {
          if (newX > s.minX - R && newX < s.maxX + R &&
              newZ > s.minZ      && newZ < s.maxZ) {
            const t = Math.max(0, Math.min(1, (newZ - s.minZ) / (s.maxZ - s.minZ)));
            sY = s.yAtMinZ + t * (s.yAtMaxZ - s.yAtMinZ);
          }
        }

        // Приземляемся, если пересекаем поверхность сверху вниз
        if (sY !== null && prevH >= sY - 0.05 && nextH <= sY) {
          if (sY > landY) landY = sY;
        }
      }

      if (landY > -Infinity) {
        // Приземление!
        this.jumpHeight   = landY;
        this.jumpVelocity = 0;
        this.isGrounded   = true;
      } else {
        this.jumpHeight = nextH;
      }
    }

    // Применяем высоту к спрайту
    const baseY = 1.2;
    this.player.sprite.position.y = baseY + this.jumpHeight;

    // ── Определяем вид сзади ──────────────────────────────────────────────
    // Камера находится в направлении (sin θ, cos θ) от игрока в XZ.
    // Если персонаж движется в противоположную сторону — показываем спину.
    const isBackView = isMoving && (
      worldMoveX * Math.sin(this.camTheta) + worldMoveZ * Math.cos(this.camTheta) < -0.3
    );

    // ── Обновление анимации спрайта ───────────────────────────────────────
    this.player.update(delta, isMoving, worldMoveX, isBackView);

    // ── GLB-персонаж: синхронизация позиции, поворота и анимаций ─────────
    if (this.charCtrl) {
      // Позиция: прижимаем к поверхности (jumpHeight = Y поверхности)
      const sp = this.player.sprite.position;
      this.charCtrl.group.position.set(sp.x, this.jumpHeight, sp.z);

      // Поворот к направлению движения
      if (isMoving && (Math.abs(worldMoveX) > 0.01 || Math.abs(worldMoveZ) > 0.01)) {
        this.charCtrl.group.rotation.y = Math.atan2(worldMoveX, worldMoveZ);
      }

      // Переходы анимации
      const justJumped  = !this.isGrounded && this._wasGrounded;
      const justLanded  =  this.isGrounded && !this._wasGrounded;
      const moveChanged =  isMoving !== this._wasMoving;

      if (justJumped) {
        this.charCtrl.jump();
      } else if (justLanded || (this.isGrounded && moveChanged)) {
        if (isMoving) this.charCtrl.walk();
        else          this.charCtrl.idle();
      }

      this._wasGrounded = this.isGrounded;
      this._wasMoving   = isMoving;
      this.charCtrl.update(delta);
    }

    // ── Орбитальная камера ────────────────────────────────────────────────
    const px = this.player.sprite.position.x;
    const py = this.player.sprite.position.y;
    const pz = this.player.sprite.position.z;

    this._targetCamPos.set(
      px + this.camRadius * Math.sin(this.camTheta) * Math.cos(this.camPhi),
      py + this.camRadius * Math.sin(this.camPhi) + 1,
      pz + this.camRadius * Math.cos(this.camTheta) * Math.cos(this.camPhi),
    );
    this.camera.position.lerp(this._targetCamPos, CAM_LERP);

    this._lookAt.set(px, py + 1, pz);
    this.camera.lookAt(this._lookAt);

    updateWorldAnimations(this.clock.elapsedTime);

    // ── Обновляем премиум-шейдеры ────────────────────────────────────────
    updatePremiumEffects(this.clock.elapsedTime);

    // ── VFX Trail (шлейф при беге) ────────────────────────────────────────
    if (this._vfxTrail) {
      this._vfxTrail.update(delta, this.player.sprite.position, isMoving);
    }

    // ── Premium-перки (Aurora/Aura/Trail/Crystals/Titan) ──────────────────
    // Позиция = группа GLB-персонажа (lerp-привязана к sprite в блоке выше).
    if (this._perks && this.charCtrl) {
      this._perks.update(delta, this.charCtrl.group.position, isMoving);
    }

    this.onTick?.(delta);

    this.renderer.render(this.scene, this.camera);

    // ── CSS2DRenderer (ники и бабблы — строго после WebGL рендера) ───────
    this._css2d?.render(this.scene, this.camera);

    // ── Кинотеатр: update() двигает HTML-оверлей через world-to-screen ──────
    this._cinema?.update(this.playerPosition);

    this.stats?.end();
  }

  // ── Ник над GLB-персонажем через CSS2DRenderer (ТЗ §3) ──────────────────
  private _attachGlbLabel(): void {
    if (!this.charCtrl || !this._playerName || !this._css2d) return;

    // Удаляем старый label если есть (CSS2DObject или THREE.Sprite)
    const old = this.charCtrl.group.getObjectByName('__playerLabel');
    if (old) this.charCtrl.group.remove(old);

    // Создаём CSS2DObject — HTML поверх 3D
    const labelObj = this._css2d.createNameLabel(this._playerName);
    labelObj.name = '__playerLabel';
    labelObj.position.set(0, 3.4, 0); // выше головы персонажа
    this.charCtrl.group.add(labelObj);
  }

  /**
   * Показать CSS2D-баббл с сообщением над головой персонажа.
   * Вызывается из GameChat через onBubble колбэк.
   */
  showChatBubble(text: string): void {
    if (!this.charCtrl || !this._css2d) return;
    this._css2d.spawnBubble(this.charCtrl.group, text, 3.9);
  }

  /**
   * Применить премиум-эффект к персонажу + запустить VFX шлейф.
   */
  setPremiumEffect(effect: PremiumEffectType | null): void {
    if (!this.charCtrl) return;

    if (effect) {
      applyPremiumEffect(this.charCtrl.group, effect);
      // Запускаем шлейф
      if (!this._vfxTrail) {
        const trailType = effect === 'cyberpunk' ? 'digital' : (effect === 'gold' || effect === 'prism') ? 'stars' : 'sparks';
        this._vfxTrail = new VFXTrail(this.scene, trailType);
      }
    } else {
      // Снимаем эффект
      clearPremiumEffects();
      this._vfxTrail?.dispose();
      this._vfxTrail = null;
    }
  }

  // ── Resize ────────────────────────────────────────────────────────────────
  private _handleResize(): void {
    // visualViewport даёт реальный размер с учётом мобильной клавиатуры,
    // если он доступен — предпочитаем его.
    const vv = window.visualViewport;
    const w = Math.round(vv?.width  ?? window.innerWidth);
    const h = Math.round(vv?.height ?? window.innerHeight);
    if (w === 0 || h === 0) return;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // updateStyle=true (по умолчанию) — обновляем inline CSS canvas,
    // иначе после поворота экрана canvas.style.width/height остаются старыми
    // и половина экрана визуально пропадает.
    this.renderer.setSize(w, h);
    this._css2d?.resize(w, h);
  }

  // ── Camera hint ───────────────────────────────────────────────────────────
  private _showCameraHint(container: HTMLElement | null): void {
    if (!container) return;
    const hint = document.createElement('div');
    hint.id = 'camera-hint';
    hint.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="3"/>
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
        <path d="M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M16.3 7.7l2.1-2.1M5.6 18.4l2.1-2.1"/>
      </svg>
      <span>Тяни для вращения</span>
    `;
    Object.assign(hint.style, {
      position: 'absolute', right: '16px', bottom: '72px',
      display: 'flex', alignItems: 'center', gap: '6px',
      color: 'rgba(255,255,255,0.45)', fontSize: '12px',
      fontFamily: 'system-ui, sans-serif', pointerEvents: 'none',
      zIndex: '10', userSelect: 'none', transition: 'opacity 0.5s',
    });
    container.appendChild(hint);
    setTimeout(() => { hint.style.opacity = '0'; }, 4000);
    setTimeout(() => { hint.remove(); }, 4500);
  }

  // ── Stats.js ──────────────────────────────────────────────────────────────
  private async initStats(): Promise<void> {
    if (!new URLSearchParams(location.search).has('stats')) return;
    try {
      const { default: Stats } = await import('stats.js');
      const s = new Stats();
      s.showPanel(0);
      Object.assign(s.dom.style, {
        position: 'absolute', top: '12px', right: '12px', left: 'auto', zIndex: '100',
      });
      document.getElementById('app')?.appendChild(s.dom);
      this.stats = s;
    } catch { console.warn('[Stats] stats.js не загрузился'); }
  }

  // ── Dispose ───────────────────────────────────────────────────────────────
  dispose(): void {
    this.renderer.setAnimationLoop(null);
    if (this._resizeRAF !== null) cancelAnimationFrame(this._resizeRAF);

    window.removeEventListener('resize',               this._onResize);
    window.removeEventListener('orientationchange',    this._onOrientation);
    window.visualViewport?.removeEventListener('resize', this._onResize);
    this._screenOrient?.removeEventListener?.('change', this._onOrientation);
    window.removeEventListener('mousemove',            this._onMouseMove);
    window.removeEventListener('mouseup',              this._onMouseUp);

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('touchstart',  this._onTouchStart);
    canvas.removeEventListener('touchmove',   this._onTouchMove);
    canvas.removeEventListener('touchend',    this._onTouchEnd);
    canvas.removeEventListener('touchcancel', this._onTouchEnd);
    canvas.removeEventListener('mousedown',   this._onMouseDown);

    this.controls.dispose();
    this.player.dispose();
    this._perks?.dispose();
    this._perks = null;
    this.charCtrl?.dispose();
    this._css2d?.dispose();
    this._vfxTrail?.dispose();
    // Кинотеатр: освобождаем iframe и CSS3D-слой
    this._cinema?.dispose();
    clearPremiumEffects();

    this.scene.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
        else obj.material.dispose();
      }
    });

    this.renderer.dispose();
  }
}
