/**
 * game/css2d-labels.ts — CSS2DRenderer для ников и сообщений над головой
 *
 * Согласно ТЗ: "Никнеймы и сообщения игроков отображаются строго через
 * CSS2DRenderer (HTML поверх 3D). Использование 3D-геометрии текста запрещено."
 *
 * Время жизни баббла — 5 секунд.
 * Появление через CSS-анимацию transform: scale().
 *
 * Использование:
 *   const labels = new CSS2DLabels(appElement);
 *
 *   // В game loop:
 *   labels.render(scene, camera);
 *
 *   // Имя игрока над головой:
 *   const nameObj = labels.createNameLabel('PlayerName');
 *   characterGroup.add(nameObj);
 *   nameObj.position.set(0, 2.9, 0);
 *
 *   // Пузырь с сообщением:
 *   labels.spawnBubble(characterGroup, 'Привет!');
 */

import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

export class CSS2DLabels {
  private readonly _renderer: CSS2DRenderer;

  constructor(container: HTMLElement) {
    this._renderer = new CSS2DRenderer();
    this._renderer.setSize(window.innerWidth, window.innerHeight);

    const dom = this._renderer.domElement;
    dom.style.position         = 'absolute';
    dom.style.top              = '0';
    dom.style.left             = '0';
    dom.style.width            = '100%';
    dom.style.height           = '100%';
    dom.style.pointerEvents    = 'none';
    dom.style.zIndex            = '20';
    dom.style.overflow          = 'hidden';

    container.appendChild(dom);
  }

  // ── Рендер (вызывать каждый кадр после renderer.render()) ────────────────────
  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this._renderer.render(scene, camera);
  }

  // ── Resize ────────────────────────────────────────────────────────────────────
  resize(w: number, h: number): void {
    this._renderer.setSize(w, h);
  }

  // ── Создать постоянный лейбл с ником ─────────────────────────────────────────
  /**
   * Возвращает CSS2DObject для добавления в group.
   * Устанавливайте position.y = 2.9 (чуть выше головы модели).
   */
  createNameLabel(name: string): CSS2DObject {
    const div = document.createElement('div');
    div.className   = 'css2d-name-label';
    div.textContent = name.slice(0, 18);
    return new CSS2DObject(div);
  }

  // ── Спавн баббла сообщения над персонажем ────────────────────────────────────
  /**
   * Создаёт пузырь с текстом, прикрепляет к parent и убирает через 5 секунд.
   *
   * @param parent   THREE.Object3D (group персонажа)
   * @param text     Текст сообщения
   * @param yOffset  Высота над началом координат объекта (по умолчанию 3.4)
   */
  spawnBubble(parent: THREE.Object3D, text: string, yOffset = 3.9): void {
    const div = document.createElement('div');
    div.className   = 'css2d-chat-bubble';
    div.textContent = text.slice(0, 80);

    const obj = new CSS2DObject(div);
    obj.position.set(0, yOffset, 0);
    parent.add(obj);

    // Анимация появления (scale 0 → 1)
    requestAnimationFrame(() => {
      div.classList.add('bubble-visible');
    });

    // Через 4.5 с начинаем fade-out, через 5 с удаляем
    const fadeTimer = window.setTimeout(() => {
      div.classList.add('bubble-fade-out');
    }, 4500);

    const removeTimer = window.setTimeout(() => {
      clearTimeout(fadeTimer);
      parent.remove(obj);
      div.remove();
    }, 5000);

    // Сохраняем таймеры на элементе для возможной досрочной очистки
    (div as HTMLElement & { _timers?: number[] })._timers = [fadeTimer, removeTimer];
  }

  // ── Dispose ───────────────────────────────────────────────────────────────────
  dispose(): void {
    this._renderer.domElement.remove();
  }
}
