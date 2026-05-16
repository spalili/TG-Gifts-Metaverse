/**
 * OrbitalCrystals — 3 светящихся кристалла, вращающихся вокруг персонажа.
 *
 * Кристаллы — Octahedron меши, добавлены как дети группы персонажа,
 * поэтому автоматически следуют за позицией без ручного апдейта.
 * В update() мы крутим их по орбите.
 */
import * as THREE from 'three';
import type { Perk, PerkContext } from './Perk';

const ORBIT_RADIUS = 1.6;
const ORBIT_HEIGHT = 1.4;
const ORBIT_SPEED  = 1.1; // rad/sec
const COLORS       = [0x00e5ff, 0xff5cf4, 0xfff066];

export class OrbitalCrystals implements Perk {
  readonly id = 'orbital_crystals';

  private crystals: THREE.Mesh[] = [];
  private group: THREE.Group | null = null;
  private elapsed = 0;

  attach(group: THREE.Group, _ctx: PerkContext): void {
    this.group = group;

    for (let i = 0; i < 3; i++) {
      const geo = new THREE.OctahedronGeometry(0.18, 0);
      const mat = new THREE.MeshBasicMaterial({
        color:       COLORS[i],
        transparent: true,
        opacity:     0.92,
      });
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 50;
      group.add(m);
      this.crystals.push(m);
    }
  }

  update(delta: number, _pos: THREE.Vector3, _isMoving: boolean): void {
    this.elapsed += delta;
    for (let i = 0; i < this.crystals.length; i++) {
      const angle = this.elapsed * ORBIT_SPEED + (i / this.crystals.length) * Math.PI * 2;
      const c = this.crystals[i];
      c.position.set(
        Math.cos(angle) * ORBIT_RADIUS,
        ORBIT_HEIGHT + Math.sin(this.elapsed * 1.4 + i) * 0.15,
        Math.sin(angle) * ORBIT_RADIUS,
      );
      c.rotation.y += delta * 2.2;
      c.rotation.x += delta * 1.6;
    }
  }

  dispose(): void {
    if (!this.group) return;
    for (const c of this.crystals) {
      this.group.remove(c);
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
    }
    this.crystals = [];
    this.group = null;
  }
}
