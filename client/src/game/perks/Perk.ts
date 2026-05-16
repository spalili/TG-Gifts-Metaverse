/**
 * perks/Perk.ts — Базовый интерфейс премиум-перков.
 *
 * Каждый перк навешивается на ГРУППУ (THREE.Group) персонажа, а не на
 * конкретную модель, поэтому работает с любым существующим и будущим
 * персонажем без правок.
 *
 * Жизненный цикл:
 *   1. attach(group, ctx)  — добавляет визуальные объекты в группу/сцену.
 *   2. update(delta, pos, isMoving) — каждый кадр; анимация перка.
 *   3. dispose()            — освобождает геометрии, материалы, текстуры.
 */
import type * as THREE from 'three';

/** Контекст, передающийся при attach */
export interface PerkContext {
  /** Корневая сцена — для world-space эффектов (например, шлейф частиц) */
  scene: THREE.Scene;
  /** Это локальный игрок или удалённый? Влияет на стоимость рендера. */
  isLocal: boolean;
  /** Опциональный CSS2D-слой — для перков, рисующих HTML над головой */
  css2dRoot?: HTMLElement | null;
}

/** Описание перка для UI/магазина */
export interface PerkDefinition {
  id:          string;
  name:        string;
  description: string;
  emoji:       string;
  /** Цена в Telegram Stars */
  priceStars:  number;
  /** Категория сложности — для сортировки/баланса */
  tier:        'cheap' | 'medium' | 'rare' | 'legendary';
  /** Цвет акцента карточки в магазине */
  accentColor: string;
}

/** Сам runtime-перк */
export interface Perk {
  readonly id: string;

  /** Навесить перк на группу персонажа */
  attach(group: THREE.Group, ctx: PerkContext): void;

  /** Покадровое обновление перка */
  update(delta: number, pos: THREE.Vector3, isMoving: boolean): void;

  /** Снять перк и освободить ресурсы */
  dispose(): void;
}

/** Фабрика — создаёт runtime-перк по его определению */
export type PerkFactory = () => Perk;
