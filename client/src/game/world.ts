/**
 * game/world.ts — Игровой мир в стиле TON Blockchain / Telegram
 *
 * ⚡ МОБИЛЬНАЯ ОПТИМИЗАЦИЯ:
 *   • Только 3 лайта суммарно (AmbientLight + DirectionalLight + 1 PointLight)
 *   • Весь «глоу» — через emissive + MeshBasicMaterial (без реальных PointLight)
 *   • Трава — Points (один draw call) вместо 800+ PlaneGeometry
 *   • Деревья — InstancedMesh (3 draw calls для всех)
 *   • Максимум ~120 объектов в сцене
 *
 * Анимируемые объекты → updateWorldAnimations(elapsed: number)
 *
 * Палитра TON:
 *   Primary #0098EA  Secondary #1C1F2E  Accent #00C6FF
 *   Crystal #7B68EE  Teal #00D4B8       Dark #080C18
 */
import * as THREE from 'three';
import { buildMaze } from './maze';

// ══════════════════════════════════════════════════════════════════════════════
//  СИСТЕМА КОЛЛИЗИЙ — экспортируемые типы и данные
// ══════════════════════════════════════════════════════════════════════════════

/** Плоская платформа — можно стоять сверху */
export interface PlatformBox {
  type: 'platform';
  minX: number; maxX: number;
  minZ: number; maxZ: number;
  topY: number;
}

/** Наклонная рампа — поверхность меняет Y от minZ к maxZ */
export interface RampBox {
  type: 'ramp';
  minX: number; maxX: number;
  minZ: number; maxZ: number;
  yAtMinZ: number;
  yAtMaxZ: number;
}

/** Цилиндрическая стена — блокирует XZ движение */
export interface CylinderWall {
  type: 'cylinder';
  cx: number; cz: number;
  radius: number;
  minY: number; maxY: number;
}

/** Прямоугольная стена — блокирует XZ движение */
export interface BoxWall {
  type: 'boxwall';
  minX: number; maxX: number;
  minZ: number; maxZ: number;
  minY: number; maxY: number;
}

export type CollisionShape = PlatformBox | RampBox | CylinderWall | BoxWall;

/** Все коллайдеры сцены, заполняются в buildWorld() */
const _shapes: CollisionShape[] = [];

export function getCollisionShapes(): CollisionShape[] {
  return _shapes;
}

// ── Цвета ─────────────────────────────────────────────────────────────────────
const C = {
  sky:       0x080c18,
  tonBlue:   0x0098ea,
  tonBright: 0x00c6ff,
  teal:      0x00d4b8,
  purple:    0x7b68ee,
  midBlue:   0x1565c0,
};

// ── Анимируемые объекты ───────────────────────────────────────────────────────
let _lanternLights: THREE.PointLight[]  = [];   // для мигания/пульсации
let _tonDiamond:    THREE.Mesh   | null = null;
let _tonRing:       THREE.Mesh   | null = null;
let _floatCrystals: THREE.Mesh[]        = [];
let _stars:         THREE.Points | null = null;
let _nodeRings:     THREE.Mesh[]        = [];

// Новые анимируемые объекты (метавселенная)
let _ferrisWheelInner: THREE.Group  | null = null;   // вращающаяся часть колеса
let _portalRing:       THREE.Mesh   | null = null;   // вращающийся портал
let _portalRing2:      THREE.Mesh   | null = null;
let _bridgeBeam:       THREE.Mesh   | null = null;   // пульсирующий луч моста
let _skyTextMesh:      THREE.Mesh   | null = null;   // текст в небе (для лёгкого парения)

// Новые объекты (расширение карты)
let _lighthouseBeam:   THREE.Mesh   | null = null;   // вращающийся луч маяка
let _trainGroup:       THREE.Group  | null = null;   // группа поезда (для покачивания)
let _rocketFlame:      THREE.Mesh   | null = null;   // пламя ракеты
let _islandCrystals:   THREE.Mesh[] = [];             // кристаллы на парящих островах

// ── Точка входа ───────────────────────────────────────────────────────────────
export function buildWorld(scene: THREE.Scene): void {
  _tonDiamond = null; _tonRing = null;
  _floatCrystals = []; _nodeRings = [];
  _ferrisWheelInner = null; _portalRing = null; _portalRing2 = null;
  _bridgeBeam = null; _skyTextMesh = null;
  _lanternLights = [];
  _lighthouseBeam = null; _trainGroup = null; _rocketFlame = null;
  _islandCrystals = [];
  _shapes.length = 0; // сбрасываем коллайдеры

  setupAtmosphere(scene);
  buildGround(scene);
  addStars(scene);
  addFloatingParticles(scene);
  addTonCenterpiece(scene);
  addHexNodes(scene);
  addTrees(scene);
  addCrystalClusters(scene);
  addGrass(scene);
  addLanternPosts(scene);

  // ── Зона метавселенной (север) ────────────────────────────────────────────
  addGlowBridge(scene);
  addFerrisWheel(scene);
  addMetaversePlaza(scene);
  addSkyText(scene);

  // ── Расширение карты — новые зоны ─────────────────────────────────────────
  addTrainStation(scene);      // Ж/д станция + поезд       (z = -35…-70)
  addCityBlock(scene);         // Городской квартал          (x = -25…-58, z = -10…-45)
  addLighthouse(scene);        // Маяк                       (x = 40,  z = -22)
  addTonPyramid(scene);        // Ступенчатая пирамида ТОН   (x = 35,  z = -55)
  addFloatingIslands(scene);   // Парящие острова            (x = -40…-58, z = 18…46)
  addRocketPad(scene);         // Ракетная площадка          (x = -22, z = -60)
  addArena(scene);             // Арена / амфитеатр          (x = 0,   z = -90)

  // ── Лабиринт-подземелье (async, fire-and-forget) ─────────────────────────
  void buildMaze(scene, _shapes);
}

/** Вызывается каждый кадр из scene.ts */
export function updateWorldAnimations(t: number): void {
  if (_tonDiamond) {
    _tonDiamond.rotation.y = t * 0.45;
    _tonDiamond.rotation.x = Math.sin(t * 0.3) * 0.08;
    _tonDiamond.position.y = 7.5 + Math.sin(t * 0.7) * 0.5;
  }
  if (_tonRing) {
    _tonRing.rotation.y = -t * 0.3;
    _tonRing.rotation.x = Math.sin(t * 0.2) * 0.05;
  }
  for (let i = 0; i < _floatCrystals.length; i++) {
    const c  = _floatCrystals[i]!;
    const sp = (c.userData['sp'] as number) ?? 1;
    const by = (c.userData['baseY'] as number) ?? 0;
    c.rotation.y += 0.012 * sp;
    c.position.y  = by + Math.sin(t * sp + i) * 0.2;
  }
  for (let i = 0; i < _nodeRings.length; i++) {
    _nodeRings[i]!.rotation.y = t * (0.5 + i * 0.1);
  }
  if (_stars) _stars.rotation.y = t * 0.012;

  // ── Фонари — лёгкая пульсация интенсивности ──────────────────────────────
  for (let i = 0; i < _lanternLights.length; i++) {
    const base = (_lanternLights[i]!.userData['baseIntensity'] as number) ?? 3;
    _lanternLights[i]!.intensity = base + Math.sin(t * 1.8 + i * 1.3) * 0.4;
  }

  // ── Анимации новой зоны ───────────────────────────────────────────────────
  // Колесо обозрения — медленное вращение
  if (_ferrisWheelInner) {
    _ferrisWheelInner.rotation.z = t * 0.35;
  }

  // Портальные кольца — быстрое вращение в разные стороны
  if (_portalRing)  _portalRing.rotation.z  =  t * 1.4;
  if (_portalRing2) _portalRing2.rotation.z = -t * 0.9;

  // Текст в небе — лёгкое парение
  if (_skyTextMesh) {
    _skyTextMesh.position.y = 26 + Math.sin(t * 0.4) * 0.8;
  }

  // ── Анимации новых зон ────────────────────────────────────────────────────
  // Луч маяка — медленное вращение
  if (_lighthouseBeam) {
    _lighthouseBeam.rotation.y = t * 1.2;
  }
  // Пламя ракеты — пульсирующий размер
  if (_rocketFlame) {
    const s = 0.9 + Math.sin(t * 8.0) * 0.15;
    _rocketFlame.scale.set(s, 0.9 + Math.sin(t * 12.0) * 0.1, s);
  }
  // Кристаллы на островах — вращение
  for (let i = 0; i < _islandCrystals.length; i++) {
    const c = _islandCrystals[i]!;
    c.rotation.y += 0.01 * (1 + i * 0.2);
    c.position.y = (c.userData['baseY'] as number) + Math.sin(t * 0.8 + i) * 0.15;
  }
}

// ════════════════════════════════════════════════════════════════════════════════
//  АТМОСФЕРА — только 3 лайта на всю сцену
// ════════════════════════════════════════════════════════════════════════════════
function setupAtmosphere(scene: THREE.Scene): void {
  scene.background = new THREE.Color(C.sky);
  scene.fog        = new THREE.FogExp2(0x0a1228, 0.018);

  // 1. Ambient — поднят для лучшей общей видимости мира
  scene.add(new THREE.AmbientLight(0x6688bb, 5.5));

  // 2. Directional — главный «солнечный» свет с тенями
  const dir = new THREE.DirectionalLight(0xccddff, 5.0);
  dir.position.set(25, 50, 20);
  dir.castShadow              = true;
  dir.shadow.mapSize.width    = 1024;
  dir.shadow.mapSize.height   = 1024;
  dir.shadow.camera.near      = 1;
  dir.shadow.camera.far       = 200;
  dir.shadow.camera.left      = -70;
  dir.shadow.camera.right     = 70;
  dir.shadow.camera.top       = 70;
  dir.shadow.camera.bottom    = -70;
  dir.shadow.bias             = -0.001;
  dir.shadow.normalBias       = 0.02;
  scene.add(dir);

  // 3. Контровой (fill) свет снизу — добавляет объём
  const fill = new THREE.DirectionalLight(0x0033aa, 0.6);
  fill.position.set(-15, -8, -10);
  scene.add(fill);

  // 4. Центральный PointLight — «сердце» TON
  const center = new THREE.PointLight(C.tonBright, 4, 60, 1.2);
  center.position.set(0, 8, 0);
  scene.add(center);
}

// ════════════════════════════════════════════════════════════════════════════════
//  ПОЛ — гексагональная сетка
// ════════════════════════════════════════════════════════════════════════════════
function buildGround(scene: THREE.Scene): void {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshStandardMaterial({
      map: createHexGroundTexture(),
      roughness: 0.85,
      metalness: 0.05,
    }),
  );
  ground.rotation.x   = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Светящаяся сетка поверх (additive, без лайта)
  const grid = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshBasicMaterial({
      map: createHexGridGlow(), transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  grid.rotation.x = -Math.PI / 2;
  grid.position.y  = 0.01;
  scene.add(grid);
}

function createHexGroundTexture(): THREE.CanvasTexture {
  const S = 512, R = 24;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#06090f';
  ctx.fillRect(0, 0, S, S);
  const w = Math.sqrt(3) * R, h = 2 * R;
  const cols = Math.ceil(S / w) + 2;
  const rows = Math.ceil(S / (h * 0.75)) + 2;
  for (let row = -1; row < rows; row++) {
    for (let col = -1; col < cols; col++) {
      const cx = col * w + (row % 2 === 1 ? w / 2 : 0);
      const cy = row * h * 0.75;
      drawHex(ctx, cx, cy, R - 1);
      const seed = (row * 97 + col * 53) & 127;
      ctx.fillStyle = seed < 10 ? '#0d2a50' : seed < 25 ? '#080f20' : '#060c18';
      ctx.fill();
      ctx.strokeStyle = '#0a2040';
      ctx.lineWidth   = 1;
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  return tex;
}

function createHexGridGlow(): THREE.CanvasTexture {
  const S = 256, R = 20;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const w = Math.sqrt(3) * R, h = 2 * R;
  const cols = Math.ceil(S / w) + 2;
  const rows = Math.ceil(S / (h * 0.75)) + 2;
  for (let row = -1; row < rows; row++) {
    for (let col = -1; col < cols; col++) {
      const cx = col * w + (row % 2 === 1 ? w / 2 : 0);
      const cy = row * h * 0.75;
      const seed = (row * 113 + col * 71) & 127;
      drawHex(ctx, cx, cy, R - 1);
      ctx.fillStyle = 'transparent'; ctx.fill();
      ctx.strokeStyle = seed < 20
        ? `rgba(0,198,255,${0.5 + (seed / 20) * 0.3})`
        : `rgba(0,120,200,0.12)`;
      ctx.lineWidth = seed < 20 ? 1.5 : 0.6;
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  return tex;
}

function drawHex(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a  = (Math.PI / 3) * i - Math.PI / 6;
    const px = cx + r * Math.cos(a);
    const py = cy + r * Math.sin(a);
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath();
}

// ════════════════════════════════════════════════════════════════════════════════
//  ЗВЁЗДЫ — 1 Points объект
// ════════════════════════════════════════════════════════════════════════════════
function addStars(scene: THREE.Scene): void {
  const count  = 500;
  const pos    = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi   = Math.random() * Math.PI * 0.5;
    const r     = 80 + Math.random() * 50;
    pos[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.cos(phi) + 5;
    pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    const t = Math.random();
    colors[i * 3]     = t < 0.5 ? 1 : 0.7;
    colors[i * 3 + 1] = t < 0.5 ? 1 : 0.8;
    colors[i * 3 + 2] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));
  _stars = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.28, vertexColors: true, transparent: true, opacity: 0.9,
  }));
  scene.add(_stars);
}

// ════════════════════════════════════════════════════════════════════════════════
//  ПЛАВАЮЩИЕ ЧАСТИЦЫ — 1 Points объект
// ════════════════════════════════════════════════════════════════════════════════
function addFloatingParticles(scene: THREE.Scene): void {
  const count = 60;
  const pos   = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = 5 + Math.random() * 30;
    pos[i * 3]     = Math.cos(a) * d;
    pos[i * 3 + 1] = 0.5 + Math.random() * 7;
    pos[i * 3 + 2] = Math.sin(a) * d;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.1, color: C.tonBright,
    transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false,
  })));
}

// ════════════════════════════════════════════════════════════════════════════════
//  TON DIAMOND — без собственного PointLight (используем центральный)
// ════════════════════════════════════════════════════════════════════════════════
function addTonCenterpiece(scene: THREE.Scene): void {
  // Постамент — 3 уровня (MeshStandardMaterial: металлический пьедестал)
  for (let i = 0; i < 3; i++) {
    const r  = 4.5 - i * 0.7;
    const ht = 0.5;
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r + 0.2, ht, 6),
      new THREE.MeshStandardMaterial({
        color:             0x0a1f3d,
        emissive:          new THREE.Color(C.tonBlue),
        emissiveIntensity: 0.35 + i * 0.12,
        roughness:         0.25,
        metalness:         0.75,
      }),
    );
    base.position.y      = ht / 2 + i * ht;
    base.castShadow      = true;
    base.receiveShadow   = true;
    scene.add(base);

    // Светящееся кольцо обода
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(r, 0.06, 6, 24),
      new THREE.MeshBasicMaterial({ color: C.tonBright, transparent: true, opacity: 0.65,
        blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ht + i * ht;
    scene.add(ring);
    if (i === 2) _tonRing = ring;
  }

  // Коллайдер постамента — цилиндр радиуса 4.5, высота 1.5
  _shapes.push({ type: 'cylinder', cx: 0, cz: 0, radius: 4.6, minY: 0, maxY: 1.5 });
  // Верхняя поверхность постамента — можно запрыгнуть сверху
  _shapes.push({ type: 'platform', minX: -3.2, maxX: 3.2, minZ: -3.2, maxZ: 3.2, topY: 1.5 });

  // Алмаз — MeshStandardMaterial: прозрачный кристалл с бликами
  _tonDiamond = new THREE.Mesh(
    new THREE.OctahedronGeometry(2.2, 1),
    new THREE.MeshStandardMaterial({
      color:             0x002244,
      emissive:          new THREE.Color(C.tonBlue),
      emissiveIntensity: 1.0,
      roughness:         0.05,
      metalness:         0.3,
      transparent:       true,
      opacity:           0.92,
    }),
  );
  _tonDiamond.position.set(0, 7.5, 0);
  _tonDiamond.castShadow = true;
  scene.add(_tonDiamond);

  // Сердечник
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.1, 0),
    new THREE.MeshBasicMaterial({ color: C.tonBright, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  _tonDiamond.add(core);

  // Вертикальный луч
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.35, 12, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: C.tonBright, transparent: true, opacity: 0.1,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  beam.position.y = 2;
  scene.add(beam);
}

// ════════════════════════════════════════════════════════════════════════════════
//  HEX NODES — 6 узлов (без собственных PointLight)
// ════════════════════════════════════════════════════════════════════════════════
function addHexNodes(scene: THREE.Scene): void {
  // [x, z, scale, color] — 6 узлов вместо 14
  const nodes: [number, number, number, number][] = [
    [ 14,  0,  1.0, C.tonBlue  ],
    [-14,  0,  1.0, C.teal     ],
    [  7, 12,  0.9, C.purple   ],
    [ -7, 12,  0.9, C.tonBright],
    [  7,-12,  0.9, C.tonBlue  ],
    [ -7,-12,  0.9, C.teal     ],
  ];

  for (const [x, z, sc, col] of nodes) placeHexNode(scene, x, z, sc, col);

  // Соединительные арки (дешёвые Line объекты)
  const pairs: [number, number][] = [[0,2],[0,4],[1,3],[1,5],[2,3],[4,5]];
  const lineMat = new THREE.LineBasicMaterial({
    color: C.tonBlue, transparent: true, opacity: 0.2,
    blending: THREE.AdditiveBlending,
  });
  for (const [a, b] of pairs) {
    const na = nodes[a], nb = nodes[b];
    if (!na || !nb) continue;
    const [ax, az] = na, [bx, bz] = nb;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(ax, 0.3, az),
      new THREE.Vector3((ax + bx) / 2, 1.2, (az + bz) / 2),
      new THREE.Vector3(bx, 0.3, bz),
    );
    scene.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getPoints(16)),
      lineMat,
    ));
  }
}

function placeHexNode(
  scene: THREE.Scene, x: number, z: number, scale: number, color: number,
): void {
  // Платформа — MeshStandardMaterial: металлические шестиугольные плиты
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6 * scale, 1.8 * scale, 0.22, 6),
    new THREE.MeshStandardMaterial({
      color:             0x071428,
      emissive:          new THREE.Color(color),
      emissiveIntensity: 0.45,
      roughness:         0.3,
      metalness:         0.8,
    }),
  );
  base.position.set(x, 0.11, z);
  base.receiveShadow = true;
  scene.add(base);

  // Кольцо (MeshBasicMaterial — без лайта)
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.6 * scale, 0.055, 5, 14),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.set(x, 0.24, z);
  scene.add(ring);
  _nodeRings.push(ring);

  // Кристалл (эмиссивный, анимируется)
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.45 * scale, 0),
    new THREE.MeshLambertMaterial({
      color: 0x001133, emissive: new THREE.Color(color),
      emissiveIntensity: 0.9, transparent: true, opacity: 0.88,
    }),
  );
  crystal.position.set(x, 0.75 * scale, z);
  crystal.rotation.y = Math.random() * Math.PI;
  crystal.userData['baseY'] = 0.75 * scale;
  crystal.userData['sp']    = 0.7 + Math.random() * 0.6;
  scene.add(crystal);
  _floatCrystals.push(crystal);
}

// ════════════════════════════════════════════════════════════════════════════════
//  ДЕРЕВЬЯ — InstancedMesh (3 draw calls для всех 12 деревьев)
// ════════════════════════════════════════════════════════════════════════════════
function addTrees(scene: THREE.Scene): void {
  const positions: [number, number, number][] = [
    [ 10,  5, 1.2], [-10,  6, 1.0], [  5, 18, 1.1],
    [ -5, 20, 0.9], [ 18, 10, 1.2], [-18, 12, 1.0],
    [  8,-10, 1.0], [ -8,-12, 1.1], [ 20, -8, 0.9],
    [-20, -6, 1.0], [  0, 25, 0.9], [  0,-26, 0.9],
  ];
  const N = positions.length;

  // ── Стволы — один InstancedMesh
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 2.5, 6);
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x071428, emissive: new THREE.Color(C.tonBlue), emissiveIntensity: 0.08 });
  const trunks   = new THREE.InstancedMesh(trunkGeo, trunkMat, N);

  // ── Нижние конусы кроны
  const cone0Geo = new THREE.ConeGeometry(1.6, 1.8, 6);
  const cone0Mat = new THREE.MeshLambertMaterial({ color: 0x002244, emissive: new THREE.Color(C.tonBlue), emissiveIntensity: 0.55, transparent: true, opacity: 0.88 });
  const cones0   = new THREE.InstancedMesh(cone0Geo, cone0Mat, N);

  // ── Верхние конусы кроны
  const cone1Geo = new THREE.ConeGeometry(0.9, 1.5, 6);
  const cone1Mat = new THREE.MeshLambertMaterial({ color: 0x001133, emissive: new THREE.Color(C.teal), emissiveIntensity: 0.7, transparent: true, opacity: 0.85 });
  const cones1   = new THREE.InstancedMesh(cone1Geo, cone1Mat, N);

  const dummy = new THREE.Object3D();
  const treeColors = [C.tonBlue, C.teal, C.purple, C.tonBright];

  for (let i = 0; i < N; i++) {
    const [x, z, s] = positions[i]!;
    const rot = (i * 1.37) % (Math.PI * 2); // псевдо-случайный поворот

    // Ствол
    dummy.position.set(x, 1.25 * s, z);
    dummy.rotation.y = rot;
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    // Нижний конус
    dummy.position.set(x, 2.8 * s, z);
    dummy.updateMatrix();
    cones0.setMatrixAt(i, dummy.matrix);

    // Верхний конус
    dummy.position.set(x, 4.1 * s, z);
    dummy.scale.setScalar(s * 0.85);
    dummy.updateMatrix();
    cones1.setMatrixAt(i, dummy.matrix);

    // Вершинный кристалл (маленький, не InstancedMesh — их всего 12)
    const tip = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.2 * s, 0),
      new THREE.MeshBasicMaterial({ color: treeColors[i % treeColors.length]!, transparent: true, opacity: 0.9 }),
    );
    tip.position.set(x, 5.5 * s, z);
    scene.add(tip);
  }

  trunks.instanceMatrix.needsUpdate = true;
  cones0.instanceMatrix.needsUpdate = true;
  cones1.instanceMatrix.needsUpdate = true;

  trunks.castShadow = true;
  cones0.castShadow = true;
  cones1.castShadow = true;
  cones0.receiveShadow = true;
  cones1.receiveShadow = true;

  scene.add(trunks);
  scene.add(cones0);
  scene.add(cones1);
}

// ════════════════════════════════════════════════════════════════════════════════
//  КРИСТАЛЬНЫЕ КЛАСТЕРЫ — 8 кластеров, без PointLight
// ════════════════════════════════════════════════════════════════════════════════
function addCrystalClusters(scene: THREE.Scene): void {
  const clusters: [number, number, number][] = [
    [  4,  8, C.purple  ],
    [ -4,  9, C.teal    ],
    [ 11, -4, C.tonBright],
    [-11, -4, C.tonBlue  ],
    [  6,-16, C.purple   ],
    [ -6,-16, C.teal     ],
    [ 16,  5, C.tonBright],
    [-16,  4, C.tonBlue  ],
  ];
  for (const [cx, cz, col] of clusters) {
    placeCrystalCluster(scene, cx, cz, col);
  }
}

function placeCrystalCluster(
  scene: THREE.Scene, cx: number, cz: number, color: number,
): void {
  const count = 3 + Math.floor((Math.abs(cx * cz) % 1000) / 333); // детерминировано, не random
  const mat = new THREE.MeshLambertMaterial({
    color: 0x001122, emissive: new THREE.Color(color),
    emissiveIntensity: 0.7, transparent: true, opacity: 0.82,
  });
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + i * 0.3;
    const rad   = 0.3 + (i * 0.4) % 0.7;
    const h     = 0.5 + (i * 0.7) % 1.2;
    const r     = 0.12 + (i * 0.08) % 0.18;
    const crystal = new THREE.Mesh(
      new THREE.ConeGeometry(r, h, i % 2 === 0 ? 4 : 6),
      mat,
    );
    crystal.position.set(
      cx + Math.cos(angle) * rad,
      h / 2,
      cz + Math.sin(angle) * rad,
    );
    crystal.rotation.z = (i - 1) * 0.15;
    scene.add(crystal);

    // Каждый второй кристалл — плавающий
    if (i % 2 === 0) {
      crystal.userData['baseY'] = h / 2 + 0.2;
      crystal.userData['sp']    = 0.5 + i * 0.15;
      crystal.position.y        = crystal.userData['baseY'] as number;
      _floatCrystals.push(crystal);
    }
  }
}

// ════════════════════════════════════════════════════════════════════════════════
//  ТРАВА — Points (один draw call вместо 800+ PlaneGeometry)
// ════════════════════════════════════════════════════════════════════════════════
function addGrass(scene: THREE.Scene): void {
  const count = 400; // 400 точек-травинок — 1 draw call
  const pos   = new Float32Array(count * 3);
  const col   = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = (i * 2.399963) % (Math.PI * 2); // золотой угол — равномерное распределение
    const d = 3 + Math.sqrt(i / count) * 28;
    pos[i * 3]     = Math.cos(a) * d;
    pos[i * 3 + 1] = 0.05 + (i % 7) * 0.06;
    pos[i * 3 + 2] = Math.sin(a) * d;
    // Оттенки сине-зелёного
    const t = (i % 5) / 4;
    col[i * 3]     = 0;
    col[i * 3 + 1] = 0.15 + t * 0.2;
    col[i * 3 + 2] = 0.1 + t * 0.15;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.22, vertexColors: true,
    transparent: true, opacity: 0.65,
  })));
}

// ════════════════════════════════════════════════════════════════════════════════
//  🏮  ФОНАРНЫЕ СТОЛБЫ
// ════════════════════════════════════════════════════════════════════════════════
function addLanternPosts(scene: THREE.Scene): void {
  // Позиции вокруг центра + у моста
  const positions: [number, number][] = [
    [ 14,  0],  [ -14,  0],  [  0, 14],  [  0, -14],   // вокруг TON центра
    [  5, 29],  [ -5,  29],                              // вход на мост (север)
    [ 22, -18], [-22, -18],                              // у деревьев
  ];

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x1a2a3a, metalness: 0.85, roughness: 0.3,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0x223344, metalness: 0.9, roughness: 0.2,
  });
  const bulbMat = new THREE.MeshBasicMaterial({
    color: 0x88ddff, transparent: true, opacity: 0.95,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0x44aaff, transparent: true, opacity: 0.18,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });

  const poleGeo  = new THREE.CylinderGeometry(0.06, 0.09, 5.0, 6);
  const armGeo   = new THREE.CylinderGeometry(0.04, 0.04, 1.2, 5);
  const headGeo  = new THREE.CylinderGeometry(0.22, 0.16, 0.35, 8);
  const bulbGeo  = new THREE.SphereGeometry(0.13, 8, 6);
  const glowGeo  = new THREE.SphereGeometry(0.55, 8, 6);

  for (const [x, z] of positions) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    // Столб
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y    = 2.5;
    pole.castShadow    = true;
    pole.receiveShadow = true;
    group.add(pole);

    // Горизонтальный кронштейн
    const arm = new THREE.Mesh(armGeo, poleMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(0.6, 5.0, 0);
    arm.castShadow = true;
    group.add(arm);

    // Плафон
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(1.2, 5.08, 0);
    head.castShadow = true;
    group.add(head);

    // Лампочка
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(1.2, 4.88, 0);
    group.add(bulb);

    // Псевдо-гало (большой полупрозрачный шар)
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(1.2, 4.88, 0);
    group.add(glow);

    // Реальный PointLight
    const light = new THREE.PointLight(0x88ccff, 3.0, 22, 1.5);
    light.position.set(x + 1.2, 5.0, z);
    light.castShadow = false; // тени отключены для perf
    light.userData['baseIntensity'] = 3.0;
    scene.add(light);
    _lanternLights.push(light);

    scene.add(group);
  }
}

// ════════════════════════════════════════════════════════════════════════════════
//  🌉  СВЕТЯЩИЙСЯ МОСТ  (x от -4 до +4, z от 28 до 50, высота 3.5)
//  Рампы с обеих сторон — можно «карабкаться» по Z-оси и прыгать с вершины
// ════════════════════════════════════════════════════════════════════════════════
function addGlowBridge(scene: THREE.Scene): void {
  const bridgeColor  = 0x00c6ff;
  const bridgeDark   = 0x003355;
  const glowMat = new THREE.MeshBasicMaterial({
    color: bridgeColor, transparent: true, opacity: 0.75,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });

  // Вспомогательная функция: одна секция пролёта (MeshStandardMaterial — металл)
  const span = (x: number, y: number, z: number, ry: number,
                w: number, h: number, d: number, cast = true): THREE.Mesh => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({
        color:             bridgeDark,
        emissive:          new THREE.Color(bridgeColor),
        emissiveIntensity: 0.5,
        roughness:         0.2,
        metalness:         0.85,
      }),
    );
    m.rotation.y    = ry;
    m.position.set(x, y, z);
    m.castShadow    = cast;
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };

  // ── Опоры (4 колонны) ──────────────────────────────────────────────────
  for (const [bx, bz] of [[-3, 32], [3, 32], [-3, 46], [3, 46]] as [number, number][]) {
    span(bx, 1.75, bz, 0, 0.5, 3.5, 0.5);
    // Коллайдер колонны
    _shapes.push({ type: 'boxwall', minX: bx - 0.5, maxX: bx + 0.5, minZ: bz - 0.5, maxZ: bz + 0.5, minY: 0, maxY: 3.5 });
    // Светящийся ободок
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.6, 0.055, 6, 16),
      glowMat,
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(bx, 3.5, bz);
    scene.add(ring);
  }

  // ── Настил моста (основная плита) ────────────────────────────────────────
  span(0, 3.5, 39, 0, 8, 0.3, 14);
  // Коллайдер настила — платформа
  _shapes.push({ type: 'platform', minX: -4, maxX: 4, minZ: 32, maxZ: 46, topY: 3.65 });

  // ── Перила — левая и правая стороны ──────────────────────────────────────
  for (const sx of [-3.9, 3.9]) {
    span(sx, 4.0, 39, 0, 0.18, 0.5, 14, false);
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.06, 14),
      glowMat,
    );
    strip.position.set(sx, 4.28, 39);
    scene.add(strip);
    for (let iz = 29; iz <= 49; iz += 3) {
      span(sx, 4.25, iz, 0, 0.12, 0.9, 0.12, false);
    }
  }

  // ── Рампа северная (z ≈26.9→32, подъём 0.3→3.65) ─────────────────────────
  const rampGeo = new THREE.BoxGeometry(8, 0.28, 5.5);
  const rampMat = new THREE.MeshStandardMaterial({
    color:             bridgeDark,
    emissive:          new THREE.Color(bridgeColor),
    emissiveIntensity: 0.45,
    roughness:         0.25,
    metalness:         0.8,
  });
  const rampN = new THREE.Mesh(rampGeo, rampMat);
  rampN.rotation.x    = Math.atan2(3.5, 5.5);
  rampN.position.set(0, 1.75, 29.2);
  rampN.castShadow    = true;
  rampN.receiveShadow = true;
  scene.add(rampN);
  // Коллайдер северной рампы
  _shapes.push({ type: 'ramp', minX: -4, maxX: 4, minZ: 26.9, maxZ: 32.0, yAtMinZ: 0.25, yAtMaxZ: 3.65 });

  // ── Рампа южная (z ≈46.5→51.1, спуск 3.65→0.3) ──────────────────────────
  const rampS = new THREE.Mesh(rampGeo, rampMat);
  rampS.rotation.x    = -Math.atan2(3.5, 5.5);
  rampS.position.set(0, 1.75, 48.8);
  rampS.castShadow    = true;
  rampS.receiveShadow = true;
  scene.add(rampS);
  // Коллайдер южной рампы
  _shapes.push({ type: 'ramp', minX: -4, maxX: 4, minZ: 46.0, maxZ: 51.1, yAtMinZ: 3.65, yAtMaxZ: 0.25 });

  // ── Световой луч под мостом ───────────────────────────────────────────────
  _bridgeBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.45, 3.5, 6, 1, true),
    new THREE.MeshBasicMaterial({
      color: bridgeColor, transparent: true, opacity: 0.12,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  _bridgeBeam.position.set(0, 1.75, 39);
  scene.add(_bridgeBeam);

  // ── Знак на въезде ────────────────────────────────────────────────────────
  const signGeo  = new THREE.BoxGeometry(5, 1.5, 0.12);
  const signTex  = makeTextTexture('⬛ МЕТАМОСТ ⬛', 512, 80, '#00c6ff', '#001133', '700 36px system-ui');
  const signMesh = new THREE.Mesh(
    signGeo,
    new THREE.MeshBasicMaterial({ map: signTex, transparent: true }),
  );
  signMesh.position.set(0, 5.5, 27.5);
  scene.add(signMesh);
}

// ════════════════════════════════════════════════════════════════════════════════
//  🎡  КОЛЕСО ОБОЗРЕНИЯ  (x = -28, z = 52, высота ~13 м)
// ════════════════════════════════════════════════════════════════════════════════
function addFerrisWheel(scene: THREE.Scene): void {
  const WX = -28, WZ = 52;
  const RADIUS  = 7;
  const GONDOLAS = 8;

  // ── Стойки-опоры ─────────────────────────────────────────────────────────
  for (const [ox, oz] of [[-2.5, 0.5], [2.5, 0.5], [0, -2.5]] as [number, number][]) {
    const leg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.35, RADIUS + 0.5, 6),
      new THREE.MeshLambertMaterial({
        color: 0x071428,
        emissive: new THREE.Color(0x0098ea),
        emissiveIntensity: 0.3,
      }),
    );
    leg.position.set(WX + ox, (RADIUS + 0.5) / 2, WZ + oz);
    scene.add(leg);
  }

  // ── Ось колеса ────────────────────────────────────────────────────────────
  const axle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.3, 1.2, 8),
    new THREE.MeshLambertMaterial({ color: 0x1565c0, emissive: new THREE.Color(0x00c6ff), emissiveIntensity: 0.5 }),
  );
  axle.rotation.x = Math.PI / 2;
  axle.position.set(WX, RADIUS, WZ);
  scene.add(axle);

  // ── Группа вращения ───────────────────────────────────────────────────────
  _ferrisWheelInner = new THREE.Group();
  _ferrisWheelInner.position.set(WX, RADIUS, WZ);
  scene.add(_ferrisWheelInner);

  // Внешний обод (Torus)
  const rimMat = new THREE.MeshLambertMaterial({
    color: 0x072050, emissive: new THREE.Color(0x00c6ff), emissiveIntensity: 0.8,
  });
  _ferrisWheelInner.add(new THREE.Mesh(new THREE.TorusGeometry(RADIUS, 0.18, 8, 40), rimMat));

  // Внутренний обод
  _ferrisWheelInner.add(new THREE.Mesh(
    new THREE.TorusGeometry(RADIUS * 0.55, 0.1, 6, 32),
    new THREE.MeshLambertMaterial({ color: 0x051540, emissive: new THREE.Color(0x0098ea), emissiveIntensity: 0.6 }),
  ));

  // Спицы
  const spokeMat = new THREE.MeshLambertMaterial({
    color: 0x072050, emissive: new THREE.Color(0x0098ea), emissiveIntensity: 0.4,
  });
  for (let i = 0; i < GONDOLAS; i++) {
    const a = (i / GONDOLAS) * Math.PI * 2;
    // Спица от центра к ободу
    const spokeLen = RADIUS;
    const spoke = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.07, spokeLen, 5),
      spokeMat,
    );
    spoke.rotation.z = a + Math.PI / 2;
    spoke.position.set(Math.cos(a) * spokeLen / 2, Math.sin(a) * spokeLen / 2, 0);
    _ferrisWheelInner.add(spoke);
  }

  // Гондолы (кабинки)
  const gondolaMat = new THREE.MeshLambertMaterial({
    color: 0x0d2a50, emissive: new THREE.Color(0x00c6ff), emissiveIntensity: 0.55,
    transparent: true, opacity: 0.88,
  });
  const gondolaGlow = new THREE.MeshBasicMaterial({
    color: 0x00c6ff, transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });

  for (let i = 0; i < GONDOLAS; i++) {
    const a  = (i / GONDOLAS) * Math.PI * 2;
    const gx = Math.cos(a) * RADIUS;
    const gy = Math.sin(a) * RADIUS;

    // Кабинка
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.9, 0.7), gondolaMat);
    cabin.position.set(gx, gy, 0);
    _ferrisWheelInner.add(cabin);

    // Светящийся ободок кабинки
    const glow = new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.04, 4, 12), gondolaGlow);
    glow.rotation.y = Math.PI / 2;
    glow.position.set(gx, gy, 0);
    _ferrisWheelInner.add(glow);
  }

  // ── Световые эффекты вокруг оси ───────────────────────────────────────────
  for (let i = 0; i < 3; i++) {
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.3 + i * 0.18, 0.04, 4, 12),
      new THREE.MeshBasicMaterial({
        color: i === 0 ? 0x00c6ff : 0x7b68ee,
        transparent: true, opacity: 0.6 - i * 0.15,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    halo.position.set(WX, RADIUS, WZ);
    halo.rotation.x = i * 0.5;
    scene.add(halo);
    _nodeRings.push(halo);
  }
}

// ════════════════════════════════════════════════════════════════════════════════
//  🌐  ЦИФРОВАЯ ПЛОЩАДЬ МЕТАВСЕЛЕННОЙ  (центр x=12, z=52)
//  Портал, светящиеся плиты, плавающие сферы данных
// ════════════════════════════════════════════════════════════════════════════════
function addMetaversePlaza(scene: THREE.Scene): void {
  const PX = 12, PZ = 52;

  // ── Светящийся пол площади ────────────────────────────────────────────────
  const floorTex = (() => {
    const S = 256;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#05081a';
    ctx.fillRect(0, 0, S, S);
    // Концентрические круги
    for (let r = 10; r < S / 2; r += 18) {
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(0,198,255,${0.08 + (S / 2 - r) / (S / 2) * 0.15})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // Радиальные линии
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      ctx.beginPath();
      ctx.moveTo(S / 2, S / 2);
      ctx.lineTo(S / 2 + Math.cos(a) * S / 2, S / 2 + Math.sin(a) * S / 2);
      ctx.strokeStyle = 'rgba(0,150,234,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    return tex;
  })();

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(9, 32),
    new THREE.MeshLambertMaterial({
      map: floorTex, color: 0x0d1a30,
      emissive: new THREE.Color(0x0098ea), emissiveIntensity: 0.12,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(PX, 0.02, PZ);
  scene.add(floor);

  // Светящийся контур площади
  const borderRing = new THREE.Mesh(
    new THREE.TorusGeometry(9, 0.12, 6, 48),
    new THREE.MeshBasicMaterial({
      color: 0x00c6ff, transparent: true, opacity: 0.65,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  borderRing.rotation.x = Math.PI / 2;
  borderRing.position.set(PX, 0.08, PZ);
  scene.add(borderRing);
  _nodeRings.push(borderRing);

  // ── ПОРТАЛ — двойное вращающееся кольцо ──────────────────────────────────
  const portalY = 5.5;
  const portalMat1 = new THREE.MeshBasicMaterial({
    color: 0x00c6ff, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const portalMat2 = new THREE.MeshBasicMaterial({
    color: 0x7b68ee, transparent: true, opacity: 0.65,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });

  _portalRing = new THREE.Mesh(
    new THREE.TorusGeometry(3.2, 0.18, 8, 36),
    portalMat1,
  );
  _portalRing.position.set(PX, portalY, PZ);
  scene.add(_portalRing);

  _portalRing2 = new THREE.Mesh(
    new THREE.TorusGeometry(2.6, 0.1, 6, 28),
    portalMat2,
  );
  _portalRing2.position.set(PX, portalY, PZ);
  scene.add(_portalRing2);

  // Свечение внутри портала
  const portalFill = new THREE.Mesh(
    new THREE.CircleGeometry(3.1, 32),
    new THREE.MeshBasicMaterial({
      color: 0x001833, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }),
  );
  portalFill.position.set(PX, portalY, PZ);
  scene.add(portalFill);

  // Опоры портала
  for (const ox of [-3.2, 3.2]) {
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.3, portalY, 6),
      new THREE.MeshLambertMaterial({
        color: 0x071428, emissive: new THREE.Color(0x00c6ff), emissiveIntensity: 0.5,
      }),
    );
    pillar.position.set(PX + ox, portalY / 2, PZ);
    scene.add(pillar);
  }

  // ── Плавающие сферы данных ────────────────────────────────────────────────
  const sphereColors = [0x00c6ff, 0x7b68ee, 0x00d4b8, 0x0098ea];
  for (let i = 0; i < 6; i++) {
    const a  = (i / 6) * Math.PI * 2;
    const sr = 6.5;
    const sh = 1.5 + i * 0.7;
    const sphere = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.3 + (i % 3) * 0.12, 0),
      new THREE.MeshLambertMaterial({
        color: 0x001133,
        emissive: new THREE.Color(sphereColors[i % sphereColors.length]!),
        emissiveIntensity: 0.9,
        transparent: true, opacity: 0.85,
      }),
    );
    sphere.position.set(
      PX + Math.cos(a) * sr,
      sh,
      PZ + Math.sin(a) * sr,
    );
    sphere.userData['baseY'] = sh;
    sphere.userData['sp']    = 0.4 + i * 0.25;
    sphere.rotation.y        = a;
    scene.add(sphere);
    _floatCrystals.push(sphere);
  }

  // ── Надпись на портале ─────────────────────────────────────────────────────
  const plaqueTex  = makeTextTexture('◈ ПОРТАЛ ◈', 256, 56, '#00c6ff', 'transparent', '700 28px system-ui');
  const plaqueMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.5, 0.7),
    new THREE.MeshBasicMaterial({ map: plaqueTex, transparent: true, side: THREE.DoubleSide }),
  );
  plaqueMesh.position.set(PX, 9.5, PZ);
  scene.add(plaqueMesh);
}

// ════════════════════════════════════════════════════════════════════════════════
//  🌌  ТЕКСТ В НЕБЕ «МЕТАВСЕЛЕННАЯ ТОН»
// ════════════════════════════════════════════════════════════════════════════════
function addSkyText(scene: THREE.Scene): void {
  // Основная надпись
  const mainTex  = makeTextTexture(
    'МЕТАВСЕЛЕННАЯ ТОН',
    1024, 140,
    '#ffffff',
    'transparent',
    '900 88px -apple-system, system-ui, sans-serif',
    '#00c6ff',
  );
  _skyTextMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(32, 4.5),
    new THREE.MeshBasicMaterial({
      map: mainTex, transparent: true,
      side: THREE.DoubleSide, depthWrite: false,
    }),
  );
  _skyTextMesh.position.set(0, 26, 42);
  scene.add(_skyTextMesh);

  // Светящийся ореол под текстом
  const haloPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    haloPts.push(new THREE.Vector3(Math.cos(a) * 18, 0, Math.sin(a) * 3));
  }
  const haloLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(haloPts),
    new THREE.LineBasicMaterial({
      color: 0x00c6ff, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending,
    }),
  );
  haloLine.position.set(0, 24.5, 42);
  scene.add(haloLine);

  // Звёздочки вокруг текста
  const sparkPos = new Float32Array(24 * 3);
  for (let i = 0; i < 24; i++) {
    sparkPos[i * 3]     = (Math.random() - 0.5) * 40;
    sparkPos[i * 3 + 1] = 22 + Math.random() * 8;
    sparkPos[i * 3 + 2] = 38 + Math.random() * 10;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  scene.add(new THREE.Points(sparkGeo, new THREE.PointsMaterial({
    size: 0.35, color: 0x00c6ff,
    transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false,
  })));
}

// ════════════════════════════════════════════════════════════════════════════════
//  Вспомогательная функция: Canvas-текстура с текстом
// ════════════════════════════════════════════════════════════════════════════════
function makeTextTexture(
  text:       string,
  w:          number,
  h:          number,
  color:      string,
  bg:         string,
  font:       string,
  glowColor?: string,
): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  if (bg !== 'transparent') { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (glowColor) {
    ctx.shadowColor = glowColor; ctx.shadowBlur = 24;
    ctx.fillStyle = glowColor; ctx.fillText(text, w / 2, h / 2); ctx.shadowBlur = 12;
  }
  ctx.fillStyle = color; ctx.fillText(text, w / 2, h / 2);
  const tex = new THREE.CanvasTexture(cv); tex.needsUpdate = true; return tex;
}

// ================================================================================
//  TRAIN STATION  (z = -35..-70)
// ================================================================================
function addTrainStation(scene: THREE.Scene): void {
  const MAT_PLATFORM = new THREE.MeshLambertMaterial({ color: 0x8899aa });
  const MAT_RAIL     = new THREE.MeshLambertMaterial({ color: 0x556677 });
  const MAT_LOCO     = new THREE.MeshLambertMaterial({ color: 0x1a2a4a });
  const MAT_WAGON    = new THREE.MeshLambertMaterial({ color: 0x243558 });
  const MAT_GLASS    = new THREE.MeshLambertMaterial({ color: 0x88ccff, transparent: true, opacity: 0.6 });
  const MAT_EMIT     = new THREE.MeshBasicMaterial({ color: 0x00c6ff });
  const MAT_ROOF     = new THREE.MeshLambertMaterial({ color: 0x334455 });
  const MAT_CHIMNEY  = new THREE.MeshLambertMaterial({ color: 0x222222 });

  // Platform
  const platform = new THREE.Mesh(new THREE.BoxGeometry(6, 0.5, 30), MAT_PLATFORM);
  platform.position.set(8, 0.25, -52);
  scene.add(platform);
  _shapes.push({ type: 'platform', minX: 5, maxX: 11, minZ: -67, maxZ: -37, topY: 0.5 });

  // Canopy
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(7, 0.15, 28), MAT_ROOF);
  canopy.position.set(8, 4.2, -52);
  scene.add(canopy);
  for (let i = 0; i < 5; i++) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4, 6), MAT_RAIL);
    col.position.set(8, 2.2, -40 - i * 6);
    scene.add(col);
  }

  // Rails
  for (let rx = 0; rx < 2; rx++) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 36), MAT_RAIL);
    rail.position.set(2 + rx * 2.4, 0.06, -52);
    scene.add(rail);
  }
  for (let i = 0; i < 12; i++) {
    const tie = new THREE.Mesh(new THREE.BoxGeometry(6, 0.1, 0.25), MAT_CHIMNEY);
    tie.position.set(3.2, 0.05, -37 - i * 2.8);
    scene.add(tie);
  }

  // Locomotive group
  const trainGrp = new THREE.Group();
  trainGrp.position.set(3.2, 0, -58);
  scene.add(trainGrp);
  _trainGroup = trainGrp;

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.2, 5.5), MAT_LOCO);
  body.position.set(0, 1.4, 0);
  trainGrp.add(body);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.4, 2.5), MAT_LOCO);
  cab.position.set(0, 2.8, 1.2);
  trainGrp.add(cab);
  const win1 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.05), MAT_GLASS);
  win1.position.set(0.7, 3.1, 2.46);
  trainGrp.add(win1);
  const win2 = win1.clone(); win2.position.set(-0.7, 3.1, 2.46);
  trainGrp.add(win2);
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 1.2, 8), MAT_CHIMNEY);
  chimney.position.set(0, 3.6, -1.2);
  trainGrp.add(chimney);
  const headlight = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.15, 10), MAT_EMIT);
  headlight.rotation.x = Math.PI / 2;
  headlight.position.set(0, 1.8, -2.9);
  trainGrp.add(headlight);
  for (let i = 0; i < 3; i++) {
    for (const s of [-1, 1]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.22, 12), MAT_CHIMNEY);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(s * 1.52, 0.45, -1.5 + i * 1.5);
      trainGrp.add(wheel);
    }
  }

  // Wagons
  for (let w = 0; w < 3; w++) {
    const wGrp = new THREE.Group();
    wGrp.position.set(3.2, 0, -48 + w * 7);
    scene.add(wGrp);
    const wBody = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.0, 6.4), MAT_WAGON);
    wBody.position.set(0, 1.2, 0);
    wGrp.add(wBody);
    for (let j = 0; j < 3; j++) {
      for (const s of [-1, 1]) {
        const ww = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.55, 0.85), MAT_GLASS);
        ww.position.set(s * 1.32, 1.35, -1.6 + j * 1.6);
        wGrp.add(ww);
      }
    }
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.62, 0.18, 6.42), MAT_EMIT);
    stripe.position.set(0, 1.6, 0);
    wGrp.add(stripe);
    for (let i = 0; i < 2; i++) {
      for (const s of [-1, 1]) {
        const whl = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.18, 10), MAT_CHIMNEY);
        whl.rotation.z = Math.PI / 2;
        whl.position.set(s * 1.42, 0.4, -1.4 + i * 2.8);
        wGrp.add(whl);
      }
    }
  }

  _shapes.push({ type: 'boxwall', minX: 1.8, maxX: 4.6, minZ: -61, maxZ: -55, minY: 0, maxY: 4.5 });

  // Station building
  const station = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 8), MAT_WAGON);
  station.position.set(14, 3, -40);
  scene.add(station);
  const stRoof = new THREE.Mesh(new THREE.ConeGeometry(7.5, 2.5, 4), MAT_ROOF);
  stRoof.rotation.y = Math.PI / 4;
  stRoof.position.set(14, 7.3, -40);
  scene.add(stRoof);
  const arch = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.2, 0.3), MAT_EMIT);
  arch.position.set(14, 1.6, -36.1);
  scene.add(arch);
  const signTex = makeTextTexture('TON STATION', 512, 80, '#00c6ff', '#0a1228', '700 48px monospace');
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.7),
    new THREE.MeshBasicMaterial({ map: signTex, transparent: true, side: THREE.DoubleSide }));
  sign.position.set(14, 5, -36.0);
  scene.add(sign);
  _shapes.push({ type: 'boxwall', minX: 9, maxX: 19, minZ: -44, maxZ: -44, minY: 0, maxY: 8 });
  _shapes.push({ type: 'boxwall', minX: 9, maxX: 19, minZ: -36, maxZ: -36, minY: 3.3, maxY: 8 });
  _shapes.push({ type: 'boxwall', minX: 9, maxX: 9,  minZ: -44, maxZ: -36, minY: 0, maxY: 8 });
  _shapes.push({ type: 'boxwall', minX: 19, maxX: 19, minZ: -44, maxZ: -36, minY: 0, maxY: 8 });
  _shapes.push({ type: 'platform', minX: 9, maxX: 19, minZ: -44, maxZ: -36, topY: 0.0 });

  const stLight = new THREE.PointLight(0x88bbff, 3.5, 28);
  stLight.position.set(14, 6, -40);
  scene.add(stLight);
}

// ================================================================================
//  CITY BLOCK  (x = -25..-58,  z = -10..-45)
// ================================================================================
function addCityBlock(scene: THREE.Scene): void {
  const MAT_WALL  = new THREE.MeshLambertMaterial({ color: 0x1e2d40 });
  const MAT_DARK  = new THREE.MeshLambertMaterial({ color: 0x141e2c });
  const MAT_GLASS = new THREE.MeshLambertMaterial({ color: 0x448abb, transparent: true, opacity: 0.7,
    emissive: new THREE.Color(0x001830), emissiveIntensity: 0.4 });
  const MAT_EMIT  = new THREE.MeshBasicMaterial({ color: 0x00c6ff });
  const MAT_EMIT2 = new THREE.MeshBasicMaterial({ color: 0x7b68ee });
  const MAT_ROAD  = new THREE.MeshLambertMaterial({ color: 0x1a1a2e });

  // Road surface
  const road = new THREE.Mesh(new THREE.PlaneGeometry(35, 38), MAT_ROAD);
  road.rotation.x = -Math.PI / 2;
  road.position.set(-40, 0.01, -27);
  scene.add(road);
  for (let i = 0; i < 6; i++) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 4), MAT_EMIT);
    line.rotation.x = -Math.PI / 2;
    line.position.set(-40, 0.02, -14 - i * 5);
    scene.add(line);
  }

  interface BuildingDef { x: number; z: number; w: number; d: number; h: number; mat: THREE.Material; }
  const buildings: BuildingDef[] = [
    { x: -30, z: -18, w: 10, d: 8,  h: 14, mat: MAT_WALL },
    { x: -30, z: -35, w:  9, d: 9,  h: 22, mat: MAT_DARK },
    { x: -45, z: -18, w: 12, d: 8,  h: 10, mat: MAT_WALL },
    { x: -45, z: -36, w: 10, d: 10, h: 18, mat: MAT_DARK },
    { x: -56, z: -24, w:  8, d: 8,  h: 28, mat: MAT_WALL },
  ];

  for (const b of buildings) {
    const bMesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), b.mat);
    bMesh.position.set(b.x, b.h / 2, b.z);
    scene.add(bMesh);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(b.w - 1.5, b.h - 2, 0.1), MAT_GLASS);
    glass.position.set(b.x, b.h / 2, b.z + b.d / 2 + 0.06);
    scene.add(glass);
    const glassB = glass.clone();
    glassB.position.set(b.x, b.h / 2, b.z - b.d / 2 - 0.06);
    scene.add(glassB);

    const roofGlow = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.2, 0.12, b.d + 0.2), MAT_EMIT);
    roofGlow.position.set(b.x, b.h + 0.05, b.z);
    scene.add(roofGlow);

    if (b.h > 15) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.5, 6), MAT_EMIT2);
      ant.position.set(b.x, b.h + 1.75, b.z);
      scene.add(ant);
      const antTip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), MAT_EMIT);
      antTip.position.set(b.x, b.h + 3.7, b.z);
      scene.add(antTip);
    }

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.18), MAT_EMIT);
    door.position.set(b.x, 1.3, b.z + b.d / 2 + 0.1);
    scene.add(door);

    _shapes.push({ type: 'boxwall', minX: b.x - b.w/2, maxX: b.x + b.w/2, minZ: b.z - b.d/2, maxZ: b.z + b.d/2, minY: 2.7, maxY: b.h });
    _shapes.push({ type: 'boxwall', minX: b.x - b.w/2, maxX: b.x - 0.85, minZ: b.z - b.d/2, maxZ: b.z + b.d/2, minY: 0, maxY: 2.7 });
    _shapes.push({ type: 'boxwall', minX: b.x + 0.85, maxX: b.x + b.w/2, minZ: b.z - b.d/2, maxZ: b.z + b.d/2, minY: 0, maxY: 2.7 });
    _shapes.push({ type: 'platform', minX: b.x - b.w/2, maxX: b.x + b.w/2, minZ: b.z - b.d/2, maxZ: b.z + b.d/2, topY: 0.01 });
  }

  const lampposts: [number, number][] = [[-33,-10],[-33,-28],[-33,-45],[-47,-10],[-47,-28],[-47,-45]];
  for (const [lx, lz] of lampposts) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 5, 8), MAT_DARK);
    post.position.set(lx, 2.5, lz);
    scene.add(post);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 8), MAT_EMIT);
    bulb.position.set(lx, 5.2, lz);
    scene.add(bulb);
    const pl = new THREE.PointLight(0x88ccff, 2.2, 14);
    pl.position.set(lx, 5.2, lz);
    pl.userData['baseIntensity'] = 2.2;
    scene.add(pl);
    _lanternLights.push(pl);
  }

  const boardTex = makeTextTexture('TON CITY', 512, 128, '#ffffff', '#050d1a', '800 72px monospace', '#00c6ff');
  const board = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 1.8),
    new THREE.MeshBasicMaterial({ map: boardTex, transparent: true, side: THREE.DoubleSide }));
  board.position.set(-56, 16, -24);
  scene.add(board);
  for (const dx of [-3, 3]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 16, 6), MAT_DARK);
    pole.position.set(-56 + dx, 8, -24);
    scene.add(pole);
  }
}

// ================================================================================
//  LIGHTHOUSE  (x = 40,  z = -22)
// ================================================================================
function addLighthouse(scene: THREE.Scene): void {
  const cx = 40, cz = -22;
  const MAT_STONE = new THREE.MeshLambertMaterial({ color: 0xc8bea0 });
  const MAT_DARK  = new THREE.MeshLambertMaterial({ color: 0x2a2a3a });
  const MAT_EMIT  = new THREE.MeshBasicMaterial({ color: 0xffdd88 });
  const MAT_BEAM  = new THREE.MeshBasicMaterial({ color: 0xffee99, transparent: true, opacity: 0.35,
    side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const MAT_RED   = new THREE.MeshLambertMaterial({ color: 0xdd3322 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.0, 1.5, 12), MAT_STONE);
  base.position.set(cx, 0.75, cz);
  scene.add(base);
  _shapes.push({ type: 'platform', minX: cx-4, maxX: cx+4, minZ: cz-4, maxZ: cz+4, topY: 1.5 });

  const sections = [
    { r: 2.8, h: 5 },
    { r: 2.4, h: 5 },
    { r: 2.0, h: 5 },
    { r: 1.6, h: 5 },
    { r: 1.2, h: 4 },
  ];
  let curY = 1.5;
  for (const sec of sections) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(sec.r - 0.2, sec.r, sec.h, 12), MAT_STONE);
    seg.position.set(cx, curY + sec.h / 2, cz);
    scene.add(seg);
    curY += sec.h;
  }

  // Spiral steps
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 4;
    const stepY = 1.5 + i * 2.4;
    const stepR = 2.8 - i * 0.16;
    const sx = cx + Math.cos(angle) * (stepR + 1.4);
    const sz = cz + Math.sin(angle) * (stepR + 1.4);
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.3, 1.2), MAT_DARK);
    step.position.set(sx, stepY, sz);
    step.rotation.y = -angle;
    scene.add(step);
    _shapes.push({ type: 'platform', minX: sx-1.1, maxX: sx+1.1, minZ: sz-0.6, maxZ: sz+0.6, topY: stepY+0.3 });
  }

  const lanternY = 25.5;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 2.5, 12), MAT_DARK);
  lantern.position.set(cx, lanternY + 1.25, cz);
  scene.add(lantern);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), MAT_RED);
  dome.position.set(cx, lanternY + 2.5, cz);
  scene.add(dome);

  const light = new THREE.PointLight(0xffdd88, 8, 60);
  light.position.set(cx, lanternY + 1.5, cz);
  scene.add(light);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 8), MAT_EMIT);
  bulb.position.set(cx, lanternY + 1.5, cz);
  scene.add(bulb);

  const beamGeo = new THREE.ConeGeometry(0.05, 40, 4, 1, true);
  const beam = new THREE.Mesh(beamGeo, MAT_BEAM);
  beam.rotation.x = Math.PI / 2;
  beam.rotation.z = Math.PI / 2;
  beam.position.set(cx, lanternY + 1.5, cz);
  scene.add(beam);
  _lighthouseBeam = beam;

  _shapes.push({ type: 'cylinder', cx, cz, radius: 2.9, minY: 0, maxY: 30 });
}

// ================================================================================
//  TON PYRAMID  (x = 35,  z = -55)
// ================================================================================
function addTonPyramid(scene: THREE.Scene): void {
  const cx = 35, cz = -55;
  const MAT_BASE = new THREE.MeshLambertMaterial({ color: 0x1a2a5a,
    emissive: new THREE.Color(0x001040), emissiveIntensity: 0.3 });
  const MAT_EDGE = new THREE.MeshBasicMaterial({ color: 0x00c6ff });
  const MAT_TOP  = new THREE.MeshBasicMaterial({ color: 0x7b68ee });
  const MAT_GLOW = new THREE.MeshBasicMaterial({ color: 0x0098ea, transparent: true, opacity: 0.5,
    side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });

  const tiers = [
    { size: 22, h: 2.5, y: 0   },
    { size: 17, h: 2.5, y: 2.5 },
    { size: 12, h: 2.5, y: 5.0 },
    { size:  7, h: 2.5, y: 7.5 },
  ];

  for (const t of tiers) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(t.size, t.h, t.size), MAT_BASE);
    mesh.position.set(cx, t.y + t.h / 2, cz);
    scene.add(mesh);

    const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(t.size + 0.06, t.h + 0.06, t.size + 0.06));
    const edgeMesh = new THREE.LineSegments(edgeGeo, MAT_EDGE);
    edgeMesh.position.set(cx, t.y + t.h / 2, cz);
    scene.add(edgeMesh);

    _shapes.push({ type: 'platform',
      minX: cx - t.size/2, maxX: cx + t.size/2,
      minZ: cz - t.size/2, maxZ: cz + t.size/2,
      topY: t.y + t.h });
  }

  const cap = new THREE.Mesh(new THREE.OctahedronGeometry(1.8), MAT_TOP);
  cap.position.set(cx, 11.5, cz);
  scene.add(cap);
  cap.userData['sp'] = 1.5; cap.userData['baseY'] = 11.5;
  _floatCrystals.push(cap);

  const haloGeo = new THREE.TorusGeometry(3.5, 0.08, 6, 48);
  const halo = new THREE.Mesh(haloGeo, MAT_GLOW);
  halo.position.set(cx, 10.2, cz);
  halo.rotation.x = Math.PI / 2;
  scene.add(halo);
  _nodeRings.push(halo);

  const pyramidLight = new THREE.PointLight(0x0098ea, 5, 40);
  pyramidLight.position.set(cx, 12, cz);
  scene.add(pyramidLight);
}

// ================================================================================
//  FLOATING ISLANDS  (x = -40..-58,  z = 18..46)
// ================================================================================
function addFloatingIslands(scene: THREE.Scene): void {
  const MAT_GRASS = new THREE.MeshLambertMaterial({ color: 0x2d6a4f });
  const MAT_DIRT  = new THREE.MeshLambertMaterial({ color: 0x6b4226 });
  const MAT_CRYST = new THREE.MeshBasicMaterial({ color: 0x00d4b8, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending });
  const MAT_CHAIN = new THREE.MeshLambertMaterial({ color: 0x888888 });

  interface IslandDef { x: number; z: number; y: number; rx: number; rz: number; }
  const islands: IslandDef[] = [
    { x: -40, z: 22, y: 5,  rx: 5,   rz: 4   },
    { x: -52, z: 24, y: 8,  rx: 4,   rz: 3.5 },
    { x: -46, z: 36, y: 6,  rx: 4.5, rz: 4   },
    { x: -56, z: 40, y: 9,  rx: 3.5, rz: 3   },
    { x: -42, z: 46, y: 4,  rx: 5,   rz: 4.5 },
  ];

  for (let idx = 0; idx < islands.length; idx++) {
    const isl = islands[idx]!;

    const topMesh = new THREE.Mesh(new THREE.CylinderGeometry(isl.rx, isl.rx * 0.8, 0.9, 12), MAT_GRASS);
    topMesh.position.set(isl.x, isl.y, isl.z);
    scene.add(topMesh);

    const underbelly = new THREE.Mesh(new THREE.ConeGeometry(isl.rx * 0.8, 2.2, 12), MAT_DIRT);
    underbelly.rotation.x = Math.PI;
    underbelly.position.set(isl.x, isl.y - 1.6, isl.z);
    scene.add(underbelly);

    _shapes.push({ type: 'platform',
      minX: isl.x - isl.rx, maxX: isl.x + isl.rx,
      minZ: isl.z - isl.rz, maxZ: isl.z + isl.rz,
      topY: isl.y + 0.45 });

    const numCrystals = 1 + (idx % 3);
    for (let c = 0; c < numCrystals; c++) {
      const angle = (c / numCrystals) * Math.PI * 2 + idx;
      const cr = isl.rx * 0.5;
      const cx2 = isl.x + Math.cos(angle) * cr;
      const cz2 = isl.z + Math.sin(angle) * cr;
      const cHeight = 0.8 + (idx + c) * 0.3;
      const crystal = new THREE.Mesh(new THREE.ConeGeometry(0.22, cHeight, 5), MAT_CRYST);
      crystal.position.set(cx2, isl.y + 0.45 + cHeight / 2, cz2);
      crystal.userData['baseY'] = isl.y + 0.45 + cHeight / 2;
      scene.add(crystal);
      _islandCrystals.push(crystal);
    }

    for (let c = 0; c < 3; c++) {
      const a = (c / 3) * Math.PI * 2;
      for (let seg = 0; seg < 4; seg++) {
        const link = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.035, 4, 6), MAT_CHAIN);
        link.position.set(isl.x + Math.cos(a) * isl.rx * 0.5, isl.y - 2.5 - seg * 0.5, isl.z + Math.sin(a) * isl.rx * 0.5);
        link.rotation.x = seg % 2 === 0 ? 0 : Math.PI / 2;
        scene.add(link);
      }
    }
  }

  // Bridges
  const bridgePairs: [number, number][] = [[0,1],[1,2],[2,3],[2,4]];
  for (const [ia, ib] of bridgePairs) {
    const A = islands[ia]!;
    const B = islands[ib]!;
    const dx = B.x - A.x, dz = B.z - A.z;
    const len = Math.sqrt(dx*dx + dz*dz);
    const mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2;
    const my = (A.y + B.y) / 2 + 0.45;
    const ang = Math.atan2(dx, dz);

    const plank = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, len - 2),
      new THREE.MeshLambertMaterial({ color: 0x8b6914 }));
    plank.position.set(mx, my, mz);
    plank.rotation.y = ang;
    scene.add(plank);

    for (const side of [-0.65, 0.65]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, len - 2.5),
        new THREE.MeshLambertMaterial({ color: 0x555555 }));
      rail.position.set(mx + Math.cos(ang + Math.PI/2) * side, my + 0.35, mz + Math.sin(ang + Math.PI/2) * side);
      rail.rotation.y = ang;
      scene.add(rail);
    }

    _shapes.push({ type: 'platform',
      minX: Math.min(A.x,B.x) - 0.8, maxX: Math.max(A.x,B.x) + 0.8,
      minZ: Math.min(A.z,B.z) - 0.8, maxZ: Math.max(A.z,B.z) + 0.8,
      topY: my + 0.06 });
  }

  const islandLight = new THREE.PointLight(0x00d4b8, 3.5, 50);
  islandLight.position.set(-48, 12, 34);
  scene.add(islandLight);
}

// ================================================================================
//  ROCKET PAD  (x = -22,  z = -60)
// ================================================================================
function addRocketPad(scene: THREE.Scene): void {
  const cx = -22, cz = -60;
  const MAT_METAL  = new THREE.MeshLambertMaterial({ color: 0x556677 });
  const MAT_WHITE  = new THREE.MeshLambertMaterial({ color: 0xe8e8f0 });
  const MAT_ACCENT = new THREE.MeshLambertMaterial({ color: 0x0098ea });
  const MAT_EMIT   = new THREE.MeshBasicMaterial({ color: 0x00c6ff });
  const MAT_FLAME  = new THREE.MeshBasicMaterial({ color: 0xff6600, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });

  const pad = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 0.6, 16), MAT_METAL);
  pad.position.set(cx, 0.3, cz);
  scene.add(pad);
  _shapes.push({ type: 'platform', minX: cx-7, maxX: cx+7, minZ: cz-7, maxZ: cz+7, topY: 0.6 });

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const trench = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.7, 5), MAT_METAL);
    trench.position.set(cx + Math.cos(a) * 5, 0, cz + Math.sin(a) * 5);
    trench.rotation.y = a;
    scene.add(trench);
  }

  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 12, 12), MAT_WHITE);
  fuselage.position.set(cx, 7.6, cz);
  scene.add(fuselage);

  const noseCone = new THREE.Mesh(new THREE.ConeGeometry(0.9, 4, 12), MAT_WHITE);
  noseCone.position.set(cx, 15.6, cz);
  scene.add(noseCone);

  for (const yOff of [8.5, 11.0]) {
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 1.0, 12), MAT_ACCENT);
    stripe.position.set(cx, yOff, cz);
    scene.add(stripe);
  }

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.2, 1.8), MAT_ACCENT);
    fin.position.set(cx + Math.cos(a) * 1.3, 2.5, cz + Math.sin(a) * 1.3);
    fin.rotation.y = -a;
    scene.add(fin);
  }

  for (let i = 0; i < 3; i++) {
    const port = new THREE.Mesh(new THREE.CircleGeometry(0.28, 10), MAT_EMIT);
    port.position.set(cx + 0.92, 7 + i * 2, cz);
    port.rotation.y = Math.PI / 2;
    scene.add(port);
  }

  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.5, 8), MAT_FLAME);
  flame.rotation.x = Math.PI;
  flame.position.set(cx, 0.1, cz);
  scene.add(flame);
  _rocketFlame = flame;

  const embers = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.8, 6), MAT_EMIT);
  embers.rotation.x = Math.PI;
  embers.position.set(cx, -0.6, cz);
  scene.add(embers);

  // Scaffolding
  for (const [sx, szv] of [[-2.2, cz], [2.2, cz], [cx, cz - 2.2]] as [number, number][]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 12, 6), MAT_METAL);
    pole.position.set(sx, 6, szv);
    scene.add(pole);
    for (let j = 0; j < 4; j++) {
      const dx2 = cx - sx, dz2 = cz - szv;
      const len = Math.sqrt(dx2*dx2 + dz2*dz2);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len - 0.9, 6), MAT_METAL);
      bar.position.set((sx + cx) / 2, 3 + j * 2.5, (szv + cz) / 2);
      bar.rotation.z = Math.PI / 2;
      if (Math.abs(dx2) > 0.01 || Math.abs(dz2) > 0.01) bar.lookAt(cx, 3 + j * 2.5, cz);
      scene.add(bar);
    }
  }

  _shapes.push({ type: 'cylinder', cx, cz, radius: 1.2, minY: 0, maxY: 18 });

  const rocketLight = new THREE.PointLight(0xff6600, 5, 25);
  rocketLight.position.set(cx, 1, cz);
  scene.add(rocketLight);
  const topLight = new THREE.PointLight(0x00c6ff, 3, 30);
  topLight.position.set(cx, 18, cz);
  scene.add(topLight);
}

// ================================================================================
//  ARENA / AMPHITHEATRE  (x = 0,  z = -90)
// ================================================================================
function addArena(scene: THREE.Scene): void {
  const cx = 0, cz = -90;
  const SEATS   = 20;
  const R_INNER = 12;
  const R_OUTER = 22;
  const MAT_SEAT   = new THREE.MeshLambertMaterial({ color: 0x1a2a4a });
  const MAT_FLOOR  = new THREE.MeshLambertMaterial({ color: 0x2a3a5a });
  const MAT_WALL   = new THREE.MeshLambertMaterial({ color: 0x223355 });
  const MAT_EMIT   = new THREE.MeshBasicMaterial({ color: 0x00c6ff });
  const MAT_EMIT2  = new THREE.MeshBasicMaterial({ color: 0x7b68ee });
  const MAT_PILLAR = new THREE.MeshLambertMaterial({ color: 0x2d4060 });

  // Arena floor
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(R_INNER, R_INNER, 0.4, SEATS), MAT_FLOOR);
  floor.position.set(cx, 0.2, cz);
  scene.add(floor);
  _shapes.push({ type: 'platform', minX: cx-R_INNER, maxX: cx+R_INNER, minZ: cz-R_INNER, maxZ: cz+R_INNER, topY: 0.4 });

  // Center logo
  const logoTex = makeTextTexture('TON', 512, 512, '#00c6ff', 'transparent', '900 160px monospace', '#0098ea');
  const logoMesh = new THREE.Mesh(new THREE.CircleGeometry(5, 6),
    new THREE.MeshBasicMaterial({ map: logoTex, transparent: true, depthWrite: false }));
  logoMesh.rotation.x = -Math.PI / 2;
  logoMesh.position.set(cx, 0.42, cz);
  scene.add(logoMesh);

  // Seating tiers
  for (let tier = 0; tier < 3; tier++) {
    const r0 = R_INNER + 1 + tier * 3.2;
    const tY = 0.4 + tier * 1.8;

    for (let s = 0; s < SEATS; s++) {
      const a0 = (s / SEATS) * Math.PI * 2;
      const a1 = ((s + 1) / SEATS) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const r1 = r0 + 3.0;
      const arcLen = (a1 - a0) * ((r0 + r1) / 2);

      const rowGeo = new THREE.BoxGeometry(arcLen * 0.95, 1.5, r1 - r0);
      const row = new THREE.Mesh(rowGeo, MAT_SEAT);
      row.position.set(cx + Math.cos(am) * (r0 + r1) / 2, tY + 0.75, cz + Math.sin(am) * (r0 + r1) / 2);
      row.rotation.y = -am;
      scene.add(row);

      if (s % 3 === tier % 3) {
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(arcLen * 0.9, 0.1),
          tier % 2 === 0 ? MAT_EMIT : MAT_EMIT2);
        glow.rotation.x = -Math.PI / 2;
        glow.position.set(cx + Math.cos(am) * (r0 + 1.4), tY + 0.05, cz + Math.sin(am) * (r0 + 1.4));
        scene.add(glow);
      }
    }

    _shapes.push({ type: 'platform',
      minX: cx - r0 - 3.5, maxX: cx + r0 + 3.5,
      minZ: cz - r0 - 3.5, maxZ: cz + r0 + 3.5,
      topY: tY + 1.55 });
  }

  // Outer wall — визуальная цилиндрическая стена
  // ВАЖНО: cylinder-коллизию НЕ ставим — вместо неё боковые сегменты
  // с проходами на севере (к игроку) и юге. Игрок входит через ворота.
  const wallGeo = new THREE.CylinderGeometry(R_OUTER, R_OUTER + 0.5, 7, SEATS, 1, true);
  const wall = new THREE.Mesh(wallGeo, MAT_WALL);
  wall.position.set(cx, 3.5, cz);
  scene.add(wall);

  // ── Коллизии стены: 4 дуговых сегмента с ЗАЗОРАМИ у ворот ───────────────
  // Ворота: север (g=1, π/2 ~ z+), восток (g=0), юг (g=3), запад (g=2).
  // Северные ворота (g=1, угол π/2 → позиция (cx, cz+R_OUTER)) — главный вход.
  // Оставляем проход шириной ~5 единиц у северных ворот.
  const WALL_T = 1.0; // толщина стены для boxwall
  const wallSegs: [number, number, number, number][] = [
    // [minX, maxX, minZ, maxZ] — относительно центра арены
    // Западная половина северной стены (левее прохода)
    [-(R_OUTER + WALL_T), -2.5,     cz + R_OUTER - WALL_T, cz + R_OUTER + WALL_T],
    // Восточная половина северной стены (правее прохода)
    [2.5,                 R_OUTER + WALL_T, cz + R_OUTER - WALL_T, cz + R_OUTER + WALL_T],
    // Восточная стена
    [R_OUTER - WALL_T,   R_OUTER + WALL_T, cz - R_OUTER, cz + R_OUTER],
    // Западная стена
    [-(R_OUTER + WALL_T), -(R_OUTER - WALL_T), cz - R_OUTER, cz + R_OUTER],
    // Южная стена (целиком — нет прохода с юга)
    [-(R_OUTER + WALL_T), R_OUTER + WALL_T, cz - R_OUTER - WALL_T, cz - R_OUTER + WALL_T],
  ];
  for (const [mnX, mxX, mnZ, mxZ] of wallSegs) {
    _shapes.push({ type: 'boxwall', minX: mnX, maxX: mxX, minZ: mnZ, maxZ: mxZ, minY: 0, maxY: 8 });
  }

  // Gate arches (4 sides) — без изменений
  for (let g = 0; g < 4; g++) {
    const ga = (g / 4) * Math.PI * 2;
    const gx = cx + Math.cos(ga) * (R_OUTER + 0.01);
    const gz = cz + Math.sin(ga) * (R_OUTER + 0.01);
    const arch = new THREE.Mesh(new THREE.BoxGeometry(4.5, 5.5, 0.6), MAT_EMIT);
    arch.position.set(gx, 2.75, gz);
    arch.rotation.y = ga + Math.PI / 2;
    scene.add(arch);
  }

  // ── Вход: дорожка от z=-40 до ворот + указатель ──────────────────────────
  // Дорожка (carpet) ведёт от середины карты к северным воротам арены
  const MAT_PATH   = new THREE.MeshLambertMaterial({ color: 0x1a2a3a });
  const MAT_PATH_E = new THREE.MeshBasicMaterial({ color: 0x0098EA });

  // Полоса дорожки
  const pathMesh = new THREE.Mesh(new THREE.PlaneGeometry(5, 50), MAT_PATH);
  pathMesh.rotation.x = -Math.PI / 2;
  pathMesh.position.set(cx, 0.02, cz + R_OUTER + 25); // середина пути
  scene.add(pathMesh);

  // Светящиеся бордюры по краям дорожки (2 полосы)
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 50), MAT_PATH_E);
    curb.rotation.x = -Math.PI / 2;
    curb.position.set(cx + side * 2.65, 0.03, cz + R_OUTER + 25);
    scene.add(curb);
  }

  // Стрелки-указатели вдоль дорожки (каждые 12 единиц)
  const arrowTex = makeTextTexture('▼  КИНОТЕАТР  ▼', 512, 64, '#00c6ff', 'transparent', '700 28px system-ui');
  const MAT_ARROW = new THREE.MeshBasicMaterial({ map: arrowTex, transparent: true, depthWrite: false });
  for (let i = 0; i < 3; i++) {
    const arrow = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.5), MAT_ARROW);
    arrow.rotation.x = -Math.PI / 2;
    arrow.position.set(cx, 0.04, cz + R_OUTER + 10 + i * 14);
    scene.add(arrow);
  }

  // Пилоны у входа (два столба по бокам прохода)
  const MAT_PYLON = new THREE.MeshBasicMaterial({ color: 0x0098EA });
  for (const side of [-1, 1]) {
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 7, 8), MAT_PYLON);
    pylon.position.set(cx + side * 3.5, 3.5, cz + R_OUTER + 0.5);
    scene.add(pylon);
    // Шарик-фонарь сверху
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff }));
    globe.position.set(cx + side * 3.5, 7.5, cz + R_OUTER + 0.5);
    scene.add(globe);
    // Свет от фонаря
    const pylonLight = new THREE.PointLight(0xaaddff, 2.5, 18);
    pylonLight.position.set(cx + side * 3.5, 7.5, cz + R_OUTER + 0.5);
    scene.add(pylonLight);
    _lanternLights.push(pylonLight);
  }

  // Знак «🎬 КИНОТЕАТР» над аркой входа
  const signTex = makeTextTexture('🎬  КИНОТЕАТР', 512, 80, '#ffffff', '#001133', '700 36px system-ui', '#0098EA');
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, transparent: true });
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.1), signMat);
  signMesh.position.set(cx, 7.0, cz + R_OUTER + 0.5);
  scene.add(signMesh);

  // Columns
  for (let i = 0; i < SEATS; i++) {
    const a = (i / SEATS) * Math.PI * 2;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.42, 7, 8), MAT_PILLAR);
    col.position.set(cx + Math.cos(a) * (R_OUTER - 0.3), 3.5, cz + Math.sin(a) * (R_OUTER - 0.3));
    scene.add(col);
  }

  // Top rim glow ring
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R_OUTER, 0.28, 6, SEATS * 2), MAT_EMIT);
  rim.position.set(cx, 7.2, cz);
  rim.rotation.x = Math.PI / 2;
  scene.add(rim);
  _nodeRings.push(rim);

  // Spotlights
  for (let g = 0; g < 4; g++) {
    const sa = (g / 4) * Math.PI * 2;
    const sl = new THREE.PointLight(0xaaddff, 4.5, 45);
    sl.position.set(cx + Math.cos(sa) * 18, 9, cz + Math.sin(sa) * 18);
    sl.userData['baseIntensity'] = 4.5;
    scene.add(sl);
    _lanternLights.push(sl);
  }
  const centerSpot = new THREE.PointLight(0xffffff, 3.5, 30);
  centerSpot.position.set(cx, 10, cz);
  scene.add(centerSpot);
}
