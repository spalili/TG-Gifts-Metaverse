/**
 * game/textures.ts — процедурные спрайт-атласы персонажей (Canvas API).
 *
 * Структура атласа 512 × 512 px (4 колонки × 4 строки, 128×128 на кадр):
 *   ┌──────────────────────────────────┐
 *   │ idle-0 │ idle-1 │ idle-2 │ idle-3  │  ← row 0  (idle front)
 *   │ walk-0 │ walk-1 │ walk-2 │ walk-3  │  ← row 1  (walk front)
 *   │ idle-0 │ idle-1 │ idle-2 │ idle-3  │  ← row 2  (idle back)
 *   │ walk-0 │ walk-1 │ walk-2 │ walk-3  │  ← row 3  (walk back)
 *   └──────────────────────────────────┘
 */

import * as THREE from 'three';
import type { Character } from '../api/auth';

// ── Константы ─────────────────────────────────────────────────────────────────
export const ATLAS_COLS          = 4;
export const ATLAS_ROWS          = 4;   // 0:idle-front 1:walk-front 2:idle-back 3:walk-back
export const FRAME_SIZE          = 128;
export const IDLE_FRAMES         = 4;
export const WALK_FRAMES         = 4;
export const FRAME_DURATION_IDLE = 0.18;
export const FRAME_DURATION_WALK = 0.10;

// ── Состояние кадра ───────────────────────────────────────────────────────────
export type DrawState = 'idle-front' | 'walk-front' | 'idle-back' | 'walk-back';

const STATES: DrawState[] = ['idle-front', 'walk-front', 'idle-back', 'walk-back'];

type Drawer = (
  ctx:   CanvasRenderingContext2D,
  cx:    number,
  cy:    number,
  phase: number,
  state: DrawState,
) => void;

// ── Генерация атласа ──────────────────────────────────────────────────────────
export function generateSpriteAtlas(character: Character): THREE.CanvasTexture {
  const W = FRAME_SIZE * ATLAS_COLS;
  const H = FRAME_SIZE * ATLAS_ROWS;

  const canvas = document.createElement('canvas');
  canvas.width  = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const draw = DRAWERS[character] ?? DRAWERS['pepe'];

  for (let row = 0; row < ATLAS_ROWS; row++) {
    const state = STATES[row]!;
    for (let col = 0; col < ATLAS_COLS; col++) {
      const fx    = col * FRAME_SIZE;
      const fy    = row * FRAME_SIZE;
      const cx    = fx + FRAME_SIZE / 2;
      const cy    = fy + FRAME_SIZE / 2;
      const phase = (col / ATLAS_COLS) * Math.PI * 2;

      ctx.save();
      ctx.clearRect(fx, fy, FRAME_SIZE, FRAME_SIZE);
      draw(ctx, cx, cy, phase, state);
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter      = THREE.LinearFilter;
  tex.minFilter      = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate    = true;
  return tex;
}

// ── Шахматная текстура земли ──────────────────────────────────────────────────
export function generateCheckerTexture(): THREE.CanvasTexture {
  const size = 512, cell = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const count = size / cell;
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#12122a' : '#0d0d1e';
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }
  ctx.strokeStyle = 'rgba(100,100,200,0.08)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= count; i++) {
    ctx.beginPath(); ctx.moveTo(i * cell, 0); ctx.lineTo(i * cell, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * cell); ctx.lineTo(size, i * cell); ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 24);
  return tex;
}

// ════════════════════════════════════════════════════════════════════════════════
//  Вспомогательные функции
// ════════════════════════════════════════════════════════════════════════════════

function circ(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, r: number,
  fill: string, stroke?: string, sw = 2,
): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.stroke(); }
}

function eyeball(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, rx = 9, ry = 9, pr = 5,
): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.strokeStyle = '#222'; ctx.lineWidth = 2; ctx.stroke();
  circ(ctx, x + 2, y + 2, pr, '#111');
  circ(ctx, x - pr * 0.3, y - pr * 0.3, pr * 0.35, 'rgba(255,255,255,0.85)');
}

function groundShadow(ctx: CanvasRenderingContext2D, cx: number, groundY: number, rx = 22): void {
  ctx.beginPath();
  ctx.ellipse(cx, groundY, rx, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fill();
}

// ════════════════════════════════════════════════════════════════════════════════
//  🐸  PEPE — зелёная лягушка с золотой короной
// ════════════════════════════════════════════════════════════════════════════════
const drawFrog: Drawer = (ctx, cx, cy, phase, state) => {
  const isWalk = state === 'walk-front' || state === 'walk-back';
  const isBack = state === 'idle-back'  || state === 'walk-back';

  const bounce  = Math.sin(phase) * (isWalk ? 8 : 4);
  const oy      = cy + bounce;
  const groundY = cy + 50;

  groundShadow(ctx, cx, groundY, 24 - Math.abs(bounce) * 0.4);

  const legSwing = isWalk ? Math.sin(phase) * 8 : 0;
  for (const [s, sw] of [[-1, legSwing], [1, -legSwing]] as [number, number][]) {
    ctx.beginPath();
    ctx.ellipse(cx + s * 18, oy + 33 + sw, 12, 8, s * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = '#4aaa4a'; ctx.fill();
    ctx.strokeStyle = '#2a6a2a'; ctx.lineWidth = 2; ctx.stroke();
  }

  // Тело
  circ(ctx, cx, oy, 36, '#5cc85c', '#2c6c2c', 3);

  if (isBack) {
    // Спина — просто зелёный круг со спинным рисунком
    ctx.beginPath();
    ctx.ellipse(cx, oy - 8, 12, 20, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(44,108,44,0.3)'; ctx.lineWidth = 2; ctx.stroke();
    // Корона сзади
    const cY = oy - 50;
    ctx.fillStyle = '#ffd700'; ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cY + 14); ctx.lineTo(cx - 18, cY + 2);
    ctx.lineTo(cx, cY + 9); ctx.lineTo(cx + 18, cY + 2); ctx.lineTo(cx + 18, cY + 14);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    return;
  }

  // Пузо
  ctx.beginPath();
  ctx.ellipse(cx, oy + 10, 20, 16, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#a8e4a8'; ctx.fill();

  // Глаза
  for (const s of [-1, 1]) {
    circ(ctx, cx + s * 17, oy - 17, 13, '#7ad87a', '#2c6c2c', 2.5);
    eyeball(ctx, cx + s * 17, oy - 17, 9, 9, 5);
  }

  ctx.beginPath();
  ctx.arc(cx, oy + 10, 16, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.strokeStyle = '#2c6c2c'; ctx.lineWidth = 2.5; ctx.stroke();

  // Корона
  const cY = oy - 50;
  ctx.fillStyle = '#ffd700'; ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 18, cY + 14); ctx.lineTo(cx - 18, cY + 2);
  ctx.lineTo(cx - 9,  cY + 9);  ctx.lineTo(cx,      cY - 2);
  ctx.lineTo(cx + 9,  cY + 9);  ctx.lineTo(cx + 18, cY + 2);
  ctx.lineTo(cx + 18, cY + 14);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  circ(ctx, cx,     cY,     4, '#ff4444');
  circ(ctx, cx - 9, cY + 8, 3, '#44aaff');
  circ(ctx, cx + 9, cY + 8, 3, '#44ff88');

  if (isWalk) {
    const armSwing = Math.sin(phase) * 12;
    for (const [s, sw] of [[-1, armSwing], [1, -armSwing]] as [number, number][]) {
      ctx.beginPath();
      ctx.ellipse(cx + s * 40, oy - 4 + sw, 9, 7, s * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = '#5cc85c'; ctx.fill();
      ctx.strokeStyle = '#2c6c2c'; ctx.lineWidth = 2; ctx.stroke();
    }
  }
};

// ════════════════════════════════════════════════════════════════════════════════
//  🐻  MISHKA — бурый медведь с красным шарфом
// ════════════════════════════════════════════════════════════════════════════════
const drawBear: Drawer = (ctx, cx, cy, phase, state) => {
  const isWalk = state === 'walk-front' || state === 'walk-back';
  const isBack = state === 'idle-back'  || state === 'walk-back';

  const bounce  = Math.sin(phase) * (isWalk ? 7 : 3);
  const oy      = cy + bounce;
  const groundY = cy + 50;

  groundShadow(ctx, cx, groundY, 26 - Math.abs(bounce) * 0.3);

  const legSwing = isWalk ? Math.sin(phase) * 7 : 0;
  for (const [s, sw] of [[-1, legSwing], [1, -legSwing]] as [number, number][]) {
    ctx.beginPath();
    ctx.ellipse(cx + s * 16, oy + 34 + sw, 10, 8, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#8B5E3C'; ctx.fill();
    ctx.strokeStyle = '#5a3a20'; ctx.lineWidth = 2; ctx.stroke();
  }

  // Тело
  ctx.beginPath();
  ctx.ellipse(cx, oy + 8, 28, 24, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#A0724A'; ctx.fill();
  ctx.strokeStyle = '#5a3a20'; ctx.lineWidth = 2.5; ctx.stroke();

  if (isBack) {
    // Спина: уши, шарф
    for (const s of [-1, 1]) {
      circ(ctx, cx + s * 26, oy - 30, 14, '#A0724A', '#5a3a20', 2.5);
      circ(ctx, cx + s * 26, oy - 30,  8, '#c48a60');
    }
    circ(ctx, cx, oy - 4, 34, '#B07840', '#5a3a20', 3);
    ctx.beginPath();
    ctx.ellipse(cx, oy + 22, 30, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#cc2222'; ctx.fill();
    ctx.strokeStyle = '#881111'; ctx.lineWidth = 1.5; ctx.stroke();
    return;
  }

  // Руки
  const armSwing = isWalk ? Math.sin(phase) * 10 : 3;
  for (const [s, sw] of [[-1, armSwing], [1, -armSwing]] as [number, number][]) {
    ctx.beginPath();
    ctx.ellipse(cx + s * 38, oy + 8 + sw, 10, 8, s * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = '#A0724A'; ctx.fill();
    ctx.strokeStyle = '#5a3a20'; ctx.lineWidth = 2; ctx.stroke();
  }

  for (const s of [-1, 1]) {
    circ(ctx, cx + s * 26, oy - 30, 14, '#A0724A', '#5a3a20', 2.5);
    circ(ctx, cx + s * 26, oy - 30,  8, '#c48a60');
  }

  circ(ctx, cx, oy - 4, 34, '#B07840', '#5a3a20', 3);

  ctx.beginPath();
  ctx.ellipse(cx, oy + 10, 16, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#d4a070'; ctx.fill();

  eyeball(ctx, cx - 14, oy - 10, 8, 8, 4);
  eyeball(ctx, cx + 14, oy - 10, 8, 8, 4);

  ctx.beginPath();
  ctx.ellipse(cx, oy + 5, 7, 5, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#2a1a0a'; ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx, oy + 10);
  ctx.quadraticCurveTo(cx - 8, oy + 17, cx - 6, oy + 18);
  ctx.moveTo(cx, oy + 10);
  ctx.quadraticCurveTo(cx + 8, oy + 17, cx + 6, oy + 18);
  ctx.strokeStyle = '#2a1a0a'; ctx.lineWidth = 2; ctx.stroke();

  // Шарф
  ctx.beginPath();
  ctx.ellipse(cx, oy + 22, 30, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#cc2222'; ctx.fill();
  ctx.strokeStyle = '#881111'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#ff6666'; ctx.lineWidth = 1;
  ctx.stroke(); ctx.setLineDash([]);
};

// ════════════════════════════════════════════════════════════════════════════════
//  🔄  REDO — синий робот
// ════════════════════════════════════════════════════════════════════════════════
const drawRedo: Drawer = (ctx, cx, cy, phase, state) => {
  const isWalk = state === 'walk-front' || state === 'walk-back';
  const isBack = state === 'idle-back'  || state === 'walk-back';

  const bounce  = Math.sin(phase) * (isWalk ? 7 : 3);
  const oy      = cy + bounce;
  const groundY = cy + 50;

  groundShadow(ctx, cx, groundY, 22 - Math.abs(bounce) * 0.3);

  const legSwing = isWalk ? Math.sin(phase) * 8 : 0;
  for (const [s, sw] of [[-1, legSwing], [1, -legSwing]] as [number, number][]) {
    ctx.beginPath();
    ctx.roundRect(cx + s * 14 - 6, oy + 24 + sw, 12, 10, 4);
    ctx.fillStyle = '#1565c0'; ctx.fill();
    ctx.strokeStyle = '#0d47a1'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(cx + s * 14 - 9, oy + 34 + sw, 18, 8, 3);
    ctx.fillStyle = '#0d47a1'; ctx.fill(); ctx.stroke();
  }

  ctx.beginPath();
  ctx.roundRect(cx - 22, oy - 4, 44, 32, 10);
  ctx.fillStyle = '#1976d2'; ctx.fill();
  ctx.strokeStyle = '#0d47a1'; ctx.lineWidth = 2.5; ctx.stroke();

  if (isBack) {
    // Задняя панель робота
    ctx.beginPath();
    ctx.roundRect(cx - 14, oy, 28, 20, 5);
    ctx.fillStyle = '#0d47a1'; ctx.fill();
    ctx.strokeStyle = '#1565c0'; ctx.lineWidth = 1.5; ctx.stroke();
    // Провода/разъёмы
    for (const dx of [-8, 0, 8]) {
      circ(ctx, cx + dx, oy + 8, 3, '#42a5f5');
    }
    // Голова сзади
    ctx.beginPath();
    ctx.roundRect(cx - 24, oy - 40, 48, 38, 12);
    ctx.fillStyle = '#1565c0'; ctx.fill();
    ctx.strokeStyle = '#0d47a1'; ctx.lineWidth = 3; ctx.stroke();
    // Антенна
    ctx.beginPath();
    ctx.moveTo(cx, oy - 40); ctx.lineTo(cx, oy - 54);
    ctx.strokeStyle = '#90caf9'; ctx.lineWidth = 2.5; ctx.stroke();
    circ(ctx, cx, oy - 56, 5, '#42a5f5', '#0d47a1', 1.5);
    return;
  }

  // Иконка стрелки
  ctx.save();
  ctx.translate(cx, oy + 12);
  ctx.rotate(phase * 0.6);
  ctx.strokeStyle = '#90caf9'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(0, 0, 11, -0.2 * Math.PI, 1.7 * Math.PI); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -11); ctx.lineTo(-5, -6);
  ctx.moveTo(0, -11); ctx.lineTo(5, -6);
  ctx.stroke();
  ctx.restore();

  const armSwing = isWalk ? Math.sin(phase) * 12 : 0;
  for (const [s, sw] of [[-1, armSwing], [1, -armSwing]] as [number, number][]) {
    ctx.beginPath();
    ctx.roundRect(cx + s * 34, oy - 2 + sw, 14, 22, 5);
    ctx.fillStyle = '#1565c0'; ctx.fill();
    ctx.strokeStyle = '#0d47a1'; ctx.lineWidth = 2; ctx.stroke();
  }

  ctx.beginPath();
  ctx.roundRect(cx - 24, oy - 40, 48, 38, 12);
  ctx.fillStyle = '#2196f3'; ctx.fill();
  ctx.strokeStyle = '#0d47a1'; ctx.lineWidth = 3; ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, oy - 40); ctx.lineTo(cx, oy - 54);
  ctx.strokeStyle = '#90caf9'; ctx.lineWidth = 2.5; ctx.stroke();
  circ(ctx, cx, oy - 56, 5, '#42a5f5', '#0d47a1', 1.5);

  for (const s of [-1, 1]) {
    const ex = cx + s * 12, ey = oy - 24;
    ctx.beginPath();
    ctx.roundRect(ex - 9, ey - 7, 18, 14, 4);
    ctx.fillStyle = '#e3f2fd'; ctx.fill();
    ctx.strokeStyle = '#0d47a1'; ctx.lineWidth = 1.5; ctx.stroke();
    circ(ctx, ex + 1, ey + 1, 5, '#1565c0');
    circ(ctx, ex - 1, ey - 1, 2, 'rgba(255,255,255,0.8)');
  }

  ctx.beginPath();
  ctx.roundRect(cx - 12, oy - 10, 24, 5, 2);
  ctx.fillStyle = '#42a5f5'; ctx.fill();
};

// ════════════════════════════════════════════════════════════════════════════════
//  🦞  LOBSTER — мультяшный лобстер на двух ногах
// ════════════════════════════════════════════════════════════════════════════════

/** Цветовая палитра лобстера */
const L = {
  main:      '#e62020',  // основной красный
  mid:       '#cc1a1a',  // средний красный
  dark:      '#991010',  // тёмный красный (обводки)
  shadow:    '#770000',  // самый тёмный
  light:     '#ff5555',  // светлый красный (хайлайты)
  vlight:    '#ff9999',  // очень светлый (блик)
  eyeWhite:  '#fff8ee',  // белок глаза
  pupil:     '#1a1a1a',  // зрачок
  mouth:     '#880000',  // цвет рта
};

/** Сглаженный эллипс с обводкой */
function lobEllipse(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, rx: number, ry: number,
  fill: string, stroke: string, sw = 2.5,
): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.stroke();
}

/** Нарисовать глаз на стебельке */
function lobEye(
  ctx: CanvasRenderingContext2D,
  sx: number, sy: number, ex: number, ey: number,
): void {
  // Стебелёк
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.quadraticCurveTo((sx + ex) / 2, (sy + ey) / 2 - 2, ex, ey);
  ctx.strokeStyle = L.mid; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
  // Белок
  lobEllipse(ctx, ex, ey, 8, 8, L.eyeWhite, L.shadow, 2);
  // Зрачок
  circ(ctx, ex + 1, ey + 1, 5, L.pupil);
  // Блик
  circ(ctx, ex - 2, ey - 2, 2.2, 'rgba(255,255,255,0.9)');
}

/** Нарисовать ногу */
function lobLeg(
  ctx: CanvasRenderingContext2D,
  bx: number, by: number,    // точка крепления к телу
  swing: number,              // качание вперёд/назад
  side: number,               // -1 левая, +1 правая
): void {
  // Верхний сегмент
  const kx = bx + side * (5 + swing * 0.4);
  const ky = by + 14;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(kx, ky);
  ctx.strokeStyle = L.mid; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();

  // Нижний сегмент
  const fx = kx - side * 3 - swing * 0.2;
  const fy = ky + 14;
  ctx.beginPath();
  ctx.moveTo(kx, ky);
  ctx.lineTo(fx, fy);
  ctx.strokeStyle = L.mid; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();

  // Ступня
  ctx.beginPath();
  ctx.ellipse(fx, fy + 3, 7, 4, 0, 0, Math.PI * 2);
  ctx.fillStyle = L.dark; ctx.fill();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();
}

/** Нарисовать клешню */
function lobClaw(
  ctx: CanvasRenderingContext2D,
  bx: number, by: number,     // точка крепления к телу
  ex: number, ey: number,     // центр клешни
  snapAmt: number,            // 0 = открыта, 1 = закрыта
  side: number,               // -1 левая, +1 правая
): void {
  // Рука (от тела до клешни)
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.quadraticCurveTo((bx + ex) / 2, by - 4, ex - side * 6, ey);
  ctx.strokeStyle = L.mid;  ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 2;  ctx.stroke();

  // Корпус клешни (большой овал)
  lobEllipse(ctx, ex, ey, 13, 10, L.main, L.shadow, 2.5);

  // Блик на клешне
  ctx.beginPath();
  ctx.ellipse(ex - side * 3, ey - 3, 6, 4, -0.3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,140,140,0.35)'; ctx.fill();

  // Верхний палец (почти неподвижный)
  const topOpen = snapAmt * 4;
  ctx.beginPath();
  ctx.moveTo(ex + side * 8, ey - 4);
  ctx.quadraticCurveTo(ex + side * 15, ey - 10, ex + side * 20, ey - 9 - topOpen);
  ctx.strokeStyle = L.mid;  ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();
  // Кончик верхнего пальца
  circ(ctx, ex + side * 20, ey - 9 - topOpen, 3, L.dark);

  // Нижний палец (двигается навстречу)
  const botOpen = snapAmt * 6;
  ctx.beginPath();
  ctx.moveTo(ex + side * 8, ey + 3);
  ctx.quadraticCurveTo(ex + side * 15, ey + 9, ex + side * 20, ey + 7 + botOpen);
  ctx.strokeStyle = L.mid;  ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();
  // Кончик нижнего пальца
  circ(ctx, ex + side * 20, ey + 7 + botOpen, 3, L.dark);
}

// ── Вид спереди ───────────────────────────────────────────────────────────────
function drawLobsterFront(
  ctx: CanvasRenderingContext2D,
  cx: number, oy: number,
  phase: number, isWalk: boolean,
): void {
  const legSwing  = isWalk ? Math.sin(phase) * 9  : 0;
  const armSwing  = isWalk ? Math.sin(phase) * 6  : 0;
  // Клешни щёлкают чуть быстрее (phase * 1.5)
  const snapRaw   = isWalk ? Math.abs(Math.sin(phase * 1.5)) : 0.0;
  const snapAmt   = snapRaw;    // 0..1

  // ── Ноги (рисуем ДО тела — они "позади") ──────────────────────────────
  lobLeg(ctx, cx - 10, oy + 18,  legSwing, -1);
  lobLeg(ctx, cx + 10, oy + 18, -legSwing,  1);

  // ── Панцирь (тело) ────────────────────────────────────────────────────
  lobEllipse(ctx, cx, oy + 5, 22, 18, L.main, L.shadow, 3);

  // Сегменты панциря
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(cx, oy + 2 + i * 7, 20 - i * 2, 3.5, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  // Блик на панцире
  ctx.beginPath();
  ctx.ellipse(cx - 6, oy - 2, 10, 7, -0.35, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,160,160,0.28)'; ctx.fill();

  // ── Клешни ────────────────────────────────────────────────────────────
  lobClaw(ctx,
    cx - 20, oy - 2,
    cx - 44, oy - 6 + armSwing,
    snapAmt, -1);
  lobClaw(ctx,
    cx + 20, oy - 2,
    cx + 44, oy - 6 - armSwing,
    snapAmt,  1);

  // ── Голова ────────────────────────────────────────────────────────────
  lobEllipse(ctx, cx, oy - 20, 20, 16, '#ee3333', L.shadow, 3);

  // Блик на голове
  ctx.beginPath();
  ctx.ellipse(cx - 5, oy - 27, 9, 6, -0.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,180,180,0.3)'; ctx.fill();

  // ── Глаза на стебельках ───────────────────────────────────────────────
  lobEye(ctx, cx - 10, oy - 33,  cx - 17, oy - 40);
  lobEye(ctx, cx + 10, oy - 33,  cx + 17, oy - 40);

  // ── Рот ──────────────────────────────────────────────────────────────
  ctx.beginPath();
  ctx.arc(cx, oy - 12, 9, 0.12 * Math.PI, 0.88 * Math.PI);
  ctx.strokeStyle = L.mouth; ctx.lineWidth = 2.5; ctx.stroke();

  // Маленькие мандибулы
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + s * 6, oy - 10);
    ctx.lineTo(cx + s * 9, oy - 6);
    ctx.strokeStyle = L.shadow; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
  }

  // ── Антенны ───────────────────────────────────────────────────────────
  const antW = Math.sin(phase) * 3.5;
  for (const s of [-1, 1]) {
    // Длинная антенна
    ctx.beginPath();
    ctx.moveTo(cx + s * 12, oy - 34);
    ctx.quadraticCurveTo(
      cx + s * 24, oy - 50 + antW,
      cx + s * 34, oy - 62 + antW * 1.5,
    );
    ctx.strokeStyle = L.mid; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
    circ(ctx, cx + s * 34, oy - 62 + antW * 1.5, 3, '#ff8888');

    // Короткая антенна
    ctx.beginPath();
    ctx.moveTo(cx + s * 16, oy - 32);
    ctx.lineTo(cx + s * 26, oy - 45 + antW * 0.5);
    ctx.strokeStyle = L.dark; ctx.lineWidth = 1.5; ctx.stroke();
  }
}

// ── Вид сзади ─────────────────────────────────────────────────────────────────
function drawLobsterBack(
  ctx: CanvasRenderingContext2D,
  cx: number, oy: number,
  phase: number, isWalk: boolean,
): void {
  const legSwing = isWalk ? Math.sin(phase) * 9 : 0;

  // ── Ноги ──────────────────────────────────────────────────────────────
  lobLeg(ctx, cx - 10, oy + 18,  legSwing, -1);
  lobLeg(ctx, cx + 10, oy + 18, -legSwing,  1);

  // ── Панцирь сзади — расширяется, виден рисунок хребта ────────────────
  lobEllipse(ctx, cx, oy + 5, 24, 19, L.mid, L.shadow, 3);

  // Хребет
  ctx.beginPath();
  ctx.moveTo(cx, oy - 13); ctx.lineTo(cx, oy + 23);
  ctx.strokeStyle = L.dark; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.stroke();

  // Боковые рёбра
  for (let i = 0; i < 3; i++) {
    const yy = oy - 5 + i * 9;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx, yy);
      ctx.quadraticCurveTo(cx + s * 14, yy - 2, cx + s * 20, yy + 3);
      ctx.strokeStyle = L.dark; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  // Блик
  ctx.beginPath();
  ctx.ellipse(cx + 6, oy - 4, 8, 6, 0.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,130,130,0.22)'; ctx.fill();

  // ── Хвост-веер ────────────────────────────────────────────────────────
  const tailWag = isWalk ? Math.sin(phase) * 4 : 0;
  const ty = oy + 22;
  // Центральный лепесток
  ctx.beginPath();
  ctx.ellipse(cx + tailWag, ty + 10, 10, 14, 0, 0, Math.PI * 2);
  ctx.fillStyle = L.main; ctx.fill();
  ctx.strokeStyle = L.shadow; ctx.lineWidth = 2; ctx.stroke();
  // Боковые лепестки
  for (const [s, ang] of [[-1, -0.35], [1, 0.35]] as [number, number][]) {
    ctx.save();
    ctx.translate(cx + tailWag, ty + 8);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(s * 10, 8, 8, 12, 0, 0, Math.PI * 2);
    ctx.fillStyle = L.mid; ctx.fill();
    ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
  }
  // Крайние лепестки
  for (const [s, ang] of [[-1, -0.62], [1, 0.62]] as [number, number][]) {
    ctx.save();
    ctx.translate(cx + tailWag, ty + 6);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(s * 16, 6, 6, 9, 0, 0, Math.PI * 2);
    ctx.fillStyle = L.dark; ctx.fill();
    ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
  }

  // ── Клешни сзади — только кончики видны по бокам ──────────────────────
  const armSwing = isWalk ? Math.sin(phase) * 6 : 0;
  for (const [s, sw] of [[-1, armSwing], [1, -armSwing]] as [number, number][]) {
    const ex = cx + s * 42, ey = oy - 4 + sw;
    ctx.beginPath();
    ctx.moveTo(cx + s * 22, oy);
    ctx.quadraticCurveTo(cx + s * 34, oy - 6, ex, ey);
    ctx.strokeStyle = L.mid;  ctx.lineWidth = 8; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = L.shadow; ctx.lineWidth = 1.5; ctx.stroke();
    lobEllipse(ctx, ex, ey, 10, 8, L.main, L.shadow, 2);
  }

  // ── Голова сзади ──────────────────────────────────────────────────────
  lobEllipse(ctx, cx, oy - 20, 21, 17, L.mid, L.shadow, 3);

  // Хребет головы
  ctx.beginPath();
  ctx.moveTo(cx, oy - 36); ctx.lineTo(cx, oy - 5);
  ctx.strokeStyle = L.dark; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();

  // Блик
  ctx.beginPath();
  ctx.ellipse(cx + 5, oy - 25, 7, 5, 0.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,130,130,0.2)'; ctx.fill();

  // Глаза — пеки из-за головы
  for (const s of [-1, 1]) {
    const ex = cx + s * 20, ey = oy - 30;
    lobEllipse(ctx, ex, ey, 7, 7, L.eyeWhite, L.shadow, 2);
    circ(ctx, ex - s * 1, ey + 1, 4.5, L.pupil);
    circ(ctx, ex - s * 2, ey - 2, 1.8, 'rgba(255,255,255,0.9)');
  }

  // ── Антенны сзади — уходят вверх-назад ───────────────────────────────
  const antW = Math.sin(phase) * 3.5;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + s * 12, oy - 35);
    ctx.quadraticCurveTo(
      cx + s * 28, oy - 50 + antW,
      cx + s * 36, oy - 64 + antW * 1.5,
    );
    ctx.strokeStyle = L.mid; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
    circ(ctx, cx + s * 36, oy - 64 + antW * 1.5, 3, '#ff8888');
  }
}

// ── Основной Drawer лобстера ──────────────────────────────────────────────────
const drawLobster: Drawer = (ctx, cx, cy, phase, state) => {
  const isWalk = state === 'walk-front' || state === 'walk-back';
  const isBack = state === 'idle-back'  || state === 'walk-back';

  const bounce  = Math.sin(phase) * (isWalk ? 5 : 2);
  const oy      = cy + bounce;
  const groundY = cy + 42;

  groundShadow(ctx, cx, groundY, 22 - Math.abs(bounce) * 0.3);

  if (isBack) {
    drawLobsterBack(ctx, cx, oy, phase, isWalk);
  } else {
    drawLobsterFront(ctx, cx, oy, phase, isWalk);
  }
};

// ── Реестр ────────────────────────────────────────────────────────────────────
// GLB-персонажи используют 3D-модели (CharacterController), спрайт-атлас им
// не нужен. Для совместимости Record<Character, Drawer> добавляем fallback
// на drawFrog — для GLB-персонажей он никогда не вызывается.
const DRAWERS: Record<Character, Drawer> = {
  pepe:         drawFrog,
  mishka:       drawBear,
  redo:         drawRedo,
  suit:         drawFrog,   // GLB — fallback не используется
  blue_soldier: drawFrog,
  kimono:       drawFrog,
  ninja:        drawFrog,
  viking:       drawFrog,
  wizard:       drawFrog,
};
