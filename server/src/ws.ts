/**
 * server/src/ws.ts — WebSocket сервер мультиплеера
 *
 * Протокол (JSON):
 *   Client → Server:
 *     { type: 'join',  token, character, username }    // первое сообщение
 *     { type: 'move',  x, y, z }                       // позиция игрока (Y для прыжков)
 *     { type: 'chat',  text }                          // сообщение в чат
 *     { type: 'pong' }                                 // ответ на ping
 *
 *   Server → Client:
 *     { type: 'welcome',     userId, players[], recentMessages[] }
 *     { type: 'player_join', player: { userId, username, character, x, y, z } }
 *     { type: 'player_move', userId, x, y, z }
 *     { type: 'player_leave',userId }
 *     { type: 'chat',        userId, username, character, text }
 *     { type: 'ping' }
 *     { type: 'error',       message }
 *
 * Безопасность:
 *   - Авторизация через JWT (первое сообщение join)
 *   - Auth timeout 10 сек — соединение без join закрывается
 *   - Throttle move: не чаще 20 раз/сек на пользователя
 *   - Sanitize: координаты ограничены [-1000, 1000]
 *   - Duplicate session: старое соединение вытесняется новым
 */

import { WebSocketServer, WebSocket } from 'ws';
import type { Server }                from 'node:http';
import jwt                            from 'jsonwebtoken';
import {
  upsertPlayer,
  updatePosition,
  addMessage,
  getRecentMessages,
  listUserPerks,
  getEffectiveOwnedPerks,
} from './db.js';

// ─── Типы ────────────────────────────────────────────────────────────────────

interface JwtPayload {
  user_id:  number;
  username: string;
}

export interface OnlinePlayer {
  ws:        WebSocket;
  userId:    number;
  username:  string;
  character: string;
  x:         number;
  y:         number;   // ← Y для синхронизации прыжков
  z:         number;
  /** Активные премиум-перки игрока (для рассылки другим клиентам) */
  perks:     string[];
}

/** Известные id перков — серверный whitelist, чтобы клиент не мог прислать любой текст */
const KNOWN_PERK_IDS = new Set<string>([
  'aurora_name',
  'cosmic_aura',
  'star_trail',
  'orbital_crystals',
  'titan_form',
]);

/** Только перки из whitelist и из купленных пользователем
 *  (для админ-аккаунтов из FREE_PERK_USER_IDS — считаются купленными все). */
function sanitizePerks(userId: number, requested: unknown): string[] {
  if (!Array.isArray(requested)) return [];
  const owned = new Set(getEffectiveOwnedPerks(userId));
  const out: string[] = [];
  for (const v of requested) {
    if (typeof v !== 'string') continue;
    if (!KNOWN_PERK_IDS.has(v)) continue;
    if (!owned.has(v)) continue;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

// ─── Состояние онлайна ────────────────────────────────────────────────────────
// userId → OnlinePlayer
const online = new Map<number, OnlinePlayer>();

// ─── Кинотеатр: единый серверный state ────────────────────────────────────────
//
// Только админ (CINEMA_ADMIN_ID) может его менять через сообщение
// cinema_control. Любое изменение броадкастится всем игрокам как
// cinema_state. Новые подключения получают актуальный state в welcome.
//
// Время вычисляется так:
//   currentSec = baseTime + (isPlaying ? (Date.now() - anchorAt) / 1000 : 0)
//
// На паузе: anchorAt замораживается, baseTime — место остановки.
// При seek/play: anchorAt = Date.now(), baseTime — новая позиция.
// При смене видео: baseTime=0, isPlaying=true, anchorAt=Date.now().
//
// АВТОЦИКЛ: раз в 10 сек сервер проверяет, не вышло ли воспроизведение за
// пределы фильма. Если да — сбрасывает на начало (baseTime=0) и броадкастит
// cinema_state всем игрокам. Это гарантирует бесконечный показ без
// вмешательства админа, как в настоящем кинотеатре.
//
// duration хранится прямо здесь, рядом с cinema-объектом. Когда админ меняет
// видео через set_video, он должен прислать и новую duration (поле опционально,
// default = 0 = без автоцикла).
const CINEMA_ADMIN_ID = 2046312266;

interface CinemaState {
  platform:  'youtube' | 'rutube';
  videoId:   string;
  isPlaying: boolean;
  /** Позиция в видео (сек) на момент anchorAt */
  baseTime:  number;
  /** Серверное Date.now() (мс) — точка отсчёта */
  anchorAt:  number;
  /**
   * Длительность фильма в секундах. 0 = автоцикл отключён.
   * Устанавливается вместе с videoId (действие set_video).
   * По умолчанию = длительность текущего стартового видео.
   */
  duration:  number;
  updatedBy: number;
  updatedAt: number;
}

/**
 * «Первому игроку приготовиться» — Rutube, 02:19:58 = 8398 секунд.
 * Если вы меняете видео через set_video, передавайте duration в команде.
 */
const CINEMA_DEFAULT_DURATION = 8398;

const cinema: CinemaState = {
  platform:  'rutube',
  videoId:   '9ebe29251a4dce3529a00384f77e9c49',
  isPlaying: true,
  baseTime:  0,
  anchorAt:  Date.now(),
  duration:  CINEMA_DEFAULT_DURATION,
  updatedBy: 0,
  updatedAt: Date.now(),
};

function cinemaStateMessage(): object {
  return { type: 'cinema_state', state: cinema };
}

// ─── Автоцикл ─────────────────────────────────────────────────────────────────
// Проверяем позицию каждые 10 секунд. Если фильм закончился — начинаем сначала
// и броадкастим новый state всем подключённым игрокам.
// Интервал живёт всё время жизни процесса (один экземпляр на весь сервер).
setInterval(() => {
  if (!cinema.isPlaying || cinema.duration <= 0) return;
  const now        = Date.now();
  const currentSec = cinema.baseTime + (now - cinema.anchorAt) / 1000;
  if (currentSec >= cinema.duration) {
    cinema.baseTime  = 0;
    cinema.anchorAt  = now;
    cinema.updatedBy = 0; // system
    cinema.updatedAt = now;
    broadcast(cinemaStateMessage());
    console.log(`[cinema] 🔄 автоцикл: фильм начался сначала (было ${currentSec.toFixed(0)}с)`);
  }
}, 10_000);

// ─── Move throttle ────────────────────────────────────────────────────────────
const MOVE_THROTTLE_MS = 50; // 20 updates/sec max
const lastMoveAt       = new Map<number, number>();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function send(ws: WebSocket, data: object): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

/** Broadcast всем кроме exclude */
function broadcast(data: object, excludeId?: number): void {
  const msg = JSON.stringify(data);
  for (const [id, p] of online) {
    if (id === excludeId) continue;
    if (p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(msg);
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// ─── Attach ───────────────────────────────────────────────────────────────────

/**
 * Навешивает WebSocket сервер на существующий http.Server.
 * Вызывать ПОСЛЕ `app.listen()`.
 */
export function attachWebSocket(server: Server, jwtSecret: string): void {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    let player:   OnlinePlayer | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    // ── Auth timeout: 10 секунд на первое сообщение join ─────────────────
    const authTimeout = setTimeout(() => {
      if (!player) {
        send(ws, { type: 'error', message: 'Auth timeout' });
        ws.close(4001, 'Auth timeout');
      }
    }, 10_000);

    // ── Входящие сообщения ────────────────────────────────────────────────
    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg['type'];

      // ──────────────────────────────────────────── JOIN ──────────────────
      if (type === 'join') {
        clearTimeout(authTimeout);

        // Верифицируем JWT
        let payload: JwtPayload;
        try {
          payload = jwt.verify(String(msg['token'] ?? ''), jwtSecret) as JwtPayload;
        } catch {
          send(ws, { type: 'error', message: 'Невалидный токен' });
          ws.close(4003, 'Invalid token');
          return;
        }

        const userId    = payload.user_id;
        // Приоритет ника: клиент → JWT → дефолт. Sanitize (длина, обрезка пробелов).
        const rawClientName = typeof msg['username'] === 'string' ? (msg['username'] as string) : '';
        const sanitizedClient = rawClientName.trim().slice(0, 32);
        const username  = sanitizedClient || payload.username || 'Игрок';
        const character = String(msg['character'] ?? 'pepe');

        // Вытесняем дублирующую сессию того же пользователя
        const existing = online.get(userId);
        if (existing) {
          send(existing.ws, { type: 'error', message: 'Открыта новая сессия' });
          existing.ws.close(4000, 'Duplicate session');
          online.delete(userId);
        }

        // Стартовый набор перков: либо то что клиент прислал (и реально владеет),
        // либо все купленные по умолчанию (чтобы старые клиенты «просто работали»).
        const ownedPerks = listUserPerks(userId);
        const requestedPerks = sanitizePerks(userId, msg['perks']);
        const initialPerks = requestedPerks.length > 0 ? requestedPerks : ownedPerks;

        // Регистрируем
        player = { ws, userId, username, character, x: 0, y: 1.2, z: 0, perks: initialPerks };
        online.set(userId, player);
        upsertPlayer(userId, username, character, 0, 0);

        // Welcome: текущий онлайн + последние сообщения чата + state кинотеатра + перки
        send(ws, {
          type: 'welcome',
          userId,
          players: [...online.values()]
            .filter(p => p.userId !== userId)
            .map(({ userId: uid, username: un, character: ch, x, y, z, perks }) =>
              ({ userId: uid, username: un, character: ch, x, y, z, perks }),
            ),
          recentMessages: getRecentMessages(30),
          cinema,
          cinemaAdminId: CINEMA_ADMIN_ID,
          ownedPerks,
        });

        // Оповещаем всех остальных
        broadcast({
          type:   'player_join',
          player: { userId, username, character, x: 0, y: 1.2, z: 0, perks: initialPerks },
        }, userId);

        console.log(`[ws] join  userId=${userId} character=${character} online=${online.size}`);

        // Ping каждые 25 сек (< стандартного timeout браузера 30 сек)
        pingTimer = setInterval(() => {
          send(ws, { type: 'ping' });
        }, 25_000);

        return;
      }

      // Все остальные типы — только для авторизованных
      if (!player) return;

      // ──────────────────────────────────────────── MOVE ──────────────────
      if (type === 'move') {
        const now  = Date.now();
        const last = lastMoveAt.get(player.userId) ?? 0;
        if (now - last < MOVE_THROTTLE_MS) return;
        lastMoveAt.set(player.userId, now);

        const x = clamp(Number(msg['x']) || 0, -1000, 1000);
        const y = clamp(Number(msg['y']) || 1.2, -10, 50);   // ← Y прыжка
        const z = clamp(Number(msg['z']) || 0, -1000, 1000);

        player.x = x;
        player.y = y;
        player.z = z;
        updatePosition(player.userId, x, z);

        broadcast(
          { type: 'player_move', userId: player.userId, x, y, z },
          player.userId,
        );
        return;
      }

      // ──────────────────────────────────────────── CHAT ──────────────────
      if (type === 'chat') {
        const text = String(msg['text'] ?? '').trim().slice(0, 200);
        if (!text) return;

        addMessage(player.userId, player.username, player.character, text);

        // Отправляем всем, включая отправителя (чтобы он увидел своё сообщение с сервера)
        broadcast({
          type:      'chat',
          userId:    player.userId,
          username:  player.username,
          character: player.character,
          text,
        });
        return;
      }

      // ───────────────────────────────────── CINEMA_CONTROL ──────────────
      // Только админ (CINEMA_ADMIN_ID) может управлять воспроизведением.
      // Все остальные клиенты получают broadcast cinema_state.
      if (type === 'cinema_control') {
        if (player.userId !== CINEMA_ADMIN_ID) {
          send(ws, { type: 'error', message: 'Только админ кинотеатра может управлять видео' });
          return;
        }

        const action = String(msg['action'] ?? '');
        const now    = Date.now();

        if (action === 'play') {
          // Возобновляем с текущей baseTime
          if (!cinema.isPlaying) {
            cinema.anchorAt = now;
          }
          cinema.isPlaying = true;
        }
        else if (action === 'pause') {
          if (cinema.isPlaying) {
            // Фиксируем текущую позицию
            cinema.baseTime  = cinema.baseTime + (now - cinema.anchorAt) / 1000;
            cinema.anchorAt  = now;
            cinema.isPlaying = false;
          }
        }
        else if (action === 'seek') {
          const sec = Number(msg['sec']);
          if (!isFinite(sec) || sec < 0) return;
          cinema.baseTime = sec;
          cinema.anchorAt = now;
        }
        else if (action === 'set_video') {
          const platform = msg['platform'] === 'youtube' ? 'youtube' : 'rutube';
          const videoId  = String(msg['videoId'] ?? '').trim();
          if (!videoId || videoId.length > 64) return;
          // duration опционально — если не передано, автоцикл отключается (0)
          const rawDur = Number(msg['duration']);
          const dur    = isFinite(rawDur) && rawDur > 0 ? Math.floor(rawDur) : 0;
          cinema.platform  = platform;
          cinema.videoId   = videoId;
          cinema.baseTime  = 0;
          cinema.anchorAt  = now;
          cinema.isPlaying = true;
          cinema.duration  = dur;
        }
        else {
          return;
        }

        cinema.updatedBy = player.userId;
        cinema.updatedAt = now;
        broadcast(cinemaStateMessage());
        console.log(`[cinema] ${action} by ${player.userId} → ${JSON.stringify(cinema)}`);
        return;
      }

      // ──────────────────────────────────────────── SET_PERKS ────────────
      // Игрок переключил активные перки в магазине / на подиуме.
      // Сервер фильтрует список по whitelist + по фактической покупке,
      // запоминает и рассылает всем остальным.
      if (type === 'set_perks') {
        const clean = sanitizePerks(player.userId, msg['perks']);
        player.perks = clean;
        broadcast({
          type:   'perks_update',
          userId: player.userId,
          perks:  clean,
        }, player.userId);
        return;
      }

      // ──────────────────────────────────────────── PONG ──────────────────
      if (type === 'pong') return;
    });

    // ── Отключение ───────────────────────────────────────────────────────
    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (pingTimer) clearInterval(pingTimer);

      if (player) {
        online.delete(player.userId);
        lastMoveAt.delete(player.userId);
        broadcast({ type: 'player_leave', userId: player.userId });
        console.log(`[ws] leave userId=${player.userId} online=${online.size}`);
      }
    });

    ws.on('error', (err) => {
      console.error('[ws] ошибка:', err.message);
    });
  });

  console.log('[ws] WebSocket сервер запущен на /ws');
}

/** Количество игроков онлайн (для /healthz) */
export function getOnlineCount(): number {
  return online.size;
}

/**
 * Рассылает системное сообщение в чат всем подключённым.
 * Используется HTTP-эндпоинтом /api/buy-perk для FOMO-эффекта,
 * когда кто-то купил премиум-перк.
 */
export function broadcastSystemChat(text: string): void {
  broadcast({
    type:      'chat',
    userId:    0,
    username:  '🎁 Магазин',
    character: 'system',
    text,
  });
}

/**
 * Принудительно обновляет список купленных перков у онлайн-игрока,
 * не дожидаясь его set_perks. Вызывается после успешной покупки.
 */
export function refreshPlayerPerksFromDb(userId: number): void {
  const p = online.get(userId);
  if (!p) return;
  // Авто-включаем только что купленный перк (объединяем с уже активными)
  const owned = new Set(listUserPerks(userId));
  const next  = [...new Set([...p.perks, ...owned])].filter(id => owned.has(id));
  p.perks = next;
  broadcast({ type: 'perks_update', userId, perks: next });
}
