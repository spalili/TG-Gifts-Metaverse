/**
 * game/maze.ts — Dungeon Labyrinth
 *
 * Procedurally generates a 21×21 maze with a seeded recursive-backtracker,
 * renders walls/floors as InstancedMesh (2 draw calls total) and decorates
 * the interior with Quaternius Modular Dungeon Pack OBJ assets:
 *   • Torches, columns, arches at junctions
 *   • Chests, skulls, candles at dead-ends
 *   • Trees, dead trees, bushes in open chambers
 *   • Barrels, crates, pots scattered throughout
 *   • Statues as landmarks
 *
 * Fire-and-forget: buildWorld() calls `void buildMaze(scene, _shapes)`.
 * Collision boxes are pushed into the shared _shapes array as walls load.
 */
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import type { CollisionShape } from './world';

// ══════════════════════════════════════════════════════════════════════════════
//  CONFIG
// ══════════════════════════════════════════════════════════════════════════════
const ROWS = 21;          // must be odd for backtracker
const COLS = 21;          // must be odd
const CELL = 2;           // Three.js units per grid cell

// World-space origin of cell [0][0] top-left corner
const MX = 60;            // start X  (maze occupies x: 60 … 102)
const MZ = -(ROWS * CELL / 2); // start Z  (maze occupies z: -21 … +21)

// Entrance (west face) and exit (east face) — both at odd rows so the
// backtracker naturally carves those cells
const ENT_ROW = 9;        // row 9  → world z ≈ -2
const EXIT_ROW = 11;      // row 11 → world z ≈ +2

const WALL_H   = 2.6;     // visual height of stone wall blocks
const OBJ_BASE = '/Modular/OBJ/';

// ══════════════════════════════════════════════════════════════════════════════
//  SEEDED RNG  (xorshift32)
// ══════════════════════════════════════════════════════════════════════════════
function seededRng(seed: number): () => number {
  let s = (seed | 0) || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
}

// ══════════════════════════════════════════════════════════════════════════════
//  MAZE GENERATION  (recursive backtracker)
// ══════════════════════════════════════════════════════════════════════════════
function generateMaze(): number[][] {
  const rng = seededRng(1337);
  // 1 = wall, 0 = floor
  const grid: number[][] = Array.from({ length: ROWS }, () => new Array(COLS).fill(1) as number[]);

  const carve = (r: number, c: number): void => {
    grid[r][c] = 0;
    const dirs: [number, number][] = [[0, 2], [0, -2], [2, 0], [-2, 0]];
    // Fisher-Yates shuffle with seeded rng
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j]!, dirs[i]!];
    }
    for (const [dr, dc] of dirs) {
      const nr = r + dr, nc = c + dc;
      if (nr > 0 && nr < ROWS - 1 && nc > 0 && nc < COLS - 1 && grid[nr]![nc] === 1) {
        grid[r + dr / 2]![c + dc / 2]! = 0; // remove wall between
        carve(nr, nc);
      }
    }
  };

  carve(1, 1); // start carving from top-left passage cell

  // ── Entrance hole on west wall (col 0) ──────────────────────────────────
  grid[ENT_ROW]![0] = 0;
  // col 1 at ENT_ROW is an odd-column odd-row cell → guaranteed carved

  // ── Exit hole on east wall (col COLS-1) ─────────────────────────────────
  grid[EXIT_ROW]![COLS - 1] = 0;
  // col COLS-2 = 19 at EXIT_ROW: if not carved, connect manually
  if (grid[EXIT_ROW]![COLS - 2] === 1) {
    grid[EXIT_ROW]![COLS - 2] = 0;
  }

  // ── Knock out a few extra loops so it's not a perfect maze (more fun) ───
  const loopRng = seededRng(999);
  for (let attempt = 0; attempt < 30; attempt++) {
    const r = 2 + Math.floor(loopRng() * (ROWS - 4));
    const c = 2 + Math.floor(loopRng() * (COLS - 4));
    if (grid[r]![c] === 1) {
      // Only knock out walls between two floor cells
      const isWallH = grid[r]![c - 1] === 0 && grid[r]![c + 1] === 0;
      const isWallV = grid[r - 1]![c] === 0 && grid[r + 1]![c] === 0;
      if (isWallH || isWallV) grid[r]![c] = 0;
    }
  }

  return grid;
}

// ══════════════════════════════════════════════════════════════════════════════
//  COORDINATE HELPERS
// ══════════════════════════════════════════════════════════════════════════════
/** Returns the world-space (x, z) centre of a grid cell. */
function cellXZ(row: number, col: number): [number, number] {
  return [MX + col * CELL + CELL / 2, MZ + row * CELL + CELL / 2];
}

// ══════════════════════════════════════════════════════════════════════════════
//  OBJ / MTL LOADER HELPER
// ══════════════════════════════════════════════════════════════════════════════
async function loadOBJ(name: string): Promise<THREE.Group> {
  return new Promise<THREE.Group>((resolve, reject) => {
    const mtlLoader = new MTLLoader();
    mtlLoader.setPath(OBJ_BASE);
    mtlLoader.load(
      `${name}.mtl`,
      (mats) => {
        mats.preload();
        const loader = new OBJLoader();
        loader.setMaterials(mats);
        loader.setPath(OBJ_BASE);
        loader.load(`${name}.obj`, resolve, undefined, reject);
      },
      undefined,
      () => {
        // MTL failed — load OBJ with default material
        const loader = new OBJLoader();
        loader.setPath(OBJ_BASE);
        loader.load(`${name}.obj`, resolve, undefined, reject);
      },
    );
  });
}

/** Clone template and place it in the scene with given transform. */
function place(
  scene: THREE.Scene,
  tpl: THREE.Group,
  x: number, y: number, z: number,
  ry = 0,
  scale = 1,
): THREE.Group {
  const clone = tpl.clone(true);
  clone.position.set(x, y, z);
  clone.rotation.y = ry;
  clone.scale.setScalar(scale);
  clone.traverse(o => {
    if (o instanceof THREE.Mesh) {
      o.castShadow    = true;
      o.receiveShadow = true;
      // Поднимаем видимость OBJ-объектов: если материал слишком тёмный — светлее
      if (o.material instanceof THREE.MeshLambertMaterial) {
        const m = o.material as THREE.MeshLambertMaterial;
        if (m.color.r + m.color.g + m.color.b < 0.35) m.color.set(0x887766);
        m.emissive     = new THREE.Color(0x1a1208);
        m.emissiveIntensity = 0.22;
        m.needsUpdate  = true;
      } else if (o.material instanceof THREE.MeshPhongMaterial) {
        const m = o.material as THREE.MeshPhongMaterial;
        if (m.color.r + m.color.g + m.color.b < 0.35) m.color.set(0x887766);
        m.emissive = new THREE.Color(0x0e0a06);
        m.needsUpdate = true;
      } else if (o.material instanceof THREE.MeshStandardMaterial) {
        const m = o.material as THREE.MeshStandardMaterial;
        m.envMapIntensity = 1.6;
        m.needsUpdate     = true;
      }
    }
  });
  scene.add(clone);
  return clone;
}

// ══════════════════════════════════════════════════════════════════════════════
//  MAIN EXPORT
// ══════════════════════════════════════════════════════════════════════════════
export async function buildMaze(scene: THREE.Scene, shapes: CollisionShape[]): Promise<void> {
  const grid = generateMaze();

  // ── 1. Geometry (InstancedMesh — 2 draw calls) ───────────────────────────
  const wallXZ:  [number, number][] = [];
  const floorXZ: [number, number][] = [];

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const pos = cellXZ(r, c);
      if (grid[r]![c] === 1) {
        wallXZ.push(pos);
        shapes.push({
          type: 'boxwall',
          minX: pos[0] - CELL / 2, maxX: pos[0] + CELL / 2,
          minZ: pos[1] - CELL / 2, maxZ: pos[1] + CELL / 2,
          minY: 0, maxY: WALL_H,
        });
      } else {
        floorXZ.push(pos);
      }
    }
  }

  buildWalls(scene, wallXZ);
  buildFloors(scene, floorXZ);

  // ── 2. Atmospheric lights (a handful of torch point-lights) ─────────────
  addMazeLights(scene, grid);

  // ── 3. Entrance sign + glowing breadcrumb trail ──────────────────────────
  addEntranceMarkers(scene);

  // ── 4. OBJ decorations (async, fire-and-forget internally) ───────────────
  await placeDecorations(scene, grid);
}

// ══════════════════════════════════════════════════════════════════════════════
//  INSTANCED GEOMETRY
// ══════════════════════════════════════════════════════════════════════════════
function buildWalls(scene: THREE.Scene, positions: [number, number][]): void {
  const geo = new THREE.BoxGeometry(CELL, WALL_H, CELL);

  // Процедурная текстура камня — серо-бежевый с вариациями
  const wallTex = (() => {
    const S = 128;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d')!;
    // Базовый цвет камня
    ctx.fillStyle = '#8a8070';
    ctx.fillRect(0, 0, S, S);
    // Случайные блоки (кладка)
    const rng = seededRng(77);
    const blockH = 20, rows = Math.ceil(S / blockH);
    for (let row = 0; row < rows; row++) {
      const offset = row % 2 === 0 ? 0 : 28;
      const blockW = 38 + Math.floor(rng() * 14);
      const cols = Math.ceil((S + offset) / blockW);
      for (let col = 0; col < cols; col++) {
        const bx = col * blockW - offset;
        const by = row * blockH;
        const bw = blockW - 2;
        const bh = blockH - 2;
        const br = Math.floor(rng() * 20);
        const shade = 0x78 + br;
        const hex = shade.toString(16).padStart(2, '0');
        ctx.fillStyle = `#${hex}${hex.slice(0,1)}6${hex.slice(0,1)}`;
        ctx.fillRect(bx + 1, by + 1, bw, bh);
        // Тёмная трещина
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(bx, by, blockW, 2);
        ctx.fillRect(bx, by, 2, blockH);
        // Светлый блик
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(bx + 2, by + 2, bw - 4, 2);
      }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, WALL_H / CELL);
    return tex;
  })();

  const mat = new THREE.MeshLambertMaterial({
    map:               wallTex,
    color:             0xddccbb,   // warm stone tint
    emissive:          new THREE.Color(0x554433),
    emissiveIntensity: 0.55,       // достаточно высокий чтобы стены видно даже без PointLight
  });
  const mesh = new THREE.InstancedMesh(geo, mat, positions.length);
  mesh.castShadow    = true;
  mesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < positions.length; i++) {
    const [x, z] = positions[i]!;
    dummy.position.set(x, WALL_H / 2, z);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);
}

function buildFloors(scene: THREE.Scene, positions: [number, number][]): void {
  const FLOOR_H = 0.14;

  // Процедурная текстура плиточного пола
  const floorTex = (() => {
    const S = 128;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d')!;
    // Базовый цвет плитки
    ctx.fillStyle = '#a89878';
    ctx.fillRect(0, 0, S, S);
    // Сетка плитки
    const step = 32;
    for (let x = 0; x < S; x += step) {
      for (let y = 0; y < S; y += step) {
        ctx.fillStyle = x / step % 2 === y / step % 2 ? '#b0a080' : '#a09070';
        ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
        // Блик на плитке
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fillRect(x + 2, y + 2, step - 6, 4);
      }
    }
    // Швы
    ctx.strokeStyle = 'rgba(40,30,20,0.45)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= S; i += step) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    return tex;
  })();

  const mat = new THREE.MeshLambertMaterial({
    map:               floorTex,
    color:             0xeeddcc,
    emissive:          new THREE.Color(0x443322),
    emissiveIntensity: 0.40,
  });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, FLOOR_H, CELL), mat, positions.length);
  mesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < positions.length; i++) {
    const [x, z] = positions[i]!;
    // y = FLOOR_H/2 + 0.02 — чуть выше main ground plane, чтобы исключить Z-fighting
    dummy.position.set(x, FLOOR_H / 2 + 0.02, z);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);
}

// ══════════════════════════════════════════════════════════════════════════════
//  ATMOSPHERIC LIGHTS
// ══════════════════════════════════════════════════════════════════════════════
function addMazeLights(scene: THREE.Scene, grid: number[][]): void {
  // Яркий глобальный ambient специально для зоны лабиринта
  const mazeAmbient = new THREE.AmbientLight(0xffe8c0, 2.8);
  scene.add(mazeAmbient);

  // Мягкий направленный свет сверху внутри лабиринта
  const mazeFill = new THREE.DirectionalLight(0xffd090, 1.4);
  mazeFill.position.set(MX + COLS * CELL / 2, 20, 0);
  scene.add(mazeFill);

  const rng = seededRng(555);
  let placed = 0;

  // Факельные огни на каждом третьем перекрёстке
  for (let r = 1; r < ROWS - 1 && placed < 12; r += 3) {
    for (let c = 1; c < COLS - 1 && placed < 12; c += 3) {
      if (grid[r]![c] === 0) {
        const [x, z] = cellXZ(r, c);
        const warmCols = [0xffaa44, 0xff8822, 0xffcc66, 0xff9933];
        const col = warmCols[placed % warmCols.length]!;
        const light = new THREE.PointLight(col, 5.5, 18, 1.6);
        light.position.set(x, 2.2, z);
        scene.add(light);

        // Маленькое светящееся пятнышко на потолке над фонарём
        const ceilGlow = new THREE.Mesh(
          new THREE.CircleGeometry(0.55, 8),
          new THREE.MeshBasicMaterial({
            color: 0xffcc88, transparent: true, opacity: 0.18,
            blending: THREE.AdditiveBlending, depthWrite: false,
          }),
        );
        ceilGlow.rotation.x = Math.PI / 2;
        ceilGlow.position.set(x, WALL_H - 0.02, z);
        scene.add(ceilGlow);

        placed++;
      }
    }
  }

  // Extra ambient for the entrance corridor
  const [ex, ez] = cellXZ(ENT_ROW, 1);
  const entLight = new THREE.PointLight(0xffaa55, 7, 16, 1.4);
  entLight.position.set(ex, 2, ez);
  scene.add(entLight);

  void rng; // suppress unused warning
}

// ══════════════════════════════════════════════════════════════════════════════
//  ENTRANCE SIGN + TRAIL
// ══════════════════════════════════════════════════════════════════════════════
function addEntranceMarkers(scene: THREE.Scene): void {
  const [, ez] = cellXZ(ENT_ROW, 0);
  const signX   = MX - 0.8; // just outside west wall

  // Canvas sign
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 128;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = 'rgba(18,8,4,0.9)';
  ctx.roundRect?.(0, 0, 512, 128, 16);
  ctx.fill();
  ctx.strokeStyle = '#993300';
  ctx.lineWidth = 3;
  ctx.roundRect?.(4, 4, 504, 120, 14);
  ctx.stroke();
  ctx.font         = 'bold 42px system-ui, sans-serif';
  ctx.textAlign    = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor  = '#ff6600';
  ctx.shadowBlur   = 20;
  ctx.fillStyle    = '#ff8833';
  ctx.fillText('⚔  ПОДЗЕМЕЛЬЕ  ⚔', 256, 64);

  const signMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 1),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(cv), transparent: true, side: THREE.DoubleSide,
    }),
  );
  signMesh.rotation.y = -Math.PI / 2;
  signMesh.position.set(signX, 3.4, ez);
  scene.add(signMesh);

  // Two torchpost pillars flanking the entrance
  for (const dz of [-1.2, 1.2]) {
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.14, 3, 6),
      new THREE.MeshLambertMaterial({
        color: 0x1a1208,
        emissive: new THREE.Color(0x0a0602),
        emissiveIntensity: 0.2,
      }),
    );
    pillar.position.set(signX, 1.5, ez + dz);
    scene.add(pillar);

    // Flame sphere
    const flame = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xff6600, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    flame.position.set(signX, 3.1, ez + dz);
    scene.add(flame);

    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xff4400, transparent: true, opacity: 0.18,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    glow.position.set(signX, 3.1, ez + dz);
    scene.add(glow);
  }

  // Glowing breadcrumb trail from main world (x ≈ 15) to maze entrance
  const trailMat = new THREE.MeshBasicMaterial({
    color: 0xff6600, transparent: true, opacity: 0.22,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const dotGeo = new THREE.CircleGeometry(0.32, 8);
  for (let x = 16; x < MX - 2; x += 5) {
    const dot = new THREE.Mesh(dotGeo, trailMat);
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(x, 0.02, ez);
    scene.add(dot);
  }

  // Arrow
  const arrowTex = (() => {
    const c2 = document.createElement('canvas');
    c2.width = 128; c2.height = 128;
    const cx = c2.getContext('2d')!;
    cx.font         = '80px system-ui';
    cx.textAlign    = 'center';
    cx.textBaseline = 'middle';
    cx.fillStyle    = '#ff8833';
    cx.fillText('→', 64, 64);
    return new THREE.CanvasTexture(c2);
  })();
  const arrow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 2.5),
    new THREE.MeshBasicMaterial({ map: arrowTex, transparent: true, depthWrite: false }),
  );
  arrow.rotation.x = -Math.PI / 2;
  arrow.position.set(MX - 5, 0.05, ez);
  scene.add(arrow);
}

// ══════════════════════════════════════════════════════════════════════════════
//  OBJ DECORATIONS
// ══════════════════════════════════════════════════════════════════════════════
async function placeDecorations(scene: THREE.Scene, grid: number[][]): Promise<void> {
  // Analyse maze topology
  const deadEnds:  [number, number][] = [];
  const junctions: [number, number][] = [];
  const corridors: [number, number][] = [];

  for (let r = 1; r < ROWS - 1; r++) {
    for (let c = 1; c < COLS - 1; c++) {
      if (grid[r]![c] !== 0) continue;
      const open = [
        grid[r - 1]?.[c] ?? 1,
        grid[r + 1]?.[c] ?? 1,
        grid[r]?.[c - 1] ?? 1,
        grid[r]?.[c + 1] ?? 1,
      ].filter(v => v === 0).length;

      if (open === 1) deadEnds.push([r, c]);
      else if (open >= 3) junctions.push([r, c]);
      else corridors.push([r, c]);
    }
  }

  // Load all assets in parallel — gracefully skip any that fail
  const NAMES = [
    'Torch', 'Column_Round', 'Column_Round_Short',
    'Chest', 'Chest_Gold', 'Skull', 'Candles_1', 'Candles_2',
    'Barrel', 'Crate', 'Pot1', 'Pot2', 'Pot3',
    'Statue_Fox', 'Statue_Stag',
    'Tree_1', 'Tree_2', 'Tree_3',
    'DeadTree_1', 'DeadTree_2', 'DeadTree_3',
    'Bush_1x1', 'Bush_2x1', 'Bush_Round', 'Bush_Large',
    'Arch_Gothic', 'Arch_Round',
    'Wall_ArchGothic',
    'Stairs', 'BridgeSection',
    'Flag_Wall', 'Flag_Wall2',
    'Rail_Straight', 'Rail_Corner',
    'Grass',
    'BearTrap_Open', 'Cart',
  ] as const;

  type AssetName = typeof NAMES[number];
  const assets: Partial<Record<AssetName, THREE.Group>> = {};

  // Загружаем OBJ-ассеты небольшими группами (~5 штук за раз) с паузой между
  // группами — это предотвращает spike GPU при одновременной загрузке всех 37 файлов.
  const BATCH = 5;
  for (let i = 0; i < NAMES.length; i += BATCH) {
    const chunk = NAMES.slice(i, i + BATCH);
    await Promise.allSettled(
      chunk.map(async name => {
        try { assets[name as AssetName] = await loadOBJ(name); } catch { /* skip */ }
      }),
    );
    // Даём рендер-петле один кадр передышки перед следующей партией
    await new Promise(r => setTimeout(r, 0));
  }

  const rng = seededRng(2024);

  // ── Helper to pull Nth item ──────────────────────────────────────────────
  const pick = <T>(arr: T[], idx: number): T | undefined => arr[idx % arr.length];

  // ── Columns at junctions ─────────────────────────────────────────────────
  if (assets['Column_Round']) {
    for (let i = 0; i < Math.min(junctions.length, 14); i++) {
      const [r, c] = junctions[i]!;
      const [wx, wz] = cellXZ(r, c);
      const offsets: [number, number][] = [[-0.7, -0.7], [0.7, -0.7]];
      for (const [ox, oz] of offsets) {
        place(scene, assets['Column_Round']!, wx + ox, 0, wz + oz, 0, 0.95);
      }
    }
  }

  // ── Torches on corridor walls ─────────────────────────────────────────────
  if (assets['Torch']) {
    let count = 0;
    for (let r = 1; r < ROWS - 1; r++) {
      for (let c = 1; c < COLS - 1; c++) {
        if (grid[r]![c] !== 0) continue;
        // Attach torch to north wall if present, every ~5th floor cell
        if (grid[r - 1]?.[c] === 1 && (r * COLS + c) % 5 === 0 && count < 35) {
          const [wx, wz] = cellXZ(r, c);
          place(scene, assets['Torch']!, wx, 1.4, wz - CELL / 2 + 0.35, 0, 1.3);
          count++;
        }
        // Attach torch to east wall
        if (grid[r]?.[c + 1] === 1 && (r * COLS + c) % 7 === 2 && count < 35) {
          const [wx, wz] = cellXZ(r, c);
          place(scene, assets['Torch']!, wx + CELL / 2 - 0.35, 1.4, wz, -Math.PI / 2, 1.3);
          count++;
        }
      }
    }
  }

  // ── Dead-end decorations ─────────────────────────────────────────────────
  let di = 0;
  for (const [r, c] of deadEnds) {
    const [wx, wz] = cellXZ(r, c);
    const rot = rng() * Math.PI * 2;

    if (di === 0 && assets['Chest_Gold']) {
      place(scene, assets['Chest_Gold']!, wx, 0, wz, rot);
    } else if (di === 1 && assets['Statue_Fox']) {
      place(scene, assets['Statue_Fox']!, wx, 0, wz, rot, 1.1);
    } else if (di === 2 && assets['Chest']) {
      place(scene, assets['Chest']!, wx, 0, wz, rot);
    } else if (di === 3 && assets['Statue_Stag']) {
      place(scene, assets['Statue_Stag']!, wx, 0, wz, rot, 1.1);
    } else if (di % 5 === 4 && assets['Skull']) {
      place(scene, assets['Skull']!, wx, 0, wz, rot, 1.2);
      if (assets['Candles_1'] && rng() > 0.5) {
        place(scene, assets['Candles_1']!, wx + 0.3, 0, wz + 0.3, rot);
      }
    } else if (di % 3 === 0 && assets['Candles_2']) {
      place(scene, assets['Candles_2']!, wx, 0, wz, rot);
    } else if (assets['Pot1']) {
      const pot = pick(['Pot1', 'Pot2', 'Pot3'] as AssetName[], di);
      if (pot && assets[pot]) place(scene, assets[pot]!, wx, 0, wz, rot, 1.1);
    }
    di++;
  }

  // ── Scattered clutter in corridors ───────────────────────────────────────
  let ci = 0;
  for (const [r, c] of corridors) {
    if ((r * COLS + c) % 11 !== 0) continue; // ~1 in 11 corridor cells
    const [wx, wz] = cellXZ(r, c);
    const rot = rng() * Math.PI * 2;
    const ox  = (rng() - 0.5) * 0.6;
    const oz  = (rng() - 0.5) * 0.6;

    if (ci % 4 === 0 && assets['Barrel']) {
      place(scene, assets['Barrel']!, wx + ox, 0, wz + oz, rot, 1.0);
    } else if (ci % 4 === 1 && assets['Crate']) {
      place(scene, assets['Crate']!, wx + ox, 0, wz + oz, rot, 1.0);
    } else if (ci % 4 === 2 && assets['BearTrap_Open']) {
      place(scene, assets['BearTrap_Open']!, wx + ox, 0, wz + oz, rot, 1.0);
    } else if (assets['Cart']) {
      place(scene, assets['Cart']!, wx + ox, 0, wz + oz, rot, 0.95);
    }
    ci++;
  }

  // ── Flags on some walls ──────────────────────────────────────────────────
  let fi = 0;
  for (let r = 2; r < ROWS - 2 && fi < 10; r += 4) {
    for (let c = 2; c < COLS - 2 && fi < 10; c += 4) {
      if (grid[r]![c] === 1 && grid[r]![c + 1] === 0) {
        const [wx, wz] = cellXZ(r, c);
        const flagName: AssetName = fi % 2 === 0 ? 'Flag_Wall' : 'Flag_Wall2';
        if (assets[flagName]) {
          place(scene, assets[flagName]!, wx + CELL / 2, 0, wz, -Math.PI / 2, 1.0);
          fi++;
        }
      }
    }
  }

  // ── Trees & bushes in larger open areas ─────────────────────────────────
  //   Find 2×2 blocks of floor (open chambers) and plant vegetation
  const treePlanted = new Set<string>();
  for (let r = 1; r < ROWS - 2; r++) {
    for (let c = 1; c < COLS - 2; c++) {
      if (
        grid[r]![c] === 0 && grid[r]![c + 1] === 0 &&
        grid[r + 1]![c] === 0 && grid[r + 1]![c + 1] === 0
      ) {
        const key = `${r},${c}`;
        if (treePlanted.has(key)) continue;
        treePlanted.add(key);

        const [wx, wz] = cellXZ(r, c);
        const cx = wx + CELL / 2, cz = wz + CELL / 2;

        // Alternate between live and dead trees
        const treeIdx = treePlanted.size;
        if (treeIdx % 3 === 0) {
          const tn: AssetName = (['Tree_1', 'Tree_2', 'Tree_3'] as AssetName[])[treeIdx % 3]!;
          if (assets[tn]) place(scene, assets[tn]!, cx, 0, cz, rng() * Math.PI * 2, 0.85);
        } else if (treeIdx % 3 === 1) {
          const dn: AssetName = (['DeadTree_1', 'DeadTree_2', 'DeadTree_3'] as AssetName[])[treeIdx % 3]!;
          if (assets[dn]) place(scene, assets[dn]!, cx, 0, cz, rng() * Math.PI * 2, 1.0);
        } else {
          const bn: AssetName = (['Bush_Round', 'Bush_1x1', 'Bush_Large'] as AssetName[])[treeIdx % 3]!;
          if (assets[bn]) place(scene, assets[bn]!, cx, 0, cz, rng() * Math.PI * 2, 1.1);
        }

        // Add grass patch
        if (assets['Grass'] && treeIdx % 2 === 0) {
          place(scene, assets['Grass']!, cx + 0.4, 0, cz - 0.4, rng() * Math.PI * 2, 0.9);
        }
      }
    }
  }

  // ── Arch Gothic above entrance corridor ─────────────────────────────────
  //  The arch is ~3.1 units wide; scale to 0.62 so it fits a 2-unit corridor
  if (assets['Arch_Gothic']) {
    const [ax, az] = cellXZ(ENT_ROW, 1);
    place(scene, assets['Arch_Gothic']!, ax, 0, az, -Math.PI / 2, 0.62);
  } else if (assets['Arch_Round']) {
    const [ax, az] = cellXZ(ENT_ROW, 1);
    place(scene, assets['Arch_Round']!, ax, 0, az, -Math.PI / 2, 0.62);
  }

  // ── Rail sections along a long corridor ─────────────────────────────────
  if (assets['Rail_Straight']) {
    // Find a long east-west corridor and add rails
    for (let r = 3; r < ROWS - 3; r += 2) {
      let runStart = -1, runLen = 0;
      for (let c = 1; c < COLS - 1; c++) {
        if (grid[r]![c] === 0) {
          if (runStart < 0) runStart = c;
          runLen++;
        } else {
          if (runLen >= 4) {
            // Place rails along this run
            for (let rc = runStart; rc < runStart + runLen; rc++) {
              const [wx, wz] = cellXZ(r, rc);
              place(scene, assets['Rail_Straight']!, wx, 0, wz, 0, 1.0);
            }
          }
          runStart = -1; runLen = 0;
        }
      }
      if (runLen >= 4 && runStart >= 0) {
        for (let rc = runStart; rc < runStart + runLen; rc++) {
          const [wx, wz] = cellXZ(r, rc);
          place(scene, assets['Rail_Straight']!, wx, 0, wz, 0, 1.0);
        }
        break; // only one rail corridor
      }
    }
  }

  // ── Bridge section at exit corridor ─────────────────────────────────────
  if (assets['BridgeSection']) {
    const [bx, bz] = cellXZ(EXIT_ROW, COLS - 2);
    place(scene, assets['BridgeSection']!, bx, 0, bz, Math.PI / 2, 1.0);
  }
}
