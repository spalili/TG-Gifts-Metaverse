/**
 * perks/PerkManager.ts — навешивает и обновляет набор перков на одну группу.
 *
 * Используется и для локального игрока, и для каждого удалённого:
 *   const mgr = new PerkManager(group, scene, isLocal);
 *   mgr.setActive(['cosmic_aura', 'star_trail']);
 *   // каждый кадр:
 *   mgr.update(delta, group.position, isMoving);
 *   // при удалении игрока / смене персонажа:
 *   mgr.dispose();
 */
import type * as THREE from 'three';
import type { Perk, PerkContext } from './Perk';
import { createPerk } from './registry';

export class PerkManager {
  private active = new Map<string, Perk>();
  private ctx: PerkContext;

  constructor(
    private readonly group: THREE.Group,
    scene: THREE.Scene,
    isLocal: boolean,
    css2dRoot?: HTMLElement | null,
  ) {
    this.ctx = { scene, isLocal, css2dRoot: css2dRoot ?? null };
  }

  /** Заменить набор активных перков. Старые снимаются, новые цепляются. */
  setActive(perkIds: string[]): void {
    const next = new Set(perkIds);
    // Снимаем те, которых больше нет
    for (const [id, p] of this.active) {
      if (!next.has(id)) {
        p.dispose();
        this.active.delete(id);
      }
    }
    // Цепляем новые
    for (const id of perkIds) {
      if (this.active.has(id)) continue;
      const perk = createPerk(id);
      if (!perk) continue;
      try {
        perk.attach(this.group, this.ctx);
        this.active.set(id, perk);
      } catch (err) {
        console.warn(`[PerkManager] не удалось активировать ${id}:`, err);
      }
    }
  }

  /** Список текущих активных id */
  getActive(): string[] {
    return [...this.active.keys()];
  }

  /** Покадровый апдейт всех перков */
  update(delta: number, pos: THREE.Vector3, isMoving: boolean): void {
    for (const p of this.active.values()) {
      p.update(delta, pos, isMoving);
    }
  }

  /** Снять всё */
  dispose(): void {
    for (const p of this.active.values()) p.dispose();
    this.active.clear();
  }
}
