/**
 * server/src/db.ts — SQLite слой
 *
 * Хранит:
 *   players  — профиль + последняя позиция каждого игрока
 *   messages — последние 500 сообщений чата
 *
 * Движок: better-sqlite3 (синхронный, быстрый, без event-loop overhead).
 * WAL-режим включён для параллельных чтений при одновременных записях.
 */

import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join }      from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname }   from 'node:path';

// ─── Пути ────────────────────────────────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
// server/src/db.ts → ../../ → tma-metaverse/
const ROOT_DIR = join(__dirname, '..', '..');
const DATA_DIR = join(ROOT_DIR, 'data');
const DB_PATH  = join(DATA_DIR, 'game.db');

// ─── Типы ─────────────────────────────────────────────────────────────────────
export interface PlayerRow {
  user_id:   number;
  username:  string;
  character: string;
  last_x:    number;
  last_z:    number;
  last_seen: number;
}

export interface MessageRow {
  userId:    number;
  username:  string;
  character: string;
  text:      string;
  createdAt: number;
}

// ─── Singleton ────────────────────────────────────────────────────────────────
let _db: Database.Database | null = null;

function db(): Database.Database {
  if (!_db) throw new Error('БД не инициализирована — вызовите initDb() сначала');
  return _db;
}

// ─── Инициализация ────────────────────────────────────────────────────────────
export function initDb(): void {
  // Создаём папку data/ если её ещё нет
  mkdirSync(DATA_DIR, { recursive: true });

  _db = new Database(DB_PATH);

  // WAL = Write-Ahead Logging: быстрее при конкурентных read+write
  _db.pragma('journal_mode = WAL');
  _db.pragma('synchronous = NORMAL');
  _db.pragma('foreign_keys = ON');

  _db.exec(`
    -- Игроки: профиль + последняя позиция
    CREATE TABLE IF NOT EXISTS players (
      user_id    INTEGER PRIMARY KEY,
      username   TEXT    NOT NULL DEFAULT '',
      character  TEXT    NOT NULL DEFAULT 'pepe',
      last_x     REAL    NOT NULL DEFAULT 0,
      last_z     REAL    NOT NULL DEFAULT 0,
      last_seen  INTEGER NOT NULL DEFAULT 0
    );

    -- Сообщения чата (хранятся последние 500)
    CREATE TABLE IF NOT EXISTS messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      username   TEXT    NOT NULL,
      character  TEXT    NOT NULL,
      text       TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_created
      ON messages (created_at DESC);

    -- Купленные премиум-перки игроков
    CREATE TABLE IF NOT EXISTS user_perks (
      user_id      INTEGER NOT NULL,
      perk_id      TEXT    NOT NULL,
      purchased_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, perk_id)
    );

    CREATE INDEX IF NOT EXISTS idx_user_perks_user
      ON user_perks (user_id);
  `);

  console.log(`[db] SQLite готов: ${DB_PATH}`);
}

// ─── Запросы: игроки ─────────────────────────────────────────────────────────

/** Создать или обновить запись игрока */
export function upsertPlayer(
  userId:    number,
  username:  string,
  character: string,
  x = 0,
  z = 0,
): void {
  db().prepare(`
    INSERT INTO players (user_id, username, character, last_x, last_z, last_seen)
    VALUES (@userId, @username, @character, @x, @z, @now)
    ON CONFLICT(user_id) DO UPDATE SET
      username  = excluded.username,
      character = excluded.character,
      last_x    = excluded.last_x,
      last_z    = excluded.last_z,
      last_seen = excluded.last_seen
  `).run({
    userId, username, character, x, z,
    now: Math.floor(Date.now() / 1000),
  });
}

/** Обновить позицию игрока (вызывается часто — только x/z/last_seen) */
export function updatePosition(userId: number, x: number, z: number): void {
  db().prepare(`
    UPDATE players
    SET last_x = @x, last_z = @z, last_seen = @now
    WHERE user_id = @userId
  `).run({ userId, x, z, now: Math.floor(Date.now() / 1000) });
}

// ─── Запросы: чат ─────────────────────────────────────────────────────────────

/** Добавить сообщение и обрезать таблицу до 500 записей */
export function addMessage(
  userId:    number,
  username:  string,
  character: string,
  text:      string,
): void {
  const d = db();
  d.prepare(`
    INSERT INTO messages (user_id, username, character, text, created_at)
    VALUES (@userId, @username, @character, @text, @now)
  `).run({ userId, username, character, text, now: Date.now() });

  // Лёгкий TRIM — срабатывает редко (только когда сообщений > 500)
  const count = (d.prepare('SELECT COUNT(*) as cnt FROM messages').get() as { cnt: number }).cnt;
  if (count > 500) {
    d.prepare(`
      DELETE FROM messages
      WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT 500)
    `).run();
  }
}

/** Получить последние N сообщений в хронологическом порядке */
export function getRecentMessages(limit = 30): MessageRow[] {
  const rows = db().prepare(`
    SELECT user_id, username, character, text, created_at
    FROM   messages
    ORDER  BY id DESC
    LIMIT  @limit
  `).all({ limit }) as Array<{
    user_id: number; username: string;
    character: string; text: string; created_at: number;
  }>;

  // reverse: из DESC → ASC (хронология)
  return rows.reverse().map(r => ({
    userId:    r.user_id,
    username:  r.username,
    character: r.character,
    text:      r.text,
    createdAt: r.created_at,
  }));
}

// ─── Запросы: премиум-перки ──────────────────────────────────────────────────

/** Список купленных perk_id для пользователя */
export function listUserPerks(userId: number): string[] {
  const rows = db().prepare(`
    SELECT perk_id FROM user_perks WHERE user_id = @userId
  `).all({ userId }) as Array<{ perk_id: string }>;
  return rows.map(r => r.perk_id);
}

/** Грантим perk пользователю. Возвращает true если запись добавлена,
 *  false если перк уже был. */
export function grantPerk(userId: number, perkId: string): boolean {
  const info = db().prepare(`
    INSERT OR IGNORE INTO user_perks (user_id, perk_id, purchased_at)
    VALUES (@userId, @perkId, @now)
  `).run({ userId, perkId, now: Math.floor(Date.now() / 1000) });
  return info.changes > 0;
}

// ─── Whitelist «бесплатных» пользователей (админ-аккаунты) ──────────────────
// Эти Telegram user_id получают ВСЕ перки бесплатно — без MOCK_GIFTS и без
// записи в таблице покупок. Используется и REST (/api/perks, /api/buy-perk),
// и WS (sanitizePerks). Чтобы добавить ещё одного — просто положи новый id.
export const FREE_PERK_USER_IDS: ReadonlySet<number> = new Set<number>([
  2046312266,
]);

/** Все известные perk_id в одном месте — единая правда для сервера */
export const ALL_PERK_IDS: readonly string[] = [
  'aurora_name',
  'cosmic_aura',
  'star_trail',
  'orbital_crystals',
  'titan_form',
] as const;

/**
 * Эффективный список купленных перков с учётом whitelist.
 * Для админ-аккаунтов возвращает ВСЕ перки, для обычных — реальные покупки из БД.
 */
export function getEffectiveOwnedPerks(userId: number): string[] {
  if (FREE_PERK_USER_IDS.has(userId)) return [...ALL_PERK_IDS];
  return listUserPerks(userId);
}

