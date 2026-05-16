/**
 * game/vfx-trail.ts — VFX-шлейф частиц для премиум-персонажей
 *
 * Согласно ТЗ: "Для платных персонажей при движении (Run) сзади модели
 * должен генерироваться шлейф из затухающих светящихся частиц
 * (искры, звёзды или цифровой дождь)."
 *
 * Реализация на THREE.Points + BufferGeometry.
 * Частицы живут PARTICLE_LIFETIME секунд, затем затухают и исчезают.
 *
 * Использование:
 *   const trail = new VFXTrail(scene, 'sparks');
 *   // В game loop:
 *   trail.update(delta, characterPosition, isRunning);
 *   // При dispose:
 *   trail.dispose();
 */

import * as THREE from 'three';

export type TrailType = 'sparks' | 'stars' | 'digital';

// ── Константы ─────────────────────────────────────────────────────────────────
const MAX_PARTICLES     = 120;
const PARTICLE_LIFETIME = 0.7;   // секунды
const EMIT_RATE         = 18;    // частиц в секунду при движении
const SPREAD            = 0.25;  // радиус разброса при спавне

interface Particle {
  active:    boolean;
  age:       number;
  lifetime:  number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
}

export class VFXTrail {
  private readonly _scene:     THREE.Scene;
  private readonly _type:      TrailType;
  private readonly _points:    THREE.Points;
  private readonly _positions: Float32Array;
  private readonly _colors:    Float32Array;
  private readonly _sizes:     Float32Array;
  private readonly _pool:      Particle[];

  private _emitAccum = 0;

  constructor(scene: THREE.Scene, type: TrailType = 'sparks') {
    this._scene = scene;
    this._type  = type;

    // ── Геометрия ─────────────────────────────────────────────────────────
    const geo = new THREE.BufferGeometry();
    this._positions = new Float32Array(MAX_PARTICLES * 3);
    this._colors    = new Float32Array(MAX_PARTICLES * 3);
    this._sizes     = new Float32Array(MAX_PARTICLES);

    geo.setAttribute('position', new THREE.BufferAttribute(this._positions, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(this._colors,    3));
    geo.setAttribute('size',     new THREE.BufferAttribute(this._sizes,     1));

    // ── Материал ─────────────────────────────────────────────────────────
    const mat = new THREE.PointsMaterial({
      size:             0.12,
      sizeAttenuation:  true,
      vertexColors:     true,
      transparent:      true,
      opacity:          0.9,
      blending:         THREE.AdditiveBlending,
      depthWrite:       false,
    });

    if (type === 'stars' || type === 'digital') {
      // Текстура — белый круг (без загрузки файла)
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d')!;
      const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0,   'rgba(255,255,255,1)');
      grad.addColorStop(0.4, 'rgba(255,255,255,0.6)');
      grad.addColorStop(1,   'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 32, 32);
      mat.map = new THREE.CanvasTexture(canvas);
      mat.size = 0.18;
    }

    // ── Пул частиц ────────────────────────────────────────────────────────
    this._pool = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false, age: 0, lifetime: PARTICLE_LIFETIME,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    }));

    this._points = new THREE.Points(geo, mat);
    this._points.frustumCulled = false;
    this._scene.add(this._points);
  }

  // ── Обновление (вызывать каждый кадр) ───────────────────────────────────────
  /**
   * @param delta     deltaTime в секундах
   * @param pos       Текущая позиция персонажа
   * @param isRunning true — генерируем частицы; false — только доигрываем
   */
  update(delta: number, pos: THREE.Vector3, isRunning: boolean): void {
    // ── Эмиссия новых частиц ──────────────────────────────────────────────
    if (isRunning) {
      this._emitAccum += EMIT_RATE * delta;
      while (this._emitAccum >= 1) {
        this._emitAccum -= 1;
        this._spawn(pos);
      }
    } else {
      this._emitAccum = 0;
    }

    // ── Обновление живых частиц ───────────────────────────────────────────
    let idx = 0;
    for (const p of this._pool) {
      if (p.active) {
        p.age += delta;

        if (p.age >= p.lifetime) {
          p.active = false;
        } else {
          p.x += p.vx * delta;
          p.y += p.vy * delta;
          p.z += p.vz * delta;

          // Гравитация для искр
          if (this._type === 'sparks') p.vy -= 3.5 * delta;
        }
      }

      const i3 = idx * 3;
      if (p.active) {
        const t     = 1 - p.age / p.lifetime;
        this._positions[i3]     = p.x;
        this._positions[i3 + 1] = p.y;
        this._positions[i3 + 2] = p.z;
        this._applyColor(idx, t);
        this._sizes[idx] = t;
      } else {
        // Скрываем мёртвую частицу (у кamera)
        this._positions[i3] = this._positions[i3+1] = this._positions[i3+2] = 0;
        this._sizes[idx] = 0;
      }
      idx++;
    }

    const geo = this._points.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('color')    as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('size')     as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this._scene.remove(this._points);
    this._points.geometry.dispose();
    (this._points.material as THREE.Material).dispose();
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private _spawn(pos: THREE.Vector3): void {
    // Найти неактивную частицу в пуле
    const p = this._pool.find(x => !x.active);
    if (!p) return;

    p.active   = true;
    p.age      = 0;
    p.lifetime = PARTICLE_LIFETIME * (0.7 + Math.random() * 0.6);

    // Позиция: сзади персонажа + небольшой разброс
    p.x = pos.x + (Math.random() - 0.5) * SPREAD;
    p.y = pos.y + 0.3 + Math.random() * 0.4;
    p.z = pos.z + (Math.random() - 0.5) * SPREAD;

    // Скорость
    switch (this._type) {
      case 'sparks':
        p.vx = (Math.random() - 0.5) * 1.5;
        p.vy =  Math.random() * 2.5 + 0.5;
        p.vz = (Math.random() - 0.5) * 1.5;
        break;
      case 'stars':
        p.vx = (Math.random() - 0.5) * 0.8;
        p.vy = Math.random() * 1.2 + 0.2;
        p.vz = (Math.random() - 0.5) * 0.8;
        break;
      case 'digital':
        p.vx = 0;
        p.vy = -(Math.random() * 2.0 + 0.5); // падают вниз
        p.vz = (Math.random() - 0.5) * 0.3;
        break;
    }
  }

  private _applyColor(idx: number, t: number): void {
    const i3 = idx * 3;
    switch (this._type) {
      case 'sparks': {
        // Горячий → холодный: белый → жёлтый → оранжевый → красный
        const r = 1.0;
        const g = t > 0.5 ? t : t * 0.5;
        const b = t > 0.7 ? (t - 0.7) * 3.0 : 0;
        this._colors[i3] = r; this._colors[i3+1] = g; this._colors[i3+2] = b * t;
        break;
      }
      case 'stars': {
        // Холодный голубой / фиолетовый
        this._colors[i3]   = 0.5 + 0.5 * t;
        this._colors[i3+1] = 0.3 + 0.7 * t;
        this._colors[i3+2] = 1.0;
        break;
      }
      case 'digital': {
        // Зелёный матрица
        this._colors[i3]   = 0;
        this._colors[i3+1] = t;
        this._colors[i3+2] = t * 0.3;
        break;
      }
    }
  }
}
