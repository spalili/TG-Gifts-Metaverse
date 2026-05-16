/**
 * game/player.ts — спрайт игрока.
 *
 * Атлас 4×4 (4 колонки × 4 строки):
 *   row 0 — idle front
 *   row 1 — walk front
 *   row 2 — idle back
 *   row 3 — walk back
 *
 * isBackView передаётся из scene.ts на основе направления движения
 * относительно положения камеры.
 */
import * as THREE from 'three';
import type { Character } from '../api/auth';
import {
  generateSpriteAtlas,
  ATLAS_COLS, ATLAS_ROWS,
  IDLE_FRAMES, WALK_FRAMES,
  FRAME_DURATION_IDLE, FRAME_DURATION_WALK,
} from './textures';

const SPRITE_SCALE = 2.4;

export class PlayerSprite {
  public readonly sprite: THREE.Sprite;
  private readonly material: THREE.SpriteMaterial;
  private readonly texture: THREE.CanvasTexture;

  private readonly frameW = 1 / ATLAS_COLS;
  private readonly frameH = 1 / ATLAS_ROWS;

  private isWalking   = false;
  private isBack      = false;
  private frameIndex  = 0;
  private frameTimer  = 0;
  private facingRight = true;

  private _label: THREE.Sprite | null = null;

  constructor(scene: THREE.Scene, character: Character) {
    this.texture = generateSpriteAtlas(character);
    this.texture.repeat.set(this.frameW, this.frameH);
    this.setFrame(0, 0);

    this.material = new THREE.SpriteMaterial({
      map:             this.texture,
      transparent:     true,
      alphaTest:       0.01,
      sizeAttenuation: true,
    });

    this.sprite = new THREE.Sprite(this.material);
    this.sprite.scale.set(SPRITE_SCALE, SPRITE_SCALE, 1);
    this.sprite.position.set(0, SPRITE_SCALE / 2, 0);
    scene.add(this.sprite);
  }

  /**
   * @param delta      — время кадра, с
   * @param moving     — персонаж движется?
   * @param vx         — мировой вектор X (для flip)
   * @param isBackView — показывать вид сзади?
   */
  update(delta: number, moving: boolean, vx = 0, isBackView = false): void {
    // Flip по X
    if (vx > 0.1)  this.facingRight = true;
    if (vx < -0.1) this.facingRight = false;

    // Смена состояния — сброс кадра
    const wasWalking = this.isWalking;
    const wasBack    = this.isBack;
    this.isWalking   = moving;
    this.isBack      = isBackView;

    if (wasWalking !== this.isWalking || wasBack !== this.isBack) {
      this.frameIndex = 0;
      this.frameTimer = 0;
    }

    // Таймер кадра
    const duration = this.isWalking ? FRAME_DURATION_WALK : FRAME_DURATION_IDLE;
    this.frameTimer += delta;
    if (this.frameTimer >= duration) {
      this.frameTimer -= duration;
      const maxFrames = this.isWalking ? WALK_FRAMES : IDLE_FRAMES;
      this.frameIndex = (this.frameIndex + 1) % maxFrames;
    }

    // Строка атласа: 0=idle-front, 1=walk-front, 2=idle-back, 3=walk-back
    const row = this.isBack
      ? (this.isWalking ? 3 : 2)
      : (this.isWalking ? 1 : 0);

    this.setFrame(this.frameIndex, row);
  }

  private setFrame(col: number, row: number): void {
    const flipX = !this.facingRight;

    if (flipX) {
      this.texture.repeat.x  = -this.frameW;
      this.texture.offset.x  = (col + 1) * this.frameW;
    } else {
      this.texture.repeat.x  = this.frameW;
      this.texture.offset.x  = col * this.frameW;
    }

    // Canvas top-row → Three.js UV bottom-row
    this.texture.offset.y = (ATLAS_ROWS - 1 - row) * this.frameH;
  }

  setUsername(name: string): void {
    if (this._label) {
      this.sprite.remove(this._label);
      (this._label.material as THREE.SpriteMaterial).map?.dispose();
      (this._label.material as THREE.SpriteMaterial).dispose();
      this._label = null;
    }
    if (!name) return;

    const canvas = document.createElement('canvas');
    canvas.width  = 256;
    canvas.height = 52;
    const ctx = canvas.getContext('2d')!;

    const rx = 12;
    ctx.beginPath();
    ctx.moveTo(rx, 0);
    ctx.lineTo(canvas.width - rx, 0);
    ctx.quadraticCurveTo(canvas.width, 0, canvas.width, rx);
    ctx.lineTo(canvas.width, canvas.height - rx);
    ctx.quadraticCurveTo(canvas.width, canvas.height, canvas.width - rx, canvas.height);
    ctx.lineTo(rx, canvas.height);
    ctx.quadraticCurveTo(0, canvas.height, 0, canvas.height - rx);
    ctx.lineTo(0, rx);
    ctx.quadraticCurveTo(0, 0, rx, 0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 198, 255, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font         = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle    = '#ffffff';
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor  = 'rgba(0, 152, 234, 0.8)';
    ctx.shadowBlur   = 8;
    ctx.fillText(name.slice(0, 16), canvas.width / 2, canvas.height / 2);

    const tex  = new THREE.CanvasTexture(canvas);
    const mat  = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    this._label = new THREE.Sprite(mat);
    this._label.scale.set(2.4, 0.48, 1);
    this._label.position.set(0, 1.9, 0);
    this.sprite.add(this._label);
  }

  dispose(): void {
    if (this._label) {
      this.sprite.remove(this._label);
      (this._label.material as THREE.SpriteMaterial).map?.dispose();
      (this._label.material as THREE.SpriteMaterial).dispose();
      this._label = null;
    }
    this.texture.dispose();
    this.material.dispose();
    this.sprite.removeFromParent();
  }
}
