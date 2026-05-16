/**
 * game/character-controller.ts — Контроллер 3D-персонажа
 *
 * Загружает GLB-модель через GLTFLoader, создаёт AnimationMixer и
 * предоставляет удобный API для управления анимациями.
 *
 * Все 17 анимаций, найденных в моделях:
 *   Idle | Walk | Run | Jump | Death | Defeat | Victory
 *   Punch | SwordSlash | PickUp | RecieveHit | Roll
 *   Run_Carry | Shoot_OneHanded | SitDown | StandUp | Walk_Carry
 *
 * Корневая кость: CharacterArmature
 * Меш: Cube.004
 *
 * ────────────────────────────────────────────────────────────────────────────
 *  Пример использования в GameScene:
 * ────────────────────────────────────────────────────────────────────────────
 *
 *   import { CharacterController, type GLBCharacter } from './character-controller';
 *
 *   // В конструкторе сцены:
 *   this.charCtrl = new CharacterController('ninja');
 *   await this.charCtrl.load();
 *   this.charCtrl.group.position.set(0, 0, 0);
 *   this.charCtrl.group.scale.setScalar(1.0);
 *   scene.add(this.charCtrl.group);
 *
 *   // В игровом цикле (requestAnimationFrame):
 *   this.charCtrl.update(delta);
 *
 *   // Управление анимациями:
 *   if (isMoving) this.charCtrl.walk();
 *   else          this.charCtrl.idle();
 *
 *   if (jumpPressed) this.charCtrl.jump();  // авто-возврат к idle
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLBCharacter } from '../api/auth';

export type { GLBCharacter };

// ── Типы ─────────────────────────────────────────────────────────────────────

/** Все 17 анимаций, зашитых в GLB-файлы */
export type CharacterAnimation =
  | 'Idle'
  | 'Walk'
  | 'Run'
  | 'Jump'
  | 'Death'
  | 'Defeat'
  | 'Victory'
  | 'Punch'
  | 'SwordSlash'
  | 'PickUp'
  | 'RecieveHit'
  | 'Roll'
  | 'Run_Carry'
  | 'Shoot_OneHanded'
  | 'SitDown'
  | 'StandUp'
  | 'Walk_Carry';

/** Мета-информация о персонаже (для UI) */
export interface GLBCharacterInfo {
  id:          GLBCharacter;
  name:        string;
  description: string;
  accentColor: string;  // HEX для подсветки карточки
  emoji:       string;
  scale:       number;  // масштаб модели на подиуме / в игре
}

// ── Справочник персонажей ─────────────────────────────────────────────────────

export const GLB_CHARACTER_INFO: Record<GLBCharacter, GLBCharacterInfo> = {
  suit: {
    id:          'suit',
    name:        'Агент',
    description: 'Элегантный агент TON. Доступен всем — достаточно аккаунта Telegram.',
    accentColor: '#8855ff',
    emoji:       '🕴️',
    scale:       2.0,
  },
  blue_soldier: {
    id:          'blue_soldier',
    name:        'Синий Солдат',
    description: 'Элитный боец TON-армии. Мастер стрельбы и рукопашного боя.',
    accentColor: '#0098ea',
    emoji:       '💙',
    scale:       1.0,
  },
  kimono: {
    id:          'kimono',
    name:        'Кимоно',
    description: 'Загадочный воин Востока. Сила и изящество в каждом движении.',
    accentColor: '#e06b1a',
    emoji:       '🎌',
    scale:       1.0,
  },
  ninja: {
    id:          'ninja',
    name:        'Ниндзя',
    description: 'Тень TON-метавселенной. Молниеносные атаки из темноты.',
    accentColor: '#7b68ee',
    emoji:       '🥷',
    scale:       1.0,
  },
  viking: {
    id:          'viking',
    name:        'Викинг',
    description: 'Непобедимый северный воин. Сила горы, ярость бури.',
    accentColor: '#c0a020',
    emoji:       '⚔️',
    scale:       1.05,
  },
  wizard: {
    id:          'wizard',
    name:        'Волшебник',
    description: 'Хранитель блокчейн-магии. Повелитель смарт-контрактов.',
    accentColor: '#00d4b8',
    emoji:       '🧙',
    scale:       1.0,
  },
};

/** Пути до GLB-файлов (относительно /public) */
const GLB_PATHS: Record<GLBCharacter, string> = {
  suit:         '/models/character/Suit_Male-v1.glb',
  blue_soldier: '/models/character/BlueSoldier_Female-v1.glb',
  kimono:       '/models/character/Kimono_Male-v1.glb',
  ninja:        '/models/character/Ninja_Male_Hair-v2.glb',
  viking:       '/models/character/VikingHelmet-v3.glb',
  wizard:       '/models/character/Wizard-v4.glb',
};

// ── Класс ─────────────────────────────────────────────────────────────────────

export class CharacterController {
  // ── Публичные поля ──────────────────────────────────────────────────────────

  /**
   * THREE.Group, содержащий всю модель.
   * Добавьте его в сцену: scene.add(controller.group)
   */
  public readonly group = new THREE.Group();

  // ── Приватное состояние ─────────────────────────────────────────────────────

  private mixer:         THREE.AnimationMixer | null = null;
  private clips:         Map<string, THREE.AnimationClip> = new Map();
  /** standard-name → реальное имя клипа в модели */
  private animAliases:   Map<string, string> = new Map();
  private currentAction: THREE.AnimationAction | null = null;
  private currentAnim    = '';
  private _loaded        = false;

  /** Один экземпляр загрузчика на всё приложение */
  private static readonly _loader = new GLTFLoader();

  // ── Конструктор ─────────────────────────────────────────────────────────────

  /**
   * @param character  Какой из 6 персонажей загружать
   * @param onLoaded   Колбэк после завершения загрузки (опционально)
   */
  constructor(
    private readonly character: GLBCharacter,
    private readonly onLoaded?: () => void,
  ) {}

  // ── Загрузка ────────────────────────────────────────────────────────────────

  /**
   * Асинхронно загружает GLB, настраивает тени и сразу запускает Idle.
   * Вызовите один раз при инициализации сцены.
   *
   * @example
   *   await controller.load();
   *   scene.add(controller.group);
   */
  async load(): Promise<void> {
    const path = GLB_PATHS[this.character];

    const gltf = await CharacterController._loader.loadAsync(path);

    // Включаем тени и исправляем цветовые пространства для всех мешей/материалов
    gltf.scene.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow    = true;
      obj.receiveShadow = true;

      const mats = Array.isArray(obj.material)
        ? obj.material as THREE.Material[]
        : [obj.material as THREE.Material];

      for (const mat of mats) {
        // MeshStandardMaterial (PBR — GLB-стандарт)
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.envMapIntensity = 1.2;
          // Корректируем colorSpace всех текстур чтобы модель не была белой/серой
          if (mat.map)          { mat.map.colorSpace          = THREE.SRGBColorSpace; mat.map.needsUpdate = true; }
          if (mat.emissiveMap)  { mat.emissiveMap.colorSpace  = THREE.SRGBColorSpace; mat.emissiveMap.needsUpdate = true; }
          if (mat.aoMap)        { mat.aoMap.colorSpace        = THREE.LinearSRGBColorSpace; }
          if (mat.roughnessMap) { mat.roughnessMap.colorSpace = THREE.LinearSRGBColorSpace; }
          if (mat.metalnessMap) { mat.metalnessMap.colorSpace = THREE.LinearSRGBColorSpace; }
          if (mat.normalMap)    { mat.normalMap.colorSpace    = THREE.LinearSRGBColorSpace; }
        }
        // MeshPhongMaterial (старый экспортёр)
        if (mat instanceof THREE.MeshPhongMaterial) {
          if ((mat as THREE.MeshPhongMaterial).map) {
            const m = (mat as THREE.MeshPhongMaterial).map!;
            m.colorSpace  = THREE.SRGBColorSpace;
            m.needsUpdate = true;
          }
        }
        mat.needsUpdate = true;
      }
    });

    this.group.add(gltf.scene);

    // Применяем масштаб персонажа из справочника
    this.group.scale.setScalar(this.info.scale);

    // AnimationMixer привязываем к корневой сцене модели
    this.mixer = new THREE.AnimationMixer(gltf.scene);

    // Регистрируем все клипы по имени
    for (const clip of gltf.animations) {
      this.clips.set(clip.name, clip);
    }

    // Строим таблицу алиасов: стандартное имя → реальное имя в модели
    this._buildAnimAliases();

    this._loaded = true;

    if (gltf.animations.length > 0) {
      console.log(`[CharacterController] ${this.character} анимации:`, [...this.clips.keys()]);
    }

    // ── Автоматически запускаем Idle (с fuzzy-поиском) ────────────────────
    this.play('Idle', 0);

    this.onLoaded?.();
  }

  /**
   * Строит таблицу алиасов стандартных имён к реальным именам клипов.
   * Порядок поиска для каждого стандартного имени:
   *   1. Точное совпадение
   *   2. Case-insensitive
   *   3. Суффикс через "|" — например "Armature|Idle"
   *   4. Содержит ключевое слово
   */
  private _buildAnimAliases(): void {
    const STANDARD = [
      'Idle', 'Walk', 'Run', 'Jump', 'Death', 'Defeat',
      'Victory', 'Punch', 'SwordSlash', 'PickUp', 'RecieveHit',
      'Roll', 'Run_Carry', 'Shoot_OneHanded', 'SitDown', 'StandUp', 'Walk_Carry',
    ];
    const keys = [...this.clips.keys()];

    for (const std of STANDARD) {
      const lower = std.toLowerCase();

      const found =
        // 1. Точное
        keys.find(k => k === std) ??
        // 2. Case-insensitive
        keys.find(k => k.toLowerCase() === lower) ??
        // 3. Суффикс через | (Armature|Idle, CharacterArmature|Walk, …)
        keys.find(k => k.toLowerCase().endsWith('|' + lower)) ??
        // 4. Содержит
        keys.find(k => k.toLowerCase().includes(lower));

      if (found) this.animAliases.set(std, found);
    }

    // Если для Idle ничего не нашли — берём первый доступный клип
    if (!this.animAliases.has('Idle') && keys.length > 0) {
      this.animAliases.set('Idle', keys[0]);
      console.warn(`[CharacterController] ${this.character}: 'Idle' не найден, fallback → '${keys[0]}'`);
    }
    // Если Walk не нашли — используем Idle
    if (!this.animAliases.has('Walk') && this.animAliases.has('Idle')) {
      this.animAliases.set('Walk', this.animAliases.get('Idle')!);
    }
  }

  // ── Игровой цикл ────────────────────────────────────────────────────────────

  /**
   * Обновляет AnimationMixer.
   * Вызывайте каждый кадр в requestAnimationFrame / game loop.
   *
   * @param delta  Время кадра в секундах (из THREE.Clock.getDelta())
   *
   * @example
   *   // В _tick() вашей GameScene:
   *   this.charCtrl.update(delta);
   */
  update(delta: number): void {
    this.mixer?.update(delta);
  }

  // ── Управление анимациями ───────────────────────────────────────────────────

  /**
   * Воспроизвести любую анимацию по имени с crossFade.
   * Если анимация уже играет — ничего не происходит.
   *
   * @param name          Имя анимации (одно из CharacterAnimation)
   * @param fadeDuration  Длительность crossFade в секундах (по умолчанию 0.2)
   */
  play(name: CharacterAnimation | string, fadeDuration = 0.2): void {
    if (!this.mixer || !this._loaded) return;
    if (name === this.currentAnim) return;

    // Резолвим через алиасы: сначала alias-таблица, потом прямой поиск
    const resolvedName = this.animAliases.get(name) ?? name;
    const clip = this.clips.get(resolvedName);
    if (!clip) {
      // Последний шанс: первый доступный клип
      const fallback = [...this.clips.values()][0];
      if (!fallback) return;
      console.warn(`[CharacterController] '${name}' не найдена в '${this.character}', fallback → первый клип`);
      // Используем fallback
      const fbAction = this.mixer.clipAction(fallback);
      fbAction.reset().setEffectiveTimeScale(1).setEffectiveWeight(1);
      if (this.currentAction && fadeDuration > 0) fbAction.crossFadeFrom(this.currentAction, fadeDuration, true);
      fbAction.play();
      this.currentAction = fbAction;
      this.currentAnim   = name;
      return;
    }

    const next = this.mixer.clipAction(clip);
    next
      .reset()
      .setEffectiveTimeScale(1)
      .setEffectiveWeight(1);

    if (this.currentAction && fadeDuration > 0) {
      next.crossFadeFrom(this.currentAction, fadeDuration, true);
    }

    next.play();
    this.currentAction = next;
    this.currentAnim   = name;
  }

  // ── Shortcut-методы ─────────────────────────────────────────────────────────

  /** Анимация покоя */
  idle(): void {
    this.play('Idle', 0.3);
  }

  /** Ходьба */
  walk(): void {
    this.play('Walk', 0.2);
  }

  /** Бег */
  run(): void {
    this.play('Run', 0.2);
  }

  /**
   * Прыжок.
   * LoopOnce — по завершении автоматически возвращается к idle().
   */
  jump(): void {
    if (!this.mixer || !this._loaded) return;
    const jumpName = this.animAliases.get('Jump') ?? 'Jump';
    const clip = this.clips.get(jumpName);
    if (!clip) { this.idle(); return; } // нет прыжка — остаёмся в idle

    // Сохраняем ссылку на текущее действие для crossFade
    const prevAction = this.currentAction;

    const jumpAction = this.mixer.clipAction(clip);
    jumpAction
      .reset()
      .setEffectiveTimeScale(1)
      .setEffectiveWeight(1)
      .setLoop(THREE.LoopOnce, 1);
    jumpAction.clampWhenFinished = true;

    if (prevAction) jumpAction.crossFadeFrom(prevAction, 0.1, true);

    jumpAction.play();
    this.currentAction = jumpAction;
    this.currentAnim   = 'Jump';

    // Слушаем конец анимации — возвращаемся к idle
    const onFinished = (e: { action: THREE.AnimationAction }): void => {
      if (e.action !== jumpAction) return;
      this.mixer!.removeEventListener('finished', onFinished);
      this.currentAnim = '';  // сброс чтобы idle() сработал
      this.idle();
    };
    this.mixer.addEventListener('finished', onFinished);
  }

  /** Победная анимация */
  victory(): void {
    this.play('Victory', 0.3);
  }

  /** Удар кулаком */
  punch(): void {
    this._playOnce('Punch', 0.15);
  }

  /** Удар мечом */
  swordSlash(): void {
    this._playOnce('SwordSlash', 0.12);
  }

  /** Перекат */
  roll(): void {
    this._playOnce('Roll', 0.1);
  }

  /** Анимация получения урона */
  hit(): void {
    this._playOnce('RecieveHit', 0.1);
  }

  /** Анимация смерти (LoopOnce, не возвращается) */
  death(): void {
    if (!this.mixer || !this._loaded) return;
    const clip = this.clips.get('Death');
    if (!clip) return;
    const action = this.mixer.clipAction(clip);
    action.reset()
      .setEffectiveTimeScale(1)
      .setEffectiveWeight(1)
      .setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    if (this.currentAction) action.crossFadeFrom(this.currentAction, 0.2, true);
    action.play();
    this.currentAction = action;
    this.currentAnim   = 'Death';
  }

  // ── Геттеры ─────────────────────────────────────────────────────────────────

  /** true если GLB загружен и готов */
  get isLoaded(): boolean { return this._loaded; }

  /** Имя текущей активной анимации */
  get currentAnimation(): string { return this.currentAnim; }

  /** Список всех доступных анимаций в загруженной модели */
  get availableAnimations(): string[] { return [...this.clips.keys()]; }

  /** Мета-информация персонажа */
  get info(): GLBCharacterInfo { return GLB_CHARACTER_INFO[this.character]; }

  // ── Вспомогательные ─────────────────────────────────────────────────────────

  /**
   * Воспроизводит анимацию один раз (LoopOnce),
   * затем автоматически возвращается к предыдущей.
   */
  private _playOnce(name: CharacterAnimation | string, fadeIn = 0.15): void {
    if (!this.mixer || !this._loaded) return;
    const resolvedName = this.animAliases.get(name) ?? name;
    const clip = this.clips.get(resolvedName);
    if (!clip) return;

    const prevAction = this.currentAction;
    const prevName   = this.currentAnim;

    const action = this.mixer.clipAction(clip);
    action.reset()
      .setEffectiveTimeScale(1)
      .setEffectiveWeight(1)
      .setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;

    if (prevAction) action.crossFadeFrom(prevAction, fadeIn, true);

    action.play();
    this.currentAction = action;
    this.currentAnim   = name;

    const onFinished = (e: { action: THREE.AnimationAction }): void => {
      if (e.action !== action) return;
      this.mixer!.removeEventListener('finished', onFinished);
      this.currentAnim = '';  // сброс чтобы play() с тем же именем сработал
      this.play(prevName, 0.2);
    };
    this.mixer.addEventListener('finished', onFinished);
  }

  // ── Dispose ─────────────────────────────────────────────────────────────────

  /** Освобождает все ресурсы THREE.js */
  dispose(): void {
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.clips.clear();
    this.currentAction = null;

    this.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach(m => m.dispose());
        } else {
          (obj.material as THREE.Material).dispose();
        }
      }
    });

    this.group.removeFromParent();
    this._loaded = false;
  }
}
