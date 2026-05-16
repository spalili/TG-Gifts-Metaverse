/**
 * AuroraNameplate — переливающаяся корона над персонажем.
 *
 * Не трогает существующий лейбл с никнеймом — добавляет ДЕКОРАТИВНУЮ
 * корону, парящую чуть выше. Чистый CSS-анимация + один THREE.Sprite,
 * минимальная цена по перфу.
 */
import * as THREE from 'three';
import type { Perk, PerkContext } from './Perk';

export class AuroraNameplate implements Perk {
  readonly id = 'aurora_name';

  private sprite: THREE.Sprite | null = null;
  private texture: THREE.CanvasTexture | null = null;
  private mat: THREE.SpriteMaterial | null = null;
  private elapsed = 0;
  private group: THREE.Group | null = null;

  attach(group: THREE.Group, _ctx: PerkContext): void {
    this.group = group;

    // Канвас с короной — обновляем градиент каждый кадр для радужной анимации.
    const canvas = document.createElement('canvas');
    canvas.width  = 128;
    canvas.height = 128;
    this.texture  = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.mat    = new THREE.SpriteMaterial({
      map:         this.texture,
      transparent: true,
      depthTest:   false,
      depthWrite:  false,
      blending:    THREE.AdditiveBlending,
    });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.scale.set(1.2, 1.2, 1);
    this.sprite.position.set(0, 3.5, 0);
    this.sprite.renderOrder = 999;

    this._drawCrown(0);
    group.add(this.sprite);
  }

  update(delta: number, _pos: THREE.Vector3, _isMoving: boolean): void {
    this.elapsed += delta;
    // Анимация цвета — пересчёт градиента раз в 60мс (~16fps достаточно для радуги)
    if (Math.floor(this.elapsed * 16) !== Math.floor((this.elapsed - delta) * 16)) {
      this._drawCrown(this.elapsed);
    }
    // Лёгкое парение
    if (this.sprite) {
      this.sprite.position.y = 3.5 + Math.sin(this.elapsed * 2.0) * 0.08;
    }
  }

  dispose(): void {
    if (this.sprite && this.group) this.group.remove(this.sprite);
    this.mat?.dispose();
    this.texture?.dispose();
    this.sprite = null;
    this.mat = null;
    this.texture = null;
    this.group = null;
  }

  private _drawCrown(t: number): void {
    if (!this.texture) return;
    const canvas = this.texture.image as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Радужный градиент короны
    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    const hue  = (t * 60) % 360;
    grad.addColorStop(0,   `hsl(${hue}, 100%, 70%)`);
    grad.addColorStop(0.5, `hsl(${(hue + 120) % 360}, 100%, 65%)`);
    grad.addColorStop(1,   `hsl(${(hue + 240) % 360}, 100%, 70%)`);

    // Внешнее свечение
    ctx.shadowColor = `hsl(${hue}, 100%, 60%)`;
    ctx.shadowBlur  = 24;

    // Корона
    ctx.font         = 'bold 88px sans-serif';
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle    = grad;
    ctx.fillText('👑', canvas.width / 2, canvas.height / 2);

    this.texture.needsUpdate = true;
  }
}
