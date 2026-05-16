/**
 * game/premium-effects.ts — Кастомные шейдеры для премиум-персонажей
 *
 * Согласно ТЗ: "Написать THREE.ShaderMaterial для премиум-персонажей,
 * создающий эффект голограммы, переливающегося золотого градиента
 * или бегущих неоновых киберпанк-линий по телу модели."
 *
 * Экспортируемые функции:
 *   createHologramMaterial()  — полупрозрачный голографический сканлайн-эффект
 *   createGoldMaterial()      — переливающийся золотой градиент
 *   createCyberpunkMaterial() — бегущие неоновые линии
 *
 * Применение:
 *   applyPremiumEffect(model, 'hologram');  // заменяет материалы модели
 *   updatePremiumEffects(elapsed);          // вызывать каждый кадр
 */

import * as THREE from 'three';

export type PremiumEffectType = 'hologram' | 'gold' | 'cyberpunk' | 'prism';

// Единый список всех активных премиум-материалов (для обновления uniform time)
const _activeMaterials: THREE.ShaderMaterial[] = [];

// ── HOLOGRAM ──────────────────────────────────────────────────────────────────

const hologramVert = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;
  uniform float uTime;

  void main() {
    vNormal   = normalize(normalMatrix * normal);
    vPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    vUv       = uv;

    // Лёгкое мерцание — сдвиг вершин по нормали
    vec3 pos = position + normal * 0.008 * sin(uTime * 6.0 + position.y * 12.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const hologramFrag = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;
  uniform float uTime;
  uniform vec3  uColor;

  void main() {
    // Сканлайны
    float scanline = step(0.5, fract(vUv.y * 60.0 + uTime * 2.5));

    // Рёберный свет (fresnel)
    vec3 viewDir  = normalize(cameraPosition - vPosition);
    float fresnel = pow(1.0 - abs(dot(viewDir, vNormal)), 2.0);

    // Мерцание
    float flicker = 0.85 + 0.15 * sin(uTime * 23.0);

    float alpha  = (0.35 + 0.45 * fresnel + 0.12 * scanline) * flicker;
    vec3  color  = uColor * (1.2 + 0.5 * scanline + fresnel * 0.8);

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.95));
  }
`;

export function createHologramMaterial(color = new THREE.Color(0x00c8ff)): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader:   hologramVert,
    fragmentShader: hologramFrag,
    uniforms: {
      uTime:  { value: 0 },
      uColor: { value: color },
    },
    transparent:  true,
    side:         THREE.DoubleSide,
    depthWrite:   false,
    blending:     THREE.AdditiveBlending,
  });
  _activeMaterials.push(mat);
  return mat;
}

// ── GOLD ─────────────────────────────────────────────────────────────────────

const goldVert = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;

  void main() {
    vNormal   = normalize(normalMatrix * normal);
    vPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    vUv       = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const goldFrag = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;
  uniform float uTime;

  // Золотые цвета
  const vec3 GOLD_DARK   = vec3(0.72, 0.45, 0.05);
  const vec3 GOLD_MID    = vec3(1.0,  0.84, 0.25);
  const vec3 GOLD_BRIGHT = vec3(1.0,  0.97, 0.72);

  void main() {
    vec3 viewDir  = normalize(cameraPosition - vPosition);
    float fresnel = pow(1.0 - abs(dot(viewDir, vNormal)), 1.5);

    // Переливающийся градиент по UV + времени
    float wave = sin(vUv.y * 8.0 - uTime * 1.8) * 0.5 + 0.5;
    float shimmer = sin(vUv.x * 12.0 + uTime * 2.2) * 0.5 + 0.5;
    float t = wave * 0.6 + shimmer * 0.4;

    vec3 baseColor = mix(GOLD_DARK, mix(GOLD_MID, GOLD_BRIGHT, shimmer * 0.5), t);
    // Усиливаем края
    baseColor = mix(baseColor, GOLD_BRIGHT, fresnel * 0.6);

    // Блик
    float spec = pow(max(dot(vNormal, normalize(vec3(1.0,2.0,1.0))), 0.0), 32.0);
    baseColor += spec * 0.4 * GOLD_BRIGHT;

    gl_FragColor = vec4(baseColor, 1.0);
  }
`;

export function createGoldMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader:   goldVert,
    fragmentShader: goldFrag,
    uniforms: { uTime: { value: 0 } },
    side: THREE.FrontSide,
  });
  _activeMaterials.push(mat);
  return mat;
}

// ── CYBERPUNK ─────────────────────────────────────────────────────────────────

const cyberpunkVert = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    vNormal   = normalize(normalMatrix * normal);
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vUv       = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const cyberpunkFrag = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec2 vUv;
  uniform float uTime;

  const vec3 NEON_CYAN    = vec3(0.0, 1.0, 0.9);
  const vec3 NEON_MAGENTA = vec3(1.0, 0.1, 0.8);
  const vec3 NEON_BLUE    = vec3(0.1, 0.4, 1.0);
  const vec3 BASE_DARK    = vec3(0.04, 0.04, 0.10);

  void main() {
    // Бегущие горизонтальные линии
    float speed1 = uTime * 1.4;
    float speed2 = uTime * 0.9;

    float line1 = step(0.92, fract(vUv.y * 20.0 - speed1));
    float line2 = step(0.96, fract(vUv.y * 40.0 + speed2 * 0.5));
    float line3 = step(0.98, fract(vUv.x * 30.0 + speed1 * 0.3));

    // Пульсирующий выбор цвета линий
    float t = sin(uTime * 0.7) * 0.5 + 0.5;
    vec3 lineColor = mix(NEON_CYAN, NEON_MAGENTA, t);
    lineColor = mix(lineColor, NEON_BLUE, line3);

    // Fresnel для края
    vec3 viewDir  = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - abs(dot(viewDir, vNormal)), 2.5);

    vec3 base  = BASE_DARK + fresnel * 0.15 * NEON_BLUE;
    float glow = line1 + line2 * 0.6 + line3 * 0.4 + fresnel * 0.4;
    vec3 color = base + glow * lineColor;

    float alpha = 0.88 + fresnel * 0.1;
    gl_FragColor = vec4(color, alpha);
  }
`;

export function createCyberpunkMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader:   cyberpunkVert,
    fragmentShader: cyberpunkFrag,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    side: THREE.FrontSide,
  });
  _activeMaterials.push(mat);
  return mat;
}

// ── PRISM (Агент) ─────────────────────────────────────────────────────────────
// Фиолетово-кристаллическое переливающееся свечение

const prismVert = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;
  uniform float uTime;

  void main() {
    vNormal   = normalize(normalMatrix * normal);
    vPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    vUv       = uv;
    // Лёгкая пульсирующая деформация по нормали
    vec3 pos  = position + normal * 0.006 * sin(uTime * 4.0 + position.y * 8.0 + position.x * 5.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const prismFrag = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec2 vUv;
  uniform float uTime;

  const vec3 PURPLE      = vec3(0.55, 0.12, 1.0);
  const vec3 VIOLET      = vec3(0.85, 0.30, 1.0);
  const vec3 STAR_WHITE  = vec3(0.95, 0.90, 1.0);
  const vec3 DEEP_PURPLE = vec3(0.22, 0.04, 0.45);

  float star(vec2 uv, float size) {
    vec2 q = abs(fract(uv * 8.0) - 0.5);
    return smoothstep(size, size * 0.3, max(q.x, q.y));
  }

  void main() {
    vec3 viewDir  = normalize(cameraPosition - vPosition);
    float fresnel = pow(1.0 - abs(dot(viewDir, vNormal)), 1.8);

    // Плавно переливающийся градиент фиолет → белый
    float wave1 = sin(vUv.y * 10.0 - uTime * 1.6) * 0.5 + 0.5;
    float wave2 = sin(vUv.x *  7.0 + uTime * 1.1) * 0.5 + 0.5;
    float t     = wave1 * 0.55 + wave2 * 0.45;

    vec3 baseColor = mix(DEEP_PURPLE, mix(PURPLE, VIOLET, t), t);
    // Добавляем звёздные блики
    float sp = star(vUv + vec2(uTime * 0.04, 0.0), 0.06);
    baseColor = mix(baseColor, STAR_WHITE, sp * 0.7);

    // Яркая кайма по рёбрам (fresnel)
    baseColor = mix(baseColor, STAR_WHITE, fresnel * 0.75);

    // Мерцание
    float flicker = 0.92 + 0.08 * sin(uTime * 17.0);
    float alpha   = (0.70 + 0.25 * fresnel + sp * 0.15) * flicker;

    gl_FragColor = vec4(baseColor, clamp(alpha, 0.0, 1.0));
  }
`;

export function createPrismMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader:   prismVert,
    fragmentShader: prismFrag,
    uniforms: { uTime: { value: 0 } },
    transparent:  true,
    side:         THREE.FrontSide,
    depthWrite:   true,
    blending:     THREE.NormalBlending,
  });
  _activeMaterials.push(mat);
  return mat;
}

// ── Применить эффект к модели ─────────────────────────────────────────────────

/**
 * Заменяет материалы всех мешей в объекте на премиум-шейдер.
 * Сохраняет оригинальные материалы в userData.originalMaterials.
 */
export function applyPremiumEffect(
  model:  THREE.Object3D,
  effect: PremiumEffectType,
): void {
  let mat: THREE.ShaderMaterial;

  switch (effect) {
    case 'hologram':  mat = createHologramMaterial(); break;
    case 'gold':      mat = createGoldMaterial();     break;
    case 'cyberpunk': mat = createCyberpunkMaterial(); break;
    case 'prism':     mat = createPrismMaterial();     break;
  }

  model.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;

    // Сохраняем оригинальные материалы
    if (!obj.userData['originalMaterials']) {
      obj.userData['originalMaterials'] = obj.material;
    }
    obj.material = mat;
  });
}

/**
 * Восстанавливает оригинальные материалы (снять премиум-эффект).
 */
export function removePremiumEffect(model: THREE.Object3D): void {
  model.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData['originalMaterials']) {
      obj.material = obj.userData['originalMaterials'] as THREE.Material;
      delete obj.userData['originalMaterials'];
    }
  });
}

/**
 * Обновляет uniform uTime у всех активных премиум-материалов.
 * Вызывайте каждый кадр: updatePremiumEffects(clock.elapsedTime)
 */
export function updatePremiumEffects(elapsed: number): void {
  for (const mat of _activeMaterials) {
    if (mat.uniforms['uTime']) {
      mat.uniforms['uTime'].value = elapsed;
    }
  }
}

/**
 * Удаляет все материалы из списка активных (вызывать при dispose сцены).
 */
export function clearPremiumEffects(): void {
  for (const mat of _activeMaterials) {
    mat.dispose();
  }
  _activeMaterials.length = 0;
}
