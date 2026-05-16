/**
 * game/chat.ts — Внутриигровой чат метавселенной
 *
 * Дизайн: полупрозрачная панель с backdrop-blur, скользит из верха экрана.
 * Цветные ники, аватар-эмодзи персонажа, системные сообщения курсивом.
 * Демо-NPC пишут сообщения через несколько секунд после входа.
 *
 * Готов к подключению WebSocket для мультиплеера (Этап 5):
 *   chat.addMessage({ username, character, text, type: 'npc' })
 */
import type { Character } from '../api/auth';
import { hapticImpact, hapticSelection } from '../ui/haptic';
import { chatState } from './chat-state';

// ─── Types ───────────────────────────────────────────────────────────────────
interface MsgOpts {
  username:  string;
  character: Character | 'system';
  text:      string;
  type:      'user' | 'system' | 'npc';
}

// ─── Constants ────────────────────────────────────────────────────────────────
const NICK_COLORS = [
  '#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff',
  '#c77dff', '#ff9f1c', '#2ec4b6', '#f72585',
];

const CHAR_EMOJI: Record<string, string> = {
  pepe:    '🐸',
  mishka:  '🐻',
  redo:    '🔄',
  system:  '🌍',
};

// Демо NPC-сообщения — имитируют живой чат
const NPC_SCRIPT: Array<{
  username:  string;
  character: Character;
  text:      string;
  delay:     number;
}> = [
  { username: 'Mishka_Pro',   character: 'mishka', text: 'Всем привет! 🐻',                      delay: 4000  },
  { username: 'PepeKing',     character: 'pepe',   text: 'Кто новенький?',                       delay: 8500  },
  { username: 'Redo_Master',  character: 'redo',   text: 'Добро пожаловать в метамир! 🌍',        delay: 13000 },
  { username: 'Mishka_Pro',   character: 'mishka', text: 'Используй джойстик слева чтобы ходить', delay: 18000 },
  { username: 'PepeKing',     character: 'pepe',   text: 'Классный персонаж! 👍',                 delay: 25000 },
  { username: 'Redo_Master',  character: 'redo',   text: 'Скоро добавят новые локации 👀',        delay: 40000 },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────
function nickColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffffffff;
  return NICK_COLORS[Math.abs(h) % NICK_COLORS.length]!;
}

function fmtTime(d: Date): string {
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── GameChat class ───────────────────────────────────────────────────────────
export class GameChat {
  private panel:     HTMLElement;
  private msgList:   HTMLElement;
  private input:     HTMLInputElement;
  private toggleBtn: HTMLElement;
  private badge:     HTMLElement;
  private sendBtn:   HTMLElement;

  private isOpen   = false;
  private unread   = 0;
  private timers:  ReturnType<typeof setTimeout>[] = [];

  /** Сохранённая ссылка на обработчик visualViewport — для корректного removeEventListener */
  private readonly _onViewportResize = (): void => this.onViewportResize();

  /** Колбэк для CSS2D баббла над персонажем игрока (устанавливается снаружи) */
  public onBubble: ((text: string) => void) | null = null;

  /** Callback для отправки через WebSocket (устанавливается снаружи) */
  private _wsSend: ((text: string) => void) | null = null;

  constructor(
    private readonly appEl:     HTMLElement,
    private readonly username:  string,
    private readonly character: Character,
  ) {
    // ── Toggle button (top-left) ──────────────────────────────────────────────
    this.toggleBtn = document.createElement('button');
    this.toggleBtn.id        = 'chat-toggle';
    this.toggleBtn.className = 'chat-toggle-btn';
    this.toggleBtn.setAttribute('aria-label', 'Открыть чат');
    this.toggleBtn.innerHTML = `
      <svg class="chat-icon" width="18" height="18" viewBox="0 0 24 24" fill="none">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span class="chat-toggle-label">Чат</span>
      <span class="chat-badge hidden" id="chat-badge"></span>
    `;
    this.badge = this.toggleBtn.querySelector('#chat-badge')!;

    // ── Chat panel ────────────────────────────────────────────────────────────
    this.panel = document.createElement('div');
    this.panel.id        = 'chat-panel';
    this.panel.className = 'chat-panel';
    this.panel.innerHTML = `
      <div class="chat-header">
        <div class="chat-header-left">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" style="opacity:.7">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span class="chat-header-title">Чат метавселенной</span>
          <span class="chat-online-dot"></span>
          <span class="chat-online-count" id="chat-online-count">1 онлайн</span>
        </div>
        <button class="chat-close-btn" id="chat-close">✕</button>
      </div>
      <div class="chat-messages" id="chat-messages"></div>
      <div class="chat-input-row">
        <span class="chat-my-emoji">${CHAR_EMOJI[character] ?? '👾'}</span>
        <input
          id="chat-input"
          class="chat-input"
          type="text"
          maxlength="200"
          placeholder="Написать сообщение…"
          autocomplete="off"
          enterkeyhint="send"
        />
        <button class="chat-send-btn" id="chat-send">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M22 2L11 13" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
            <path d="M22 2L15 22L11 13L2 9L22 2Z" stroke="currentColor" stroke-width="2.2"
                  stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>
    `;

    this.msgList = this.panel.querySelector('#chat-messages')!;
    this.input   = this.panel.querySelector<HTMLInputElement>('#chat-input')!;
    this.sendBtn = this.panel.querySelector('#chat-send')!;

    // ── Mount ─────────────────────────────────────────────────────────────────
    appEl.appendChild(this.toggleBtn);
    appEl.appendChild(this.panel);

    // ── Events ────────────────────────────────────────────────────────────────
    this.toggleBtn.addEventListener('click', () => this.toggle());
    this.panel.querySelector('#chat-close')!.addEventListener('click', () => this.close());
    this.sendBtn.addEventListener('click', () => this.sendMessage());

    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.sendMessage(); }
    });

    // Не пробрасываем pointer-события в джойстик
    this.panel.addEventListener('pointerdown',  e => e.stopPropagation());
    this.input.addEventListener('pointerdown',  e => e.stopPropagation());
    this.sendBtn.addEventListener('pointerdown', e => e.stopPropagation());

    // ── isChatting flag — блокируем управление при фокусе на инпуте ──────────
    this.input.addEventListener('focus', () => {
      chatState.isChatting = true;
      hapticImpact('light');
    });
    this.input.addEventListener('blur', () => {
      chatState.isChatting = false;
    });

    // Keyboard visibility — сдвигаем панель + скрываем джойстик
    if (typeof window !== 'undefined' && 'visualViewport' in window) {
      window.visualViewport?.addEventListener('resize', this._onViewportResize);
    }

    // ── Welcome ───────────────────────────────────────────────────────────────
    const emoji = CHAR_EMOJI[character] ?? '👾';
    this.addSystem(`${emoji} Вы вошли как <b>${esc(username)}</b>`);
    this.addSystem('Джойстик слева — управление персонажем 🕹');

    // ── NPC demo ──────────────────────────────────────────────────────────────
    for (const npc of NPC_SCRIPT) {
      const t = setTimeout(() => this.addMessage({
        username:  npc.username,
        character: npc.character,
        text:      npc.text,
        type:      'npc',
      }), npc.delay);
      this.timers.push(t);
    }
  }

  // ── Public API ────────────────────────────────────────────────────────────────

  toggle(): void {
    this.isOpen ? this.close() : this.open();
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.panel.classList.add('open');
    this.toggleBtn.classList.add('active');
    this.unread = 0;
    this.badge.classList.add('hidden');
    hapticImpact('light');
    requestAnimationFrame(() => this.scrollBottom());
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.panel.classList.remove('open');
    this.toggleBtn.classList.remove('active');
    hapticImpact('light');
    this.input.blur();
  }

  /** Добавить сообщение (используется для мультиплеера через WebSocket) */
  addMessage(opts: MsgOpts): void {
    const el = document.createElement('div');

    if (opts.type === 'system') {
      el.className = 'chat-msg chat-msg-system';
      el.innerHTML = `<span>${opts.text}</span>`;
    } else {
      const isMe  = opts.type === 'user';
      const emoji = CHAR_EMOJI[opts.character] ?? '👾';
      const color = isMe ? 'var(--tg-accent)' : nickColor(opts.username);

      el.className = `chat-msg chat-msg-bubble${isMe ? ' chat-msg-me' : ''}`;
      el.innerHTML = `
        <span class="msg-avatar">${emoji}</span>
        <div class="msg-bubble">
          <span class="msg-nick" style="color:${color}">${esc(opts.username)}</span>
          <span class="msg-text">${esc(opts.text)}</span>
        </div>
        <span class="msg-time">${fmtTime(new Date())}</span>
      `;
    }

    this.msgList.appendChild(el);

    // Держим не более 120 сообщений
    while (this.msgList.children.length > 120) {
      this.msgList.removeChild(this.msgList.firstChild!);
    }

    if (this.isOpen) {
      this.scrollBottom();
    } else if (opts.type !== 'system') {
      this.unread = Math.min(this.unread + 1, 99);
      this.badge.textContent = String(this.unread);
      this.badge.classList.remove('hidden');
      hapticSelection();
    }
  }

  addSystem(html: string): void {
    this.addMessage({ username: 'system', character: 'system', text: html, type: 'system' });
  }

  /** Обновляет счётчик реального онлайна в шапке чата */
  updateOnlineCount(count: number): void {
    const el = this.panel.querySelector<HTMLElement>('#chat-online-count');
    if (el) el.textContent = `${count} онлайн`;
    // Также обновляем кнопку-тогл если чат закрыт
    const toggleOnline = this.toggleBtn.querySelector<HTMLElement>('.chat-online-mini');
    if (toggleOnline) toggleOnline.textContent = `${count}`;
  }

  /**
   * Подключает callback для отправки чата через WebSocket.
   * После установки NPC-демо-скрипт отключается.
   */
  setWsSend(fn: (text: string) => void): void {
    this._wsSend = fn;
    this.disableNpcDemo();
  }

  /** Отменяет таймеры демо-NPC (когда подключился реальный мультиплеер) */
  disableNpcDemo(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.panel.remove();
    this.toggleBtn.remove();
    if ('visualViewport' in window) {
      window.visualViewport?.removeEventListener('resize', this._onViewportResize);
    }
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private sendMessage(): void {
    const text = this.input.value.trim();
    if (!text) return;
    this.input.value = '';
    hapticImpact('medium');

    // Показываем локально сразу (оптимистичный UI)
    this.addMessage({
      username:  this.username,
      character: this.character,
      text,
      type:      'user',
    });

    // CSS2D баббл над головой персонажа
    this.onBubble?.(text);

    // Отправляем через WebSocket если подключён
    this._wsSend?.(text);
  }

  private scrollBottom(): void {
    this.msgList.scrollTop = this.msgList.scrollHeight;
  }

  /**
   * Сдвигаем панель вверх когда появляется мобильная клавиатура.
   * Согласно ТЗ §3: джойстик скрывается (display: none) при поднятии клавиатуры.
   *
   * Важно: порог 150px устойчиво отличает клавиатуру от поворота экрана,
   * в котором visualViewport.height и window.innerHeight меняются вместе.
   */
  private onViewportResize(): void {
    const vv = window.visualViewport;
    if (!vv) return;

    const offset = window.innerHeight - vv.height - vv.offsetTop;
    const keyboardOpen = offset > 150;

    // Сдвиг панели только при открытом чате
    if (this.isOpen) {
      this.panel.style.bottom = keyboardOpen ? `${offset}px` : '';
    } else {
      this.panel.style.bottom = '';
    }

    // Скрываем джойстик ТОЛЬКО при реальной клавиатуре, не при повороте
    const appEl = document.getElementById('app');
    if (appEl) {
      if (keyboardOpen) appEl.classList.add('keyboard-shown');
      else              appEl.classList.remove('keyboard-shown');
    }
  }
}
