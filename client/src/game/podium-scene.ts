/**
 * game/podium-scene.ts — 3D Подиум / Гардероб
 *
 * Согласно ТЗ:
 *   "При старте приложения игрок попадает на изолированную 3D-сцену
 *   (3D-Подиум / Гардероб) перед выходом в общий мир."
 *
 * Особенности:
 *   - В центре — анимированный светящийся диск с Idle-персонажем
 *   - Камера совершает медленный круговой облёт
 *   - EffectComposer с UnrealBloomPass (имитация DoF-свечения)
 *   - Смена персонажа через CharacterLoader (полная VRAM-оптимизация)
 */

import * as THREE from 'three';
import { EffectComposer }    from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass }        from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass }   from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CharacterController, GLB_CHARACTER_INFO } from './character-controller';
import type { GLBCharacter }                       from './character-controller';

export class PodiumScene {
  // ── Renderer / Scene / Camera ────────────────────────────────────────────────
  private readonly _renderer: THREE.WebGLRenderer;
  private readonly _scene:    THREE.Scene;
  private readonly _camera:   THREE.PerspectiveCamera;
  private readonly _clock:    THREE.Clock;
  private readonly _composer: EffectComposer;

  // ── Objects ──────────────────────────────────────────────────────────────────
  private readonly _disk:      THREE.Mesh;
  private readonly _glowRing:  THREE.Mesh;
  private readonly _particles: THREE.Points;
  private readonly _particlePositions: Float32Array;

  // ── Character ─────────────────────────────────────────────────────────────────
  private _charCtrl:   CharacterController | null = null;
  private _loadingChar: GLBCharacter | null = null;

  // ── Camera orbit ──────────────────────────────────────────────────────────────
  private _camAngle   = 0;
  private _camRadius  = 4.2;
  private _camHeight  = 2.0;
  private _camLookAtY = 1.3;
  private readonly CAM_SPEED = 0.22; // rad/s

  // ── Resize handler ────────────────────────────────────────────────────────────
  private readonly _onResize: () => void;

  constructor(canvas: HTMLCanvasElement) {
    // ── WebGLRenderer ────────────────────────────────────────────────────────
    this._renderer = new THREE.WebGLRenderer({
      canvas,
      antialias:       true,
      alpha:           true,
      powerPreference: 'default',
    });
    this._renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this._renderer.setSize(window.innerWidth, window.innerHeight);
    this._renderer.setClearColor(0x000000, 0);
    // sRGB — корректные цвета текстур GLB-моделей
    this._renderer.outputColorSpace = THREE.SRGBColorSpace;
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type    = THREE.PCFSoftShadowMap;

    // ── Scene & Camera ────────────────────────────────────────────────────────
    this._scene  = new THREE.Scene();
    this._camera = new THREE.PerspectiveCamera(
      44,
      window.innerWidth / window.innerHeight,
      0.1, 80,
    );
    this._clock  = new THREE.Clock();

    // ── EffectComposer + UnrealBloom ─────────────────────────────────────────
    this._composer = new EffectComposer(this._renderer);
    this._composer.addPass(new RenderPass(this._scene, this._camera));
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.55,  // strength
      0.35,  // radius
      0.80,  // threshold
    );
    this._composer.addPass(bloom);

    // ── Освещение ─────────────────────────────────────────────────────────────
    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    this._scene.add(ambient);

    const keyLight = new THREE.SpotLight(0xffffff, 2.5);
    keyLight.position.set(0, 7, 1);
    keyLight.castShadow         = true;
    keyLight.shadow.mapSize.setScalar(512);
    keyLight.angle   = Math.PI / 4.5;
    keyLight.penumbra = 0.45;
    this._scene.add(keyLight);

    // Цветные акцентные огни для атмосферы
    const blueLight   = new THREE.PointLight(0x3366ff, 1.8, 8);
    blueLight.position.set(-3, 1.5, -2);
    this._scene.add(blueLight);

    const purpleLight = new THREE.PointLight(0x9933ff, 1.8, 8);
    purpleLight.position.set(3, 1.5,  2);
    this._scene.add(purpleLight);

    const rimLight = new THREE.PointLight(0x00ccff, 1.2, 6);
    rimLight.position.set(0, 1, 3.5);
    this._scene.add(rimLight);

    // ── Анимированный светящийся диск ─────────────────────────────────────────
    const diskGeo = new THREE.CylinderGeometry(1.35, 1.35, 0.07, 64);
    const diskMat = new THREE.MeshStandardMaterial({
      color:             0x1a1a3e,
      emissive:          new THREE.Color(0x2244ff),
      emissiveIntensity: 0.4,
      metalness:         0.92,
      roughness:         0.15,
    });
    this._disk = new THREE.Mesh(diskGeo, diskMat);
    this._disk.receiveShadow = true;
    this._scene.add(this._disk);

    // Светящееся кольцо (torus)
    const ringGeo = new THREE.TorusGeometry(1.35, 0.045, 16, 100);
    const ringMat = new THREE.MeshStandardMaterial({
      color:             0x4466ff,
      emissive:          new THREE.Color(0x4466ff),
      emissiveIntensity: 3.0,
    });
    this._glowRing = new THREE.Mesh(ringGeo, ringMat);
    this._glowRing.rotation.x = Math.PI / 2;
    this._glowRing.position.y = 0.04;
    this._scene.add(this._glowRing);

    // Внутренний узор на диске (решётка)
    const gridMat = new THREE.MeshStandardMaterial({
      color:             0x3355aa,
      emissive:          new THREE.Color(0x224488),
      emissiveIntensity: 0.8,
      metalness:         0.6,
      roughness:         0.4,
      transparent:       true,
      opacity:           0.6,
    });
    for (let i = -1; i <= 1; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.01, 0.04), gridMat);
      bar.position.set(0, 0.04, i * 0.45);
      this._scene.add(bar);
      const barV = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.01, 2.5), gridMat);
      barV.position.set(i * 0.45, 0.04, 0);
      this._scene.add(barV);
    }

    // ── Пол ──────────────────────────────────────────────────────────────────
    const floorGeo = new THREE.PlaneGeometry(30, 30);
    const floorMat = new THREE.MeshStandardMaterial({
      color:    0x080812,
      roughness: 1,
      metalness: 0,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.04;
    floor.receiveShadow = true;
    this._scene.add(floor);

    // ── Фоновые частицы (звёздная пыль) ──────────────────────────────────────
    const pCount = 180;
    this._particlePositions = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const r = 3 + Math.random() * 7;
      const theta = Math.random() * Math.PI * 2;
      const phi   = Math.random() * Math.PI;
      this._particlePositions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
      this._particlePositions[i * 3 + 1] = Math.random() * 4 - 0.5;
      this._particlePositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this._particlePositions, 3));
    const pMat = new THREE.PointsMaterial({
      color:          0x8899ff,
      size:           0.06,
      transparent:    true,
      opacity:        0.65,
      blending:       THREE.AdditiveBlending,
      depthWrite:     false,
      sizeAttenuation: true,
    });
    this._particles = new THREE.Points(pGeo, pMat);
    this._scene.add(this._particles);

    // ── Resize ────────────────────────────────────────────────────────────────
    this._onResize = this._handleResize.bind(this);
    window.addEventListener('resize',               this._onResize, { passive: true });
    window.addEventListener('tma-viewport-changed', this._onResize, { passive: true });

    // ── Start loop ────────────────────────────────────────────────────────────
    this._renderer.setAnimationLoop(this._tick.bind(this));
  }

  // ── API ───────────────────────────────────────────────────────────────────────

  /** Загружает персонажа на Подиум (с полной VRAM-очисткой предыдущего) */
  async loadCharacter(character: GLBCharacter): Promise<void> {
    if (this._loadingChar === character) return; // уже грузим этого
    this._loadingChar = character;

    // Dispose предыдущего
    if (this._charCtrl) {
      const old = this._charCtrl;
      this._charCtrl = null;
      old.dispose();
    }

    // Подстраиваем камеру под масштаб персонажа
    const charScale = GLB_CHARACTER_INFO[character].scale ?? 1.0;
    this._camRadius  = 4.2 * charScale;
    this._camHeight  = 2.0 * charScale;
    this._camLookAtY = 1.3 * charScale;

    const ctrl = new CharacterController(character);
    this._scene.add(ctrl.group);
    ctrl.group.position.set(0, 0, 0);

    try {
      await ctrl.load();
      // Проверяем не сменили ли персонажа пока грузили
      if (this._loadingChar === character) {
        this._charCtrl = ctrl;
      } else {
        ctrl.dispose(); // устарел
      }
    } catch (e) {
      console.warn('[PodiumScene] Ошибка загрузки персонажа:', e);
      if (this._charCtrl === null && this._loadingChar === character) {
        this._charCtrl = ctrl; // показываем даже с ошибкой (Idle мог не загрузиться)
      } else {
        ctrl.dispose();
      }
    }
  }

  /** Остановить loop (не dispose) */
  pause(): void {
    this._renderer.setAnimationLoop(null);
  }

  /** Возобновить loop */
  resume(): void {
    this._renderer.setAnimationLoop(this._tick.bind(this));
  }

  dispose(): void {
    this._renderer.setAnimationLoop(null);
    window.removeEventListener('resize',               this._onResize);
    window.removeEventListener('tma-viewport-changed', this._onResize);

    this._charCtrl?.dispose();

    this._scene.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
        else (obj.material as THREE.Material).dispose();
      }
    });

    this._particles.geometry.dispose();
    (this._particles.material as THREE.Material).dispose();

    this._composer.dispose();
    this._renderer.dispose();
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private _tick(): void {
    const delta   = Math.min(this._clock.getDelta(), 0.05);
    const elapsed = this._clock.elapsedTime;

    // Пульс диска
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.2);
    const diskMat = this._disk.material as THREE.MeshStandardMaterial;
    diskMat.emissiveIntensity = 0.25 + pulse * 0.45;

    // Пульс кольца
    const ringMat = this._glowRing.material as THREE.MeshStandardMaterial;
    ringMat.emissiveIntensity = 1.8 + pulse * 2.4;

    // Вращение частиц
    this._particles.rotation.y = elapsed * 0.04;

    // Круговой облёт камеры (радиус и высота подстраиваются под масштаб персонажа)
    this._camAngle += this.CAM_SPEED * delta;
    const cx = this._camRadius * Math.cos(this._camAngle);
    const cz = this._camRadius * Math.sin(this._camAngle);
    this._camera.position.set(cx, this._camHeight, cz);
    this._camera.lookAt(0, this._camLookAtY, 0);

    // Персонаж
    this._charCtrl?.update(delta);

    this._composer.render();
  }

  private _handleResize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this._camera.aspect = w / h;
    this._camera.updateProjectionMatrix();
    this._renderer.setSize(w, h);
    this._composer.setSize(w, h);
  }
}
