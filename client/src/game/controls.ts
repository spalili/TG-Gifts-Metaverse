/**
 * game/controls.ts — виртуальный джойстик на базе nipplejs.
 *
 * Экспортирует `velocity: { x, z }` (нормализован [-1..1]) и `isMoving`.
 * Камера и логика движения находятся в scene.ts — controls только читает ввод.
 *
 * При chatState.isChatting === true джойстик заморожен (скорость = 0).
 */
import nipplejs, { type JoystickManager } from 'nipplejs';
import { chatState } from './chat-state';

export class JoystickControls {
  private manager: JoystickManager;

  /** Нормализованная скорость в плоскости XZ */
  public velocity: { x: number; z: number } = { x: 0, z: 0 };
  public isMoving = false;

  constructor(zone: HTMLElement) {
    this.manager = nipplejs.create({
      zone,
      mode:      'static',
      position:  { left: '72px', bottom: '72px' },
      size:       110,
      color:     'rgba(180,180,255,0.55)',
      restOpacity: 0.5,
      fadeTime:  100,
    });

    this.manager.on('move', (_evt, data) => {
      // ── Заморозка при активном чате (isChatting flag) ─────────────────
      if (chatState.isChatting) {
        this.velocity.x = 0;
        this.velocity.z = 0;
        this.isMoving   = false;
        return;
      }

      if (!data.vector) return;
      // nipplejs vector: x = right, y = up  →  Three.js: x = right, z = -forward
      const force = Math.min((data.force ?? 1), 1);
      this.velocity.x =  data.vector.x * force;
      this.velocity.z = -data.vector.y * force; // Y в nipplejs = вперёд, Z в Three.js = назад
      this.isMoving   = force > 0.05;
    });

    this.manager.on('end', () => {
      this.velocity.x = 0;
      this.velocity.z = 0;
      this.isMoving   = false;
    });
  }

  dispose(): void {
    this.manager.destroy();
  }
}
