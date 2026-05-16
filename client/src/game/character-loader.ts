/**
 * game/character-loader.ts — CharacterLoader
 *
 * Класс для динамической смены 3D-персонажей с полной оптимизацией VRAM.
 *
 * Ключевая функция setCharacter(modelUrl):
 *   1. Принудительно освобождает видеопамять предыдущей модели:
 *      traverse → geometry.dispose() / material.dispose() / texture.dispose()
 *   2. Загружает новую GLB-модель
 *   3. Переинициализирует THREE.AnimationMixer
 *   4. Возвращает группу, миксер и клипы для немедленного использования
 *
 * Поддерживает Draco-компрессию (DRACOLoader подключается автоматически).
 */

import * as THREE from 'three';
import { GLTFLoader }  from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

export interface LoadedCharacter {
  group:  THREE.Group;
  mixer:  THREE.AnimationMixer;
  clips:  Map<string, THREE.AnimationClip>;
}

export class CharacterLoader {
  private static readonly _draco: DRACOLoader = (() => {
    const d = new DRACOLoader();
    d.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    return d;
  })();

  private static readonly _gltf: GLTFLoader = (() => {
    const l = new GLTFLoader();
    l.setDRACOLoader(CharacterLoader._draco);
    return l;
  })();

  /** Текущая загруженная модель (для dispose при смене) */
  private _currentGroup: THREE.Group | null = null;
  private _currentMixer: THREE.AnimationMixer | null = null;

  // ── Публичный API ────────────────────────────────────────────────────────────

  /**
   * Загружает персонажа по URL, предварительно освобождая VRAM старого.
   *
   * @param modelUrl  Путь до GLB-файла (/models/character/...)
   * @param scene     Сцена THREE.js — предыдущая модель удаляется из неё
   * @returns         LoadedCharacter с group, mixer и clips
   */
  async setCharacter(modelUrl: string, scene: THREE.Scene): Promise<LoadedCharacter> {
    // ── 1. Освобождаем VRAM предыдущей модели ─────────────────────────────
    if (this._currentGroup) {
      this._disposeGroup(this._currentGroup, scene);
      this._currentGroup = null;
    }
    if (this._currentMixer) {
      this._currentMixer.stopAllAction();
      this._currentMixer = null;
    }

    // ── 2. Загрузка новой модели ──────────────────────────────────────────
    const gltf = await CharacterLoader._gltf.loadAsync(modelUrl);

    const group = new THREE.Group();
    group.add(gltf.scene);

    // Включаем тени и усиливаем envMap
    gltf.scene.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow    = true;
      obj.receiveShadow = true;
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        obj.material.envMapIntensity = 1.2;
        obj.material.needsUpdate     = true;
      }
    });

    scene.add(group);

    // ── 3. Инициализируем AnimationMixer ──────────────────────────────────
    const mixer = new THREE.AnimationMixer(gltf.scene);

    const clips = new Map<string, THREE.AnimationClip>();
    for (const clip of gltf.animations) {
      clips.set(clip.name, clip);
    }

    this._currentGroup = group;
    this._currentMixer = mixer;

    return { group, mixer, clips };
  }

  /**
   * Освобождает все ресурсы текущей модели (без загрузки новой).
   * Вызывайте при уничтожении сцены.
   */
  dispose(scene: THREE.Scene): void {
    if (this._currentGroup) {
      this._disposeGroup(this._currentGroup, scene);
      this._currentGroup = null;
    }
    if (this._currentMixer) {
      this._currentMixer.stopAllAction();
      this._currentMixer = null;
    }
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  /**
   * Полная очистка VRAM:
   * traverse → geometry.dispose() / all materials.dispose() / all textures.dispose()
   */
  private _disposeGroup(group: THREE.Group, scene: THREE.Scene): void {
    group.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;

      // Geometry
      obj.geometry.dispose();

      // Materials + Textures
      const mats = Array.isArray(obj.material)
        ? obj.material
        : [obj.material as THREE.Material];

      for (const mat of mats) {
        // Перебираем все свойства материала и диспозируем текстуры
        for (const key of Object.keys(mat)) {
          const val = (mat as Record<string, unknown>)[key];
          if (val instanceof THREE.Texture) {
            val.dispose();
          }
        }
        mat.dispose();
      }
    });

    scene.remove(group);
  }
}
