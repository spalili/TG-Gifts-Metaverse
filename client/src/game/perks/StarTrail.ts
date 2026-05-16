/**
 * StarTrail — звёздный шлейф из частиц.
 *
 * При движении персонажа в мир спавнятся точки (THREE.Points), которые
 * затухают со временем. World-space — частицы остаются на месте, пока
 * персонаж убегает дальше.
 *
 * Один draw call для всего пула — оптимизация для мобильных.
 */
import * as THREE from 'three';
import type { Perk, PerkContext } from './Perk';

const MAX_PARTICLES = 80;
const PARTICLE_LIFE = 1.4; // секунды
const SPAWN_INTERVAL = 0.05; // 20 частиц/сек при движении

export class StarTrail implements Perk {
  readonly id = 'star_trail';

  private points:    THREE.Points | null = null;
  private positions: Float32Array;
  private ages:      Float32Array;
  private alive:     boolean[];
  private nextIdx     = 0;
  private spawnTimer  = 0;
  private scene:      THREE.Scene | null = null;

  constructor() {
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.ages      = new Float32Array(MAX_PARTICLES);
    this.alive     = new Array<boolean>(MAX_PARTICLES).fill(false);
  }

  attach(_group: THREE.Group, ctx: PerkContext): void {
    this.scene = ctx.scene;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('size',     new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1));

    const mat = new THREE.PointsMaterial({
      map:             this._makeStarTexture(),
      color:           0xffe066,
      size:            0.55,
      transparent:     true,
      opacity:         1.0,
      blending:        THREE.AdditiveBlending,
      depthWrite:      false,
      sizeAttenuation: true,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; // частицы могут быть позади игрока
    ctx.scene.add(this.points);
  }

  update(delta: number, pos: THREE.Vector3, isMoving: boolean): void {
    if (!this.points) return;

    // Спавн при движении
    if (isMoving) {
      this.spawnTimer += delta;
      while (this.spawnTimer >= SPAWN_INTERVAL) {
        this.spawnTimer -= SPAWN_INTERVAL;
        const i = this.nextIdx;
        this.nextIdx = (this.nextIdx + 1) % MAX_PARTICLES;
        // Слегка рандомизируем позицию вокруг ног игрока
        this.positions[i * 3]     = pos.x + (Math.random() - 0.5) * 0.4;
        this.positions[i * 3 + 1] = pos.y - 0.8 + Math.random() * 0.4;
        this.positions[i * 3 + 2] = pos.z + (Math.random() - 0.5) * 0.4;
        this.ages[i]   = 0;
        this.alive[i]  = true;
      }
    } else {
      this.spawnTimer = 0;
    }

    // Старение + затухание + лёгкое всплытие
    let anyAlive = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (!this.alive[i]) continue;
      this.ages[i] += delta;
      if (this.ages[i] >= PARTICLE_LIFE) {
        this.alive[i] = false;
        // Прячем — двигаем под землю, чтобы не попадало в кадр
        this.positions[i * 3 + 1] = -9999;
        continue;
      }
      // Лёгкий drift вверх
      this.positions[i * 3 + 1] += delta * 0.3;
      anyAlive = true;
    }

    const attr = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;

    // Управление прозрачностью усреднённо — старые частицы тусклее
    const mat = this.points.material as THREE.PointsMaterial;
    mat.opacity = anyAlive ? 0.95 : 0.0;
  }

  dispose(): void {
    if (this.points && this.scene) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
      const mat = this.points.material as THREE.PointsMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.points = null;
    this.scene  = null;
  }

  private _makeStarTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0,   'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,230,120,0.85)');
    g.addColorStop(1,   'rgba(255,180,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
