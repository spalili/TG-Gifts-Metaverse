/**
 * CosmicAura — пульсирующая аура-сфера вокруг персонажа.
 *
 * Реализация:
 *   • Внутренняя icosahedron-mesh с emissive материалом — даёт «ядро»
 *   • Внешняя THREE.Sprite (radial gradient) — мягкое свечение, всегда лицом к камере
 *   • Анимация: пульс размера + плавная смена оттенка.
 *
 * Видно с любого расстояния — отлично для FOMO.
 */
import * as THREE from 'three';
import type { Perk, PerkContext } from './Perk';

export class CosmicAura implements Perk {
  readonly id = 'cosmic_aura';

  private inner: THREE.Mesh | null = null;
  private halo:  THREE.Sprite | null = null;
  private group: THREE.Group | null = null;
  private elapsed = 0;

  attach(group: THREE.Group, _ctx: PerkContext): void {
    this.group = group;

    // ── Внутреннее ядро: тёмная сфера с пульсирующим emissive ──────────────
    const geo = new THREE.IcosahedronGeometry(0.9, 1);
    const mat = new THREE.MeshBasicMaterial({
      color:       0x6633ff,
      transparent: true,
      opacity:     0.18,
      wireframe:   true,
    });
    this.inner = new THREE.Mesh(geo, mat);
    this.inner.position.y = 1.2;
    this.inner.renderOrder = 100;
    group.add(this.inner);

    // ── Внешний halo: spritesheet с radial gradient ───────────────────────
    const tex = this._makeHaloTexture();
    const smat = new THREE.SpriteMaterial({
      map:         tex,
      transparent: true,
      depthTest:   false,
      depthWrite:  false,
      blending:    THREE.AdditiveBlending,
      color:       0xffffff,
    });
    this.halo = new THREE.Sprite(smat);
    this.halo.scale.set(3.6, 3.6, 1);
    this.halo.position.y = 1.2;
    this.halo.renderOrder = 101;
    group.add(this.halo);
  }

  update(delta: number, _pos: THREE.Vector3, _isMoving: boolean): void {
    this.elapsed += delta;
    if (this.inner) {
      const pulse = 1 + Math.sin(this.elapsed * 2.5) * 0.12;
      this.inner.scale.setScalar(pulse);
      this.inner.rotation.y += delta * 0.6;
      this.inner.rotation.x += delta * 0.3;
      // Смена оттенка по HSL
      const hue = (this.elapsed * 30) % 360 / 360;
      (this.inner.material as THREE.MeshBasicMaterial).color.setHSL(hue, 0.8, 0.55);
    }
    if (this.halo) {
      const haloPulse = 3.4 + Math.sin(this.elapsed * 1.8) * 0.25;
      this.halo.scale.set(haloPulse, haloPulse, 1);
      const hue = (this.elapsed * 30 + 120) % 360 / 360;
      (this.halo.material as THREE.SpriteMaterial).color.setHSL(hue, 0.9, 0.6);
    }
  }

  dispose(): void {
    if (this.inner && this.group) {
      this.group.remove(this.inner);
      this.inner.geometry.dispose();
      (this.inner.material as THREE.Material).dispose();
    }
    if (this.halo && this.group) {
      this.group.remove(this.halo);
      const m = this.halo.material as THREE.SpriteMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.inner = null;
    this.halo  = null;
    this.group = null;
  }

  private _makeHaloTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0,   'rgba(255,255,255,0.85)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.30)');
    grad.addColorStop(1,   'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
