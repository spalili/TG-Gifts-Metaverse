/**
 * TitanForm — масштабирует персонажа x2.
 *
 * Самый «видимый из любой точки карты» перк. Запоминаем оригинальный
 * масштаб при attach, чтобы корректно восстановить в dispose().
 *
 * ВАЖНО: не меняем коллизии — узкие проходы будут проходимы как обычно
 * (визуальное увеличение, а не физическое). Это компромисс ради простоты
 * и совместимости с любой будущей моделью.
 */
import type * as THREE from 'three';
import type { Perk, PerkContext } from './Perk';

const SCALE_MULTIPLIER = 2.0;

export class TitanForm implements Perk {
  readonly id = 'titan_form';

  private group: THREE.Group | null = null;
  private originalScale: THREE.Vector3 | null = null;

  attach(group: THREE.Group, _ctx: PerkContext): void {
    this.group = group;
    this.originalScale = group.scale.clone();
    group.scale.multiplyScalar(SCALE_MULTIPLIER);
  }

  update(_delta: number, _pos: THREE.Vector3, _isMoving: boolean): void {
    // Статичный эффект — нечего обновлять
  }

  dispose(): void {
    if (this.group && this.originalScale) {
      this.group.scale.copy(this.originalScale);
    }
    this.group = null;
    this.originalScale = null;
  }
}
