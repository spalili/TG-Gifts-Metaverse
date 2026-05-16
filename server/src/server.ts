/**
 * TMA Metaverse — Backend Server v3
 *
 * Stack : Node.js 20+ | TypeScript | Express 4 | ws | better-sqlite3
 * Auth  : HMAC-SHA256 (Telegram initData) → JWT HS256
 *         Ed25519 ton_proof → JWT HS256  (TON wallet)
 * Cache : In-memory Map (TTL 5 мин)
 * DB    : SQLite (players + messages)
 * WS    : WebSocket мультиплеер на /ws
 * Log   : pino + pino-pretty
 */

import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import nacl from 'tweetnacl';
import pino from 'pino';
import { config as loadEnv } from 'dotenv';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  initDb,
  listUserPerks,
  grantPerk,
  getEffectiveOwnedPerks,
  FREE_PERK_USER_IDS,
} from './db.js';
import {
  attachWebSocket,
  getOnlineCount,
  broadcastSystemChat,
  refreshPlayerPerksFromDb,
} from './ws.js';

// ─── Paths ───────────────────────────────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
// server/src/server.ts → ../../ → tma-metaverse/
const ROOT_DIR = join(__dirname, '..', '..');

// ─── Load .env from project root ─────────────────────────────────────────────
loadEnv({ path: join(ROOT_DIR, '.env') });

// ─── Env schema (zod) ────────────────────────────────────────────────────────
const EnvSchema = z.object({
  PORT:              z.coerce.number().default(3001),
  BOT_TOKEN:         z.string().transform(s => s.trim()).optional(),
  JWT_SECRET:        z.string().trim().min(16, 'JWT_SECRET слишком короткий — минимум 16 символов'),
  MOCK_GIFTS:        z.string().transform(v => v === 'true').default('false'),
  MOCK_USER_ID:      z.coerce.number().default(999_999_999),
  MOCK_GIFTS_PRESET: z.string().default(''),
  GAME_GIFTS_JSON:   z.string().default('[]'),
  CORS_ORIGIN:       z.string().default('http://localhost:5173'),
  LOG_LEVEL:         z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('debug'),
});

const envResult = EnvSchema.safeParse(process.env);
if (!envResult.success) {
  console.error('❌  Ошибка .env:\n', envResult.error.format());
  process.exit(1);
}
const ENV = envResult.data;

// ─── Logger (pino) ───────────────────────────────────────────────────────────
const logger = pino({
  level: ENV.LOG_LEVEL,
  transport: {
    target: 'pino-pretty',
    options: {
      colorize:      true,
      translateTime: 'SYS:HH:MM:ss',
      ignore:        'pid,hostname',
    },
  },
});

// ─── Types ───────────────────────────────────────────────────────────────────
type Character = 'pepe' | 'mishka' | 'redo' | 'lobster';
// ALL_CHARACTERS — только Telegram-подарочные персонажи (lobster входит через TON)
const ALL_CHARACTERS: Character[] = ['pepe', 'mishka', 'redo'];

interface GiftCount {
  character: Character;
  count:     number;
}

interface JwtPayload {
  user_id:  number;
  username: string;
  /** true для wallet-авторизаций — user_id дериватив адреса, не Telegram ID */
  isWallet?: boolean;
}

// ─── Lobster NFT Collection ───────────────────────────────────────────────────
// Адрес коллекции NFT лобстеров на блокчейне TON
const LOBSTER_COLLECTION = '0:bd7e11e928abad09b7e0f6bf56dca5bf2ffa4c3236405bc1ded41aa9abea61c1';

// ─── Game Gift Mapping (GAME_GIFTS_JSON) ─────────────────────────────────────
const GameGiftEntrySchema = z.object({
  telegram_gift_id: z.string(),
  character:        z.enum(['pepe', 'mishka', 'redo']),
});
type GameGiftEntry = z.infer<typeof GameGiftEntrySchema>;

let GAME_GIFTS: GameGiftEntry[] = [];
try {
  GAME_GIFTS = z.array(GameGiftEntrySchema).parse(JSON.parse(ENV.GAME_GIFTS_JSON));
  logger.info({ count: GAME_GIFTS.length }, 'Game gift mapping загружен');
} catch {
  logger.warn('GAME_GIFTS_JSON не задан или некорректен — в production фильтрация не будет работать');
}

// ─── In-memory gift cache (5-min TTL) ────────────────────────────────────────
interface CacheEntry {
  gifts:    GiftCount[];
  cachedAt: number;
}

const giftCache = new Map<number, CacheEntry>();
const CACHE_TTL = 300; // 5 минут

function getCachedGifts(userId: number): GiftCount[] | null {
  const entry = giftCache.get(userId);
  if (!entry) return null;
  if (Math.floor(Date.now() / 1000) - entry.cachedAt > CACHE_TTL) {
    giftCache.delete(userId);
    return null;
  }
  return entry.gifts;
}

function setCachedGifts(userId: number, gifts: GiftCount[]): void {
  giftCache.set(userId, { gifts, cachedAt: Math.floor(Date.now() / 1000) });
}

// ─── TON Wallet: ton_proof verification ──────────────────────────────────────
/**
 * Верифицирует подпись ton_proof согласно спецификации TonConnect v2.
 *
 * Алгоритм:
 *   message  = "ton-proof-item-v2/\n" || wc(Int32BE,4) || addrHash(32 bytes)
 *              || domainLen(UInt32LE,4) || domain || ts(Int64LE,8) || payload
 *   fullMsg  = 0xFF 0xFF || "ton-connect" || sha256(message)
 *   verified = ed25519_verify(pubKey, sha256(fullMsg), signature)
 */
interface TonProofRequest {
  address:   string; // raw TON address: "workchain:hexHash64"
  publicKey: string; // hex, 32 bytes
  proof: {
    timestamp: number;
    domain:    { lengthBytes: number; value: string };
    signature: string; // base64
    payload:   string;
  };
}

function verifyTonProof(req: TonProofRequest): boolean {
  try {
    // Срок действия: ±15 минут
    const age = Math.floor(Date.now() / 1000) - req.proof.timestamp;
    if (age > 900 || age < -60) {
      logger.warn({ age }, 'ton_proof: timestamp устарел или из будущего');
      return false;
    }

    const colonIdx  = req.address.indexOf(':');
    const workchain = parseInt(req.address.slice(0, colonIdx), 10);
    const hashHex   = req.address.slice(colonIdx + 1);

    // workchain: Int32 big-endian (4 bytes)
    const wcBuf = Buffer.allocUnsafe(4);
    wcBuf.writeInt32BE(workchain);

    const addrBuf = Buffer.from(hashHex, 'hex'); // 32 bytes

    // domain: length UInt32LE (4 bytes) + UTF-8 bytes
    const domainBuf    = Buffer.from(req.proof.domain.value, 'utf8');
    const domainLenBuf = Buffer.allocUnsafe(4);
    domainLenBuf.writeUInt32LE(domainBuf.length);

    // timestamp: Int64 little-endian (8 bytes)
    const tsBuf = Buffer.allocUnsafe(8);
    tsBuf.writeBigInt64LE(BigInt(req.proof.timestamp));

    const payloadBuf = Buffer.from(req.proof.payload, 'utf8');

    // Спецификация TonConnect v2: префикс БЕЗ \n
    // https://github.com/ton-connect/sdk (ton-proof-item.ts)
    const message = Buffer.concat([
      Buffer.from('ton-proof-item-v2/'),   // ← без \n, это ключевое
      wcBuf,
      addrBuf,
      domainLenBuf,
      domainBuf,
      tsBuf,
      payloadBuf,
    ]);

    const msgHash = createHash('sha256').update(message).digest();

    const fullMsg = Buffer.concat([
      Buffer.from([0xff, 0xff]),
      Buffer.from('ton-connect'),
      msgHash,
    ]);

    const fullHash = createHash('sha256').update(fullMsg).digest();

    const sig    = Buffer.from(req.proof.signature, 'base64');
    const pubKey = Buffer.from(req.publicKey, 'hex');

    logger.debug({
      address:   req.address,
      domain:    req.proof.domain.value,
      timestamp: req.proof.timestamp,
      sigLen:    sig.length,
      pubKeyLen: pubKey.length,
      msgLen:    message.length,
    }, 'ton_proof: параметры верификации');

    const result = nacl.sign.detached.verify(
      new Uint8Array(fullHash),
      new Uint8Array(sig),
      new Uint8Array(pubKey),
    );

    if (!result) {
      logger.warn({
        domain:    req.proof.domain.value,
        payload:   req.proof.payload,
        sigBase64: req.proof.signature.slice(0, 20) + '…',
      }, 'ton_proof: Ed25519 verify вернул false');
    }

    return result;
  } catch (err) {
    logger.error({ err }, 'ton_proof: исключение при верификации');
    return false;
  }
}

// ─── TON Wallet: NFT ownership check (TONApi) ────────────────────────────────
/**
 * Проверяет, есть ли у кошелька хотя бы один NFT из коллекции лобстеров.
 * Использует публичный API tonapi.io (без ключа, rate limit ~1 req/s).
 */
async function hasLobsterNFT(rawAddress: string): Promise<boolean> {
  const url =
    `https://tonapi.io/v2/accounts/${encodeURIComponent(rawAddress)}/nfts` +
    `?collection=${encodeURIComponent(LOBSTER_COLLECTION)}&limit=1&offset=0`;

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal:  AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`TONApi error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json() as { nft_items?: unknown[] };
  return Array.isArray(data.nft_items) && data.nft_items.length > 0;
}

// ─── Telegram initData validation ────────────────────────────────────────────
type ValidOk  = { valid: true;  user_id: number; username: string };
type ValidErr = { valid: false; error: string; status: 400 | 401 | 403 };
type ValidationResult = ValidOk | ValidErr;

function validateInitData(initData: string, botToken: string): ValidationResult {
  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash');

  if (!receivedHash) {
    return { valid: false, error: 'Поле hash отсутствует в initData', status: 403 };
  }

  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret   = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString).digest('hex');

  try {
    const expBuf = Buffer.from(expected,     'hex');
    const recBuf = Buffer.from(receivedHash, 'hex');
    if (expBuf.length !== recBuf.length || !timingSafeEqual(expBuf, recBuf)) {
      return { valid: false, error: 'HMAC-подпись не совпала', status: 403 };
    }
  } catch {
    return { valid: false, error: 'Ошибка при сравнении подписи', status: 403 };
  }

  const authDate = parseInt(params.get('auth_date') ?? '0', 10);
  const age      = Math.floor(Date.now() / 1000) - authDate;
  if (age > 3600) {
    return {
      valid:  false,
      error:  `initData устарел (возраст ${age}с, лимит 3600с)`,
      status: 401,
    };
  }

  let userObj: { id?: number; username?: string } | null = null;
  try {
    userObj = JSON.parse(params.get('user') ?? 'null');
  } catch {
    return { valid: false, error: 'Не удалось распарсить поле user', status: 403 };
  }

  if (!userObj?.id) {
    return { valid: false, error: 'user_id не найден в initData', status: 403 };
  }

  return {
    valid:    true,
    user_id:  userObj.id,
    username: userObj.username ?? '',
  };
}

// ─── Telegram API: getUserGifts (Bot API 9.3+) ───────────────────────────────
interface TgRegularGift { type: 'regular'; gift: { id: string } }
interface TgUniqueGift  { type: 'unique';  gift: { base_name: string; name: string } }
type TgOwnedGift = TgRegularGift | TgUniqueGift;

interface TgGetUserGiftsResponse {
  ok:           boolean;
  result?:      { total_count: number; gifts: TgOwnedGift[] };
  description?: string;
}

async function fetchTelegramGifts(userId: number, botToken: string): Promise<GiftCount[]> {
  const url = `https://api.telegram.org/bot${botToken}/getUserGifts`;

  let data: TgGetUserGiftsResponse;
  try {
    const res = await fetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ user_id: userId }),
      signal:  AbortSignal.timeout(8_000),
    });
    data = (await res.json()) as TgGetUserGiftsResponse;
  } catch (err) {
    throw new Error(`Сетевая ошибка getUserGifts: ${(err as Error).message}`);
  }

  if (!data.ok) {
    throw new Error(`Telegram API: ${data.description ?? 'unknown error'}`);
  }

  logger.debug({ rawGifts: data.result?.gifts }, 'Сырой ответ getUserGifts');

  const counts: Record<string, number> = { pepe: 0, mishka: 0, redo: 0 };

  for (const item of data.result?.gifts ?? []) {
    const giftId =
      item.type === 'regular' ? item.gift.id :
      item.type === 'unique'  ? item.gift.base_name :
      '';

    for (const mapping of GAME_GIFTS) {
      if (giftId === mapping.telegram_gift_id) {
        counts[mapping.character] = (counts[mapping.character] ?? 0) + 1;
      }
    }
  }

  return ALL_CHARACTERS.map(c => ({ character: c, count: counts[c] ?? 0 }));
}

// ─── Mock gifts ───────────────────────────────────────────────────────────────
function buildMockGifts(): GiftCount[] {
  const counts: Record<string, number> = { pepe: 0, mishka: 0, redo: 0 };

  for (const entry of ENV.MOCK_GIFTS_PRESET.split(',')) {
    const [type, rawCount] = entry.trim().split(':');
    const count = parseInt(rawCount ?? '0', 10);
    if (type && !isNaN(count)) {
      counts[type] = count;
    }
  }

  return ALL_CHARACTERS.map(c => ({ character: c, count: counts[c] ?? 0 }));
}

// ─── JWT helpers ──────────────────────────────────────────────────────────────
function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, ENV.JWT_SECRET, { algorithm: 'HS256', expiresIn: '24h' });
}

function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, ENV.JWT_SECRET) as JwtPayload;
}

// ─── Middleware: JWT guard ────────────────────────────────────────────────────
function requireJwt(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Токен авторизации отсутствует' });
    return;
  }
  try {
    (req as Request & { jwtPayload?: JwtPayload }).jwtPayload = verifyToken(auth.slice(7));
    next();
  } catch {
    res.status(401).json({ error: 'Невалидный или истёкший JWT' });
  }
}

// ─── Express App ──────────────────────────────────────────────────────────────
const app = express();

app.set('trust proxy', 1);

app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy:     false,
}));

app.use(cors({
  origin(origin, cb) {
    const allowed = new Set([
      'http://localhost:5173',
      'http://localhost:3000',
      'http://127.0.0.1:5173',
      ENV.CORS_ORIGIN,
    ]);
    // TonConnect wallet origins — кошельки делают preflight с этих доменов
    // Проверяем только если origin определён (server-to-server запросы могут не иметь Origin)
    const isTonWallet = !!origin && (
      origin === 'https://walletbot.me'          ||  // Wallet in Telegram
      origin.endsWith('.walletbot.me')            ||
      origin === 'https://app.tonkeeper.com'      ||
      origin.endsWith('.tonkeeper.com')           ||
      origin === 'https://tonhub.com'             ||
      origin.endsWith('.tonhub.com')              ||
      origin === 'https://app.wallet.tg'          ||
      origin.endsWith('.wallet.tg')
    );

    if (
      !origin ||
      allowed.has(origin) ||
      isTonWallet ||
      origin.endsWith('.ngrok-free.app') ||
      origin.endsWith('.trycloudflare.com') ||
      origin.endsWith('.amvera.io')
    ) {
      cb(null, true);
    } else {
      logger.warn({ origin }, 'CORS: заблокирован origin');
      cb(new Error(`CORS: origin ${origin} не разрешён`));
    }
  },
  credentials: true,
}));

// Rate limiter: 30 req/min на IP
const authLimiter = rateLimit({
  windowMs:        60_000,
  max:             30,
  message:         { error: 'Слишком много запросов. Повторите через минуту.' },
  standardHeaders: true,
  legacyHeaders:   false,
});

app.use(express.json({ limit: '10kb' }));

// ─── Zod schema: POST /api/auth ───────────────────────────────────────────────
const AuthBodySchema = z.object({
  initData: z.string(),
});

// ─── Zod schema: POST /api/wallet-auth ───────────────────────────────────────
const WalletAuthBodySchema = z.object({
  address:       z.string().regex(/^-?\d+:[0-9a-fA-F]{64}$/, 'Неверный формат адреса TON'),
  publicKey:     z.string().regex(/^[0-9a-fA-F]{64}$/, 'Неверный формат публичного ключа'),
  stateInit:     z.string(),
  proof: z.object({
    timestamp: z.number().int().positive(),
    domain:    z.object({ lengthBytes: z.number().int(), value: z.string() }),
    signature: z.string(),
    payload:   z.string(),
  }),
  /** Действующий Telegram JWT — если передан, ID и ник берутся из него */
  telegramToken: z.string().optional(),
});

// ─── ROUTE: GET /healthz ──────────────────────────────────────────────────────
app.get('/healthz', (_req: Request, res: Response) => {
  res.json({
    status:    'ok',
    mode:      ENV.MOCK_GIFTS ? 'mock' : 'real',
    uptime:    `${Math.floor(process.uptime())}s`,
    timestamp: new Date().toISOString(),
    cacheSize: giftCache.size,
    online:    getOnlineCount(),
  });
});

// ─── ROUTE: GET /api/time ─────────────────────────────────────────────────────
// Кинотеатр под открытым небом: клиент делает ОДИН запрос при инициализации
// и при возврате игрока в зону экрана (не чаще раз в 3с, throttle на клиенте).
//
// Ответ: { ts: number } — Unix timestamp в мс (Date.now() на сервере Amvera).
// Клиент вычисляет: offset = ts + RTT/2 − clientNow
//                   targetSec = (clientNow + offset) / 1000 % DURATION_SECONDS
// Это гарантирует, что ВСЕ игроки видят ОДИНАКОВЫЙ кадр,
// независимо от часов их смартфонов.
//
// Rate-limiting наследуется от общего limiter'а.
// Никакого состояния, никакого WebSocket — pure stateless endpoint.
app.get('/api/time', (_req: Request, res: Response) => {
  res.json({ ts: Date.now() });
});

// ─── ROUTE: POST /api/auth ────────────────────────────────────────────────────
app.post('/api/auth', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const reqLog = logger.child({ route: 'POST /api/auth' });
  reqLog.info('Входящий запрос авторизации');

  const bodyParse = AuthBodySchema.safeParse(req.body);
  if (!bodyParse.success) {
    reqLog.warn({ issues: bodyParse.error.issues }, 'Невалидное тело запроса');
    res.status(400).json({
      error:   'Поле initData обязательно',
      details: bodyParse.error.issues,
    });
    return;
  }

  const { initData } = bodyParse.data;
  reqLog.debug(
    { initDataLen: initData.length, initDataPreview: initData.slice(0, 60) },
    'initData получен',
  );

  if (!initData) {
    reqLog.warn('initData пустой — приложение открыто не как Mini App (нет t.me-ссылки)');
    res.status(403).json({
      error: 'initData пуст. Откройте приложение через официальную ссылку Mini App в Telegram.',
    });
    return;
  }

  let userId:   number;
  let username: string;

  if (ENV.MOCK_GIFTS) {
    // В mock-режиме пробуем извлечь реальный userId из initData (без проверки подписи HMAC).
    // Это позволяет различать несколько Telegram-аккаунтов при тестировании с одного устройства.
    // Без этого все аккаунты получают одинаковый MOCK_USER_ID → WS-сервер выбивает
    // первого игрока как «дублирующую сессию» и онлайн всегда показывает 1.
    let mockExtracted = false;
    try {
      const params  = new URLSearchParams(initData);
      const userRaw = params.get('user');
      const userObj = userRaw
        ? (JSON.parse(userRaw) as { id?: number; username?: string })
        : null;
      if (userObj?.id) {
        userId   = userObj.id;
        username = userObj.username ?? `mock_${userObj.id}`;
        mockExtracted = true;
      }
    } catch { /* ignore — упадём в fallback ниже */ }

    if (!mockExtracted) {
      userId   = ENV.MOCK_USER_ID;
      username = 'mock_user';
    }
    reqLog.debug({ userId, mockExtracted }, '🧪 Mock-режим');
  } else {
    if (!ENV.BOT_TOKEN) {
      reqLog.error('BOT_TOKEN не задан в .env');
      res.status(500).json({ error: 'Сервер не настроен: отсутствует BOT_TOKEN' });
      return;
    }

    const vr = validateInitData(initData, ENV.BOT_TOKEN);
    if (!vr.valid) {
      reqLog.warn({
        reason:          vr.error,
        initDataLen:     initData.length,
        initDataPreview: initData.slice(0, 80),
        botTokenLen:     ENV.BOT_TOKEN.length,
        botTokenStart:   ENV.BOT_TOKEN.slice(0, 10),
      }, 'Валидация initData провалена');
      res.status(vr.status).json({ error: vr.error });
      return;
    }

    userId   = vr.user_id;
    username = vr.username;
  }

  reqLog.info({ userId, username }, '✅ Пользователь идентифицирован');

  let gifts: GiftCount[];

  if (ENV.MOCK_GIFTS) {
    gifts = buildMockGifts();
    reqLog.debug({ gifts }, 'Mock-подарки');
  } else {
    const cached = getCachedGifts(userId);
    if (cached) {
      gifts = cached;
      reqLog.debug({ userId }, 'Подарки из in-memory кэша');
    } else {
      try {
        gifts = await fetchTelegramGifts(userId, ENV.BOT_TOKEN!);
        setCachedGifts(userId, gifts);
        reqLog.info({ userId, gifts }, 'Подарки получены от Telegram API и закэшированы');
      } catch (err) {
        reqLog.warn({ err }, 'Не удалось получить подарки — возвращаем пустой массив');
        gifts = ALL_CHARACTERS.map(c => ({ character: c, count: 0 }));
      }
    }
  }

  const token = signToken({ user_id: userId, username });
  res.json({ token, user_id: userId, username, gifts });
});

// ─── ROUTE: GET /api/me ───────────────────────────────────────────────────────
app.get('/api/me', requireJwt, async (req: Request, res: Response): Promise<void> => {
  const { user_id, username, isWallet } =
    (req as Request & { jwtPayload: JwtPayload }).jwtPayload;

  const reqLog = logger.child({ route: 'GET /api/me', userId: user_id });

  let gifts: GiftCount[];

  if (ENV.MOCK_GIFTS || isWallet) {
    // Wallet-пользователи имеют дериватив-ID — Telegram API их не знает,
    // поэтому возвращаем пустые подарки без обращения к Telegram.
    gifts = isWallet
      ? ALL_CHARACTERS.map(c => ({ character: c, count: 0 }))
      : buildMockGifts();
  } else {
    const cached = getCachedGifts(user_id);
    if (cached) {
      gifts = cached;
    } else {
      try {
        gifts = await fetchTelegramGifts(user_id, ENV.BOT_TOKEN!);
        setCachedGifts(user_id, gifts);
      } catch (err) {
        reqLog.warn({ err }, 'Ошибка при обновлении подарков');
        gifts = ALL_CHARACTERS.map(c => ({ character: c, count: 0 }));
      }
    }
  }

  res.json({ user_id, username, gifts });
});

// ─── ROUTE: POST /api/wallet-auth ────────────────────────────────────────────
/**
 * Вход через TON-кошелёк.
 * Верифицирует ton_proof — NFT не требуется.
 * ID и ник берутся из Telegram JWT (если передан), иначе из адреса кошелька.
 */
app.post('/api/wallet-auth', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const reqLog = logger.child({ route: 'POST /api/wallet-auth' });
  reqLog.info('Входящий запрос wallet-auth');

  const bodyParse = WalletAuthBodySchema.safeParse(req.body);
  if (!bodyParse.success) {
    reqLog.warn({ issues: bodyParse.error.issues }, 'Невалидное тело wallet-auth');
    res.status(400).json({ error: 'Невалидный запрос', details: bodyParse.error.issues });
    return;
  }

  const { address, publicKey, proof, telegramToken } = bodyParse.data;

  // ── Верифицируем ton_proof (только подпись, NFT не проверяем) ─────────────
  if (!ENV.MOCK_GIFTS) {
    const valid = verifyTonProof({ address, publicKey, proof });
    if (!valid) {
      reqLog.warn({ address }, 'ton_proof невалиден');
      res.status(403).json({ error: 'Невалидная подпись ton_proof. Подключите кошелёк заново.' });
      return;
    }
    reqLog.info({ address }, 'ton_proof верифицирован');
  } else {
    reqLog.debug({ address }, 'Mock: верификация ton_proof пропущена');
  }

  // ── ID и ник: берём из Telegram JWT (если передан), иначе деривируем из адреса ──
  let userId: number;
  let username: string;

  if (telegramToken) {
    try {
      const tgPayload = verifyToken(telegramToken);
      userId   = tgPayload.user_id;
      username = tgPayload.username;
      reqLog.info({ userId, username }, 'Идентификация по Telegram JWT');
    } catch {
      // Токен истёк или недействителен — деривируем из адреса
      const colonIdx = address.indexOf(':');
      userId   = parseInt(createHash('sha256').update(address).digest('hex').slice(0, 8), 16);
      username = `wallet_${address.slice(colonIdx + 1, colonIdx + 9)}`;
      reqLog.warn({ address }, 'telegramToken невалиден — fallback на wallet ID');
    }
  } else {
    const colonIdx = address.indexOf(':');
    userId   = parseInt(createHash('sha256').update(address).digest('hex').slice(0, 8), 16);
    username = `wallet_${address.slice(colonIdx + 1, colonIdx + 9)}`;
    reqLog.debug({ address }, 'telegramToken не передан — используется wallet ID');
  }

  const gifts: GiftCount[] = [
    { character: 'lobster', count: 1 },
    { character: 'pepe',    count: 0 },
    { character: 'mishka',  count: 0 },
    { character: 'redo',    count: 0 },
  ];

  const token = signToken({ user_id: userId, username, isWallet: true });
  reqLog.info({ userId, address }, 'Кошелёк верифицирован, JWT выдан');
  res.json({ token, user_id: userId, username, gifts });
});

// ─── ROUTE: GET /api/perks ───────────────────────────────────────────────────
// Возвращает список perk_id, которые игрок уже купил.
// Для админ-аккаунтов из FREE_PERK_USER_IDS возвращает все перки бесплатно.
app.get('/api/perks', requireJwt, (req: Request, res: Response): void => {
  const { user_id } = (req as Request & { jwtPayload: JwtPayload }).jwtPayload;
  res.json({ owned: getEffectiveOwnedPerks(user_id) });
});

// ─── ROUTE: POST /api/buy-perk ───────────────────────────────────────────────
// Покупка премиум-перка.
//
// MOCK_GIFTS=true   → моментально выдаём перк (для разработки и тестов).
// MOCK_GIFTS=false  → возвращаем 501. Для production нужно подключить
//                     Telegram Stars Invoice через Bot API
//                     (createInvoiceLink + successful_payment webhook),
//                     которые вызовут grantPerk() на сервере.
const KNOWN_PERK_IDS = new Set<string>([
  'aurora_name',
  'cosmic_aura',
  'star_trail',
  'orbital_crystals',
  'titan_form',
]);

const BuyPerkSchema = z.object({
  perkId: z.string().refine(v => KNOWN_PERK_IDS.has(v), 'Неизвестный perk_id'),
});

app.post('/api/buy-perk', requireJwt, authLimiter, (req: Request, res: Response): void => {
  const { user_id, username } = (req as Request & { jwtPayload: JwtPayload }).jwtPayload;
  const reqLog = logger.child({ route: 'POST /api/buy-perk', userId: user_id });

  const parsed = BuyPerkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Невалидный запрос', details: parsed.error.issues });
    return;
  }

  const { perkId } = parsed.data;
  const isFreeUser = FREE_PERK_USER_IDS.has(user_id);

  // Гейт «реальной оплаты» работает только для обычных пользователей.
  // Админы из FREE_PERK_USER_IDS всегда получают перк бесплатно — даже
  // при MOCK_GIFTS=false.
  if (!ENV.MOCK_GIFTS && !isFreeUser) {
    reqLog.warn({ perkId }, 'Real Stars Invoice ещё не подключён');
    res.status(501).json({
      error: 'Real Stars Invoice пока не реализован. Включите MOCK_GIFTS=true для теста.',
    });
    return;
  }

  // Выдаём перк (для админ-аккаунта и так будет в getEffectiveOwnedPerks,
  // но пишем в БД чтобы FOMO-чат сработал ровно один раз).
  const justAdded = grantPerk(user_id, perkId);
  reqLog.info({ perkId, justAdded, isFreeUser }, 'Перк выдан');

  // Обновляем рантайм-онлайн состояние, если игрок подключён к WS
  refreshPlayerPerksFromDb(user_id);

  // FOMO в чат: только если перк РЕАЛЬНО только что добавлен.
  // Для админа FOMO не шлём — он и так всё имеет, чтобы не спамить.
  if (justAdded && !isFreeUser) {
    const PERK_LABELS: Record<string, string> = {
      aurora_name:      '👑 Аврора-корону',
      cosmic_aura:      '🌌 Космическую ауру',
      star_trail:       '✨ Звёздный шлейф',
      orbital_crystals: '💠 Орбитальные кристаллы',
      titan_form:       '🗿 Форму титана',
    };
    broadcastSystemChat(`🎉 ${username} разблокировал ${PERK_LABELS[perkId] ?? perkId}!`);
  }

  res.json({ ok: true, perkId, owned: getEffectiveOwnedPerks(user_id) });
});

// ─── Static files + SPA fallback ─────────────────────────────────────────────
const distPath = join(ROOT_DIR, 'client', 'dist');
app.use(express.static(distPath));

app.get('*', (_req: Request, res: Response, next: NextFunction) => {
  res.sendFile(join(distPath, 'index.html'), err => { if (err) next(); });
});

// ─── 404 ──────────────────────────────────────────────────────────────────────
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Маршрут не найден' });
});

// ─── Global error handler ─────────────────────────────────────────────────────
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Необработанная ошибка Express');
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

// ─── Start ────────────────────────────────────────────────────────────────────

// 1. Инициализируем БД (создаёт файл + схему если нет)
initDb();

// 2. Запускаем HTTP-сервер
const httpServer = app.listen(ENV.PORT, () => {
  logger.info(
    {
      port:         ENV.PORT,
      mode:         ENV.MOCK_GIFTS ? 'MOCK 🧪' : 'REAL 🌐',
      mockUserId:   ENV.MOCK_GIFTS ? ENV.MOCK_USER_ID      : undefined,
      mockGifts:    ENV.MOCK_GIFTS ? ENV.MOCK_GIFTS_PRESET : undefined,
      gameMappings: GAME_GIFTS.length,
    },
    'TMA Metaverse Server запущен',
  );
  logger.info(`   /healthz         -> GET  http://localhost:${ENV.PORT}/healthz`);
  logger.info(`   /api/auth        -> POST http://localhost:${ENV.PORT}/api/auth`);
  logger.info(`   /api/me          -> GET  http://localhost:${ENV.PORT}/api/me`);
  logger.info(`   /api/wallet-auth -> POST http://localhost:${ENV.PORT}/api/wallet-auth`);
  logger.info(`   /ws              -> WSS  ws://localhost:${ENV.PORT}/ws`);
});

// 3. Навешиваем WebSocket сервер на тот же HTTP-порт
attachWebSocket(httpServer, ENV.JWT_SECRET);
