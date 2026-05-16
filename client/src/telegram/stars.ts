/**
 * telegram/stars.ts — Интеграция Telegram Stars Invoice API
 *
 * Согласно ТЗ §4:
 *   "По клику инициируется вызов Invoice API через @telegram-apps/sdk."
 *   "Реализовать проверку параметра initData.user.is_premium.
 *    Если значение true — автоматически разблокировать Premium-скин."
 *
 * Стандартный флоу покупки:
 *   1. Фронт запрашивает у бэкенда invoice-ссылку POST /api/create-invoice
 *   2. Открываем Telegram Invoice через window.Telegram.WebApp.openInvoice()
 *   3. Ждём callback (paid / cancelled / failed)
 *   4. При успехе — обновляем список купленных персонажей
 *
 * В dev-режиме (без бэкенда) используется mock-режим с prompt() подтверждением.
 */

import { getTwa } from './init';

// ── Типы ─────────────────────────────────────────────────────────────────────

export type InvoiceStatus = 'paid' | 'cancelled' | 'failed' | 'pending';

// Расширяем тип TelegramWebApp для openInvoice (не всегда типизирован в SDK)
interface TwaWithInvoice {
  openInvoice(url: string, callback: (status: InvoiceStatus) => void): void;
  initDataUnsafe?: {
    user?: {
      is_premium?: boolean;
      id?: number;
      username?: string;
      first_name?: string;
    };
  };
}

// ── Проверка Telegram Premium ─────────────────────────────────────────────────

/**
 * Возвращает true если у текущего пользователя есть Telegram Premium.
 * Используется для автоматической разблокировки Premium-скина.
 */
export function isTelegramPremium(): boolean {
  const twa = getTwa() as unknown as TwaWithInvoice | null;
  return twa?.initDataUnsafe?.user?.is_premium === true;
}

// ── Invoice API ───────────────────────────────────────────────────────────────

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

/**
 * Создаёт счёт на сервере и открывает Telegram Invoice.
 *
 * @param characterId  ID персонажа для покупки
 * @param priceStars   Цена в Telegram Stars
 * @returns            Promise<boolean> — true если оплата прошла успешно
 */
export async function openStarsInvoice(
  characterId: string,
  priceStars:  number,
): Promise<boolean> {
  const twa = getTwa() as unknown as TwaWithInvoice | null;

  if (!twa) {
    console.warn('[Stars] Telegram WebApp недоступен');
    // Dev-заглушка для браузера
    return window.confirm(`[DEV] Симуляция покупки "${characterId}" за ${priceStars} Stars. Купить?`);
  }

  // ── 1. Запрос invoice-ссылки у бэкенда ───────────────────────────────────
  let invoiceUrl: string;

  try {
    const res = await fetch(`${API_BASE}/api/create-invoice`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ characterId, priceStars }),
    });

    if (!res.ok) {
      throw new Error(`Server error: ${res.status}`);
    }

    const data = await res.json() as { invoiceUrl?: string; url?: string };
    invoiceUrl  = data.invoiceUrl ?? data.url ?? '';

    if (!invoiceUrl) {
      throw new Error('Invoice URL не получен');
    }
  } catch (err) {
    console.error('[Stars] Ошибка создания инвойса:', err);
    throw err;
  }

  // ── 2. Открываем Telegram Invoice и ждём результат ───────────────────────
  return new Promise<boolean>((resolve) => {
    twa.openInvoice(invoiceUrl, (status: InvoiceStatus) => {
      console.log(`[Stars] Invoice status: ${status}`);
      resolve(status === 'paid');
    });
  });
}

/**
 * Проверить список купленных персонажей через бэкенд.
 * Вызывается при входе на экран Подиума.
 */
export async function fetchOwnedCharacters(token: string): Promise<string[]> {
  if (!token) return [];

  try {
    const res = await fetch(`${API_BASE}/api/owned-characters`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = await res.json() as { characters?: string[] };
    return data.characters ?? [];
  } catch {
    return [];
  }
}
