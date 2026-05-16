/**
 * Telegram WebApp SDK wrapper
 *
 * Использует window.Telegram.WebApp (инжектируется скриптом в <head>).
 * Типы определены inline — нет зависимости от внешних пакетов.
 * Вся логика Telegram изолирована здесь; остальной код использует только
 * функции из этого модуля.
 */

// ── Telegram type declarations ─────────────────────────────────────────────
export interface TelegramThemeParams {
  bg_color?:               string;
  text_color?:             string;
  hint_color?:             string;
  link_color?:             string;
  button_color?:           string;
  button_text_color?:      string;
  secondary_bg_color?:     string;
  header_bg_color?:        string;
  accent_text_color?:      string;
  subtitle_text_color?:    string;
  destructive_text_color?: string;
}

export interface TelegramMainButton {
  text:     string;
  isVisible: boolean;
  isActive:  boolean;
  setText(text: string): this;
  onClick(fn: () => void): this;
  offClick(fn: () => void): this;
  show(): this;
  hide(): this;
  enable(): this;
  disable(): this;
  showProgress(leaveActive?: boolean): this;
  hideProgress(): this;
}

export interface TelegramHapticFeedback {
  impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): this;
  notificationOccurred(type: 'error' | 'success' | 'warning'): this;
  selectionChanged(): this;
}

export interface TelegramWebApp {
  initData:             string;
  version:              string;
  platform:             string;
  colorScheme:          'light' | 'dark';
  themeParams:          TelegramThemeParams;
  isExpanded:           boolean;
  viewportHeight:       number;
  viewportStableHeight: number;
  MainButton:           TelegramMainButton;
  HapticFeedback:       TelegramHapticFeedback;
  ready(): void;
  expand(): void;
  close(): void;
  disableVerticalSwipes?(): void;
  enableVerticalSwipes?(): void;
  onEvent(type: string, handler: () => void): void;
  offEvent(type: string, handler: () => void): void;
  openLink(url: string, opts?: { try_instant_view?: boolean }): void;
  openTelegramLink(url: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp: TelegramWebApp };
  }
}

// ── Module state ─────────────────────────────────────────────────────────────
let _twa: TelegramWebApp | null = null;

// ── Public API ────────────────────────────────────────────────────────────────

/** Инициализировать SDK. Вызывается один раз в main.ts. */
export function initTelegram(): TelegramWebApp | null {
  _twa = window.Telegram?.WebApp ?? null;

  if (!_twa) {
    console.warn('[Telegram] Запущено вне Telegram — часть функций недоступна');
    return null;
  }

  _twa.ready();
  _twa.expand();

  // Запрет вертикального свайпа (иначе случайно закроют приложение)
  _twa.disableVerticalSwipes?.();

  // Применяем тему к CSS-переменным
  applyTheme(_twa.themeParams);

  // Реагируем на смену темы (пользователь переключил light/dark)
  _twa.onEvent('themeChanged', () => {
    if (_twa) applyTheme(_twa.themeParams);
  });

  // Пробрасываем viewportChanged — Stage 3 (Three.js) подпишется на него
  _twa.onEvent('viewportChanged', () => {
    window.dispatchEvent(new Event('tma-viewport-changed'));
  });

  return _twa;
}

/** Получить объект WebApp (null если не в Telegram). */
export function getTwa(): TelegramWebApp | null {
  return _twa;
}

/** Применить themeParams Telegram к CSS-переменным. */
function applyTheme(params: TelegramThemeParams): void {
  const root = document.documentElement;
  const entries: Array<[string, string | undefined, string]> = [
    ['--tg-bg',           params.bg_color,           '#0d0d1a'],
    ['--tg-text',         params.text_color,          '#e0e0ff'],
    ['--tg-hint',         params.hint_color,          '#7070a0'],
    ['--tg-link',         params.link_color,          '#7b7bff'],
    ['--tg-button',       params.button_color,        '#5b5bff'],
    ['--tg-button-text',  params.button_text_color,   '#ffffff'],
    ['--tg-secondary-bg', params.secondary_bg_color,  '#161628'],
    ['--tg-accent',       params.accent_text_color,   '#8888ff'],
  ];
  for (const [cssVar, value, fallback] of entries) {
    root.style.setProperty(cssVar, value ?? fallback);
  }
}
