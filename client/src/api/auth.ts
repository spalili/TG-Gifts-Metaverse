/**
 * API client — /api/auth и /api/me
 * JWT сохраняется в sessionStorage (живёт только в рамках вкладки).
 * Wallet-сессия сохраняется в localStorage (переживает перезапуск).
 */

/**
 * 6 3D-персонажей (GLB-модели в /public/models/character/)
 * 'suit' — доступен ВСЕМ по умолчанию (только Telegram ID).
 * Остальные 5 — доступны после подключения TON кошелька.
 */
export type GLBCharacter =
  | 'suit'           // Suit_Male-v1.glb  ← дефолт, без кошелька
  | 'blue_soldier'   // BlueSoldier_Female-v1.glb
  | 'kimono'         // Kimono_Male-v1.glb
  | 'ninja'          // Ninja_Male_Hair-v2.glb
  | 'viking'         // VikingHelmet-v3.glb
  | 'wizard';        // Wizard-v4.glb

/** Полный тип персонажа: старые спрайты + 6 GLB */
export type Character = 'pepe' | 'mishka' | 'redo' | GLBCharacter;

/** Является ли персонаж 3D GLB-моделью */
export function isGLBCharacter(c: Character): c is GLBCharacter {
  return (
    c === 'suit'         ||
    c === 'blue_soldier' ||
    c === 'kimono'       ||
    c === 'ninja'        ||
    c === 'viking'       ||
    c === 'wizard'
  );
}

export interface GiftCount {
  character: Character;
  count:     number;
}

export interface AuthResult {
  token:    string;
  user_id:  number;
  username: string;
  gifts:    GiftCount[];
}

// Vite proxy: /api → localhost:3001  (vite.config.ts)
// В prod на Amvera: относительный путь тоже работает.
const API_BASE   = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
const JWT_KEY    = 'tma_jwt';
const WALLET_KEY = 'tma_wallet_v1'; // localStorage — переживает перезапуск

// ── Wallet session (localStorage) ────────────────────────────────────────────

export interface WalletSession {
  token:    string;
  user_id:  number;
  username: string;
}

export function saveWalletSession(data: WalletSession): void {
  try { localStorage.setItem(WALLET_KEY, JSON.stringify(data)); } catch { /* ignore */ }
}

export function loadWalletSession(): WalletSession | null {
  try {
    const raw = localStorage.getItem(WALLET_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as WalletSession;
  } catch { return null; }
}

export function clearWalletSession(): void {
  try { localStorage.removeItem(WALLET_KEY); } catch { /* ignore */ }
}

/**
 * Проверяет произвольный токен через GET /api/me.
 * Бросает ошибку если токен недействителен.
 */
export async function validateToken(token: string): Promise<AuthResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new AuthError('NETWORK_ERROR', 'Нет соединения с сервером.');
  }
  if (!res.ok) throw new AuthError('SESSION_EXPIRED', 'Сессия кошелька устарела.');
  return res.json() as Promise<AuthResult>;
}

export function getStoredToken(): string | null {
  return sessionStorage.getItem(JWT_KEY);
}

/** POST /api/auth — валидирует initData, возвращает JWT + список подарков */
export async function authenticate(initData: string): Promise<AuthResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/auth`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ initData }),
    });
  } catch {
    throw new AuthError('NETWORK_ERROR', 'Нет соединения с сервером. Проверьте интернет.');
  }

  const data = (await res.json()) as AuthResult & { error?: string };

  if (!res.ok) {
    if (res.status === 401) throw new AuthError('SESSION_EXPIRED', 'Сессия устарела. Перезапустите приложение.');
    if (res.status === 403) throw new AuthError('AUTH_FAILED',     'Ошибка проверки подписи Telegram.');
    throw new AuthError('SERVER_ERROR', data.error ?? `Ошибка сервера (HTTP ${res.status})`);
  }

  sessionStorage.setItem(JWT_KEY, data.token);
  return data;
}

/** GET /api/me — проверяет JWT, возвращает свежие подарки */
export async function fetchMe(): Promise<AuthResult> {
  const token = getStoredToken();
  if (!token) throw new AuthError('NO_TOKEN', 'JWT не найден. Авторизуйтесь заново.');

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new AuthError('NETWORK_ERROR', 'Нет соединения с сервером.');
  }

  const data = (await res.json()) as AuthResult & { error?: string };
  if (!res.ok) throw new AuthError('SESSION_EXPIRED', data.error ?? 'Токен недействителен.');
  return data;
}

/** POST /api/wallet-auth — проверяет ton_proof, возвращает JWT */
export async function walletAuth(proof: import('../telegram/tonconnect').WalletProof): Promise<AuthResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/wallet-auth`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(proof),
    });
  } catch {
    throw new AuthError('NETWORK_ERROR', 'Нет соединения с сервером.');
  }

  const data = (await res.json()) as AuthResult & { error?: string };

  if (!res.ok) {
    if (res.status === 403) throw new AuthError('AUTH_FAILED', data.error ?? 'Ошибка проверки кошелька.');
    throw new AuthError('SERVER_ERROR', data.error ?? `Ошибка сервера (HTTP ${res.status})`);
  }

  sessionStorage.setItem(JWT_KEY, data.token);
  // Также сохраняем wallet-сессию в localStorage для автовосстановления
  saveWalletSession({ token: data.token, user_id: data.user_id, username: data.username });
  return data;
}

// ─── Premium Perks ───────────────────────────────────────────────────────────

/** GET /api/perks — список купленных perk_id текущего пользователя */
export async function fetchOwnedPerks(token: string): Promise<string[]> {
  if (!token) return [];
  try {
    const res = await fetch(`${API_BASE}/api/perks`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = await res.json() as { owned?: string[] };
    return data.owned ?? [];
  } catch {
    return [];
  }
}

/**
 * POST /api/buy-perk — покупка премиум-перка.
 * В MOCK_GIFTS режиме сервер моментально грантует перк.
 * Возвращает обновлённый список купленных или бросает ошибку.
 */
export async function buyPerk(token: string, perkId: string): Promise<string[]> {
  const res = await fetch(`${API_BASE}/api/buy-perk`, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      Authorization:   `Bearer ${token}`,
    },
    body: JSON.stringify({ perkId }),
  });
  const data = await res.json() as { owned?: string[]; error?: string };
  if (!res.ok) throw new Error(data.error ?? `Ошибка сервера (HTTP ${res.status})`);
  return data.owned ?? [];
}

/** Ключи localStorage для хранения АКТИВНЫХ перков игрока (по user_id) */
const ACTIVE_PERKS_KEY = (userId: number): string => `tma_perks_active_${userId}`;

/** Загрузить выбранные игроком активные перки (из localStorage) */
export function loadActivePerks(userId: number): string[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(ACTIVE_PERKS_KEY(userId));
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

/** Сохранить выбранные игроком активные перки */
export function saveActivePerks(userId: number, perks: string[]): void {
  if (!userId) return;
  try {
    localStorage.setItem(ACTIVE_PERKS_KEY(userId), JSON.stringify(perks));
  } catch {
    /* ignore */
  }
}

/** Ошибки авторизации с типизированным кодом */
export class AuthError extends Error {
  constructor(
    public readonly code:
      | 'SESSION_EXPIRED'
      | 'AUTH_FAILED'
      | 'NETWORK_ERROR'
      | 'SERVER_ERROR'
      | 'NO_TOKEN',
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}
