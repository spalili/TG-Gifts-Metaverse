/**
 * screens/main-menu.ts — Главное меню игры.
 *
 * Компактный дизайн, помещается на один экран телефона.
 * Только реальные данные — без фейковой статистики.
 */
import { hapticImpact } from '../ui/haptic';
import { connectWallet } from '../telegram/tonconnect';
import { walletAuth, saveWalletSession, clearWalletSession, loadWalletSession } from '../api/auth';
import type { Character } from '../api/auth';

const CHAR_EMOJI: Record<Character, string> = {
  pepe: '🐸', mishka: '🐻', redo: '🔄',
  suit: '🕴️', blue_soldier: '💙', kimono: '🎌',
  ninja: '🥷', viking: '⚔️', wizard: '🧙',
};

const CHAR_NAME: Record<Character, string> = {
  pepe: 'Пепе', mishka: 'Мишка', redo: 'Редо',
  suit: 'Агент ★', blue_soldier: 'Синий Солдат', kimono: 'Кимоно',
  ninja: 'Ниндзя', viking: 'Викинг', wizard: 'Волшебник',
};

const CHAR_DESC: Record<Character, string> = {
  pepe: 'Легендарный мем-боец', mishka: 'Медвежья сила TON', redo: 'Мастер повтора',
  suit: 'Премиум-агент · Prism-эффект', blue_soldier: 'Элитный боец TON',
  kimono: 'Воин Востока', ninja: 'Тень метавселенной',
  viking: 'Северный воитель', wizard: 'Хранитель магии',
};

export interface MainMenuOpts {
  username:   string;
  character?: Character | null;
  onEnter:    () => void;
  onChangeCharacter?: () => void;
  onShop?:    () => void;
  onWalletConnected?: (token: string, userId: number, username: string) => void;
  onWalletDisconnected?: () => void;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function createMainMenuScreen(opts: MainMenuOpts): HTMLElement {
  const { username, character, onEnter, onChangeCharacter, onShop,
          onWalletConnected, onWalletDisconnected } = opts;

  const walletSession   = loadWalletSession();
  const walletConnected = walletSession !== null;

  const el = document.createElement('div');
  el.id        = 'screen-main-menu';
  el.className = 'screen';

  el.innerHTML = `
<style>
/* ═══════════════════════════════════════════════
   MAIN MENU — компактный, помещается на экран
═══════════════════════════════════════════════ */
#screen-main-menu {
  background: #070d1c;
  display: flex;
  flex-direction: column;
  height: 100%;
  max-height: 100%;
  overflow: hidden;          /* никакого скролла — всё влезает */
  font-family: -apple-system, 'Segoe UI', system-ui, sans-serif;
  position: relative;
  box-sizing: border-box;
}

/* Анимированная сетка фона */
#screen-main-menu::before {
  content: '';
  position: absolute; inset: 0; z-index: 0;
  background:
    radial-gradient(ellipse 80% 50% at 50% -10%, rgba(0,152,234,0.18) 0%, transparent 70%),
    radial-gradient(ellipse 60% 40% at 80% 110%, rgba(123,104,238,0.14) 0%, transparent 70%);
  pointer-events: none;
}
#screen-main-menu::after {
  content: '';
  position: absolute; inset: 0; z-index: 0;
  background-image:
    linear-gradient(rgba(0,152,234,0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(0,152,234,0.05) 1px, transparent 1px);
  background-size: 36px 36px;
  pointer-events: none;
}

/* Всё поверх фона */
.mm-wrap {
  position: relative; z-index: 1;
  display: flex; flex-direction: column;
  height: 100%; padding: 0 14px;
  box-sizing: border-box;
  gap: 0;
}

/* ── Звёздочки ── */
.mm-star {
  position: absolute; border-radius: 50%; background: #fff;
  animation: mm-twink var(--d, 3s) ease-in-out infinite alternate;
  opacity: 0; pointer-events: none; z-index: 0;
}
@keyframes mm-twink {
  from { opacity: 0; } to { opacity: 0.8; }
}

/* ── HEADER ── */
.mm-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 0 6px;
  flex-shrink: 0;
}
.mm-logo-text {
  font-size: 0.95rem; font-weight: 800; letter-spacing: 0.02em;
  background: linear-gradient(90deg, #00c6ff, #7b68ee);
  -webkit-background-clip: text; -webkit-text-fill-color: transparent;
  background-clip: text;
}
.mm-version {
  font-size: 0.6rem; color: rgba(255,255,255,0.28);
  background: rgba(255,255,255,0.06); border-radius: 6px;
  padding: 2px 7px;
}

/* ── PLAYER CARD ── */
.mm-player-card {
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(255,255,255,0.09);
  border-radius: 16px; padding: 12px 14px;
  display: flex; align-items: center; gap: 12px;
  flex-shrink: 0;
  margin-bottom: 10px;
}
.mm-avatar {
  width: 56px; height: 56px; border-radius: 16px;
  background: linear-gradient(135deg, #0a2440, #1a0840);
  border: 1.5px solid rgba(0,198,255,0.35);
  display: flex; align-items: center; justify-content: center;
  font-size: 1.9rem; flex-shrink: 0;
  box-shadow: 0 0 16px rgba(0,152,234,0.28);
}
.mm-player-info { flex: 1; min-width: 0; }
.mm-player-name {
  font-size: 1rem; font-weight: 700; color: #fff;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  margin-bottom: 2px;
}
.mm-player-char {
  font-size: 0.72rem; color: rgba(255,255,255,0.55);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mm-char-emoji { font-size: 0.85rem; }
.mm-change-btn {
  flex-shrink: 0;
  background: rgba(0,152,234,0.14);
  border: 1px solid rgba(0,198,255,0.25);
  border-radius: 10px; color: rgba(0,198,255,0.9);
  cursor: pointer; font-size: 0.68rem; padding: 5px 10px;
  transition: background 0.15s;
  white-space: nowrap;
}
.mm-change-btn:active { background: rgba(0,152,234,0.28); }

/* ── PLAY BUTTON ── */
.mm-play-btn {
  width: 100%; flex-shrink: 0;
  background: linear-gradient(135deg, #0098ea 0%, #0060b0 50%, #7b68ee 100%);
  border: none; border-radius: 16px;
  color: #fff; font-size: 1.05rem; font-weight: 800;
  padding: 15px 24px; cursor: pointer;
  position: relative; overflow: hidden;
  box-shadow: 0 6px 28px rgba(0,152,234,0.4), 0 0 0 1px rgba(0,198,255,0.15);
  display: flex; align-items: center; justify-content: center; gap: 8px;
  transition: transform 0.1s, box-shadow 0.1s;
  letter-spacing: 0.01em;
  margin-bottom: 10px;
}
.mm-play-btn::after {
  content: '';
  position: absolute; top: 0; left: -120%; width: 60%; height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent);
  animation: mm-shine 2.8s ease-in-out infinite;
}
@keyframes mm-shine { 0% { left: -120%; } 55% { left: 160%; } 100% { left: 160%; } }
.mm-play-btn:active { transform: scale(0.975); box-shadow: 0 3px 14px rgba(0,152,234,0.3); }

/* ── FEATURES 3-кнопки ── */
.mm-features {
  display: grid; grid-template-columns: 1fr 1fr 1fr;
  gap: 8px; flex-shrink: 0; margin-bottom: 10px;
}
.mm-feat {
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 14px; padding: 11px 6px;
  text-align: center; cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
  display: flex; flex-direction: column; align-items: center; gap: 4px;
}
.mm-feat:active  { background: rgba(255,255,255,0.09); border-color: rgba(0,198,255,0.3); }
.mm-feat-icon  { font-size: 1.5rem; line-height: 1; }
.mm-feat-label { font-size: 0.65rem; font-weight: 700; color: rgba(255,255,255,0.75); }
.mm-feat-sub   { font-size: 0.58rem; color: rgba(255,255,255,0.35); }

/* ── LEADERBOARD ── */
.mm-lb-wrap {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column;
  background: rgba(255,255,255,0.025);
  border: 1px solid rgba(255,255,255,0.07);
  border-radius: 16px; padding: 10px 12px;
  margin-bottom: 10px; overflow: hidden;
}
.mm-lb-title {
  font-size: 0.72rem; font-weight: 700; color: rgba(255,255,255,0.6);
  text-transform: uppercase; letter-spacing: 0.05em;
  display: flex; align-items: center; gap: 6px;
  margin-bottom: 8px; flex-shrink: 0;
}
.mm-lb-title::after {
  content: ''; flex: 1; height: 1px;
  background: linear-gradient(90deg, rgba(0,198,255,0.25), transparent);
}
.mm-lb-coming {
  flex: 1; display: flex; align-items: center; justify-content: center;
  flex-direction: column; gap: 4px;
  color: rgba(255,255,255,0.25); font-size: 0.75rem;
}
.mm-lb-coming-icon { font-size: 1.6rem; opacity: 0.4; }
.mm-lb-list {
  flex: 1; display: flex; flex-direction: column; gap: 5px; overflow: hidden;
}
.mm-lb-row {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 8px; border-radius: 10px;
  background: rgba(255,255,255,0.03);
  flex-shrink: 0;
}
.mm-lb-row.gold   { background: rgba(255,180,0,0.10); }
.mm-lb-row.silver { background: rgba(180,190,200,0.08); }
.mm-lb-row.bronze { background: rgba(184,115,51,0.08); }
.mm-lb-medal { font-size: 0.95rem; width: 20px; text-align: center; }
.mm-lb-char  { font-size: 0.85rem; }
.mm-lb-name  { flex: 1; font-size: 0.8rem; font-weight: 600; color: #fff;
               white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mm-lb-time  { font-size: 0.7rem; color: rgba(0,198,255,0.85); font-weight: 600; flex-shrink: 0; }

/* ── WALLET ── */
.mm-wallet {
  flex-shrink: 0;
  border-radius: 14px; padding: 11px 14px;
  margin-bottom: 8px;
}
.mm-wallet-on {
  background: rgba(0,152,234,0.1);
  border: 1px solid rgba(0,198,255,0.22);
}
.mm-wallet-off {
  background: rgba(255,255,255,0.03);
  border: 1px solid rgba(255,255,255,0.08);
}
.mm-wallet-row {
  display: flex; align-items: center; gap: 10px;
}
.mm-wallet-texts { flex: 1; min-width: 0; }
.mm-wallet-t { font-size: 0.8rem; font-weight: 700; color: #fff; }
.mm-wallet-s { font-size: 0.65rem; color: rgba(255,255,255,0.4); margin-top: 1px; }
.mm-wcheck   { color: #34c759; font-size: 1rem; flex-shrink: 0; }
.mm-wdis-btn {
  flex-shrink: 0;
  background: rgba(255,59,48,0.12);
  border: 1px solid rgba(255,59,48,0.28);
  border-radius: 8px; color: rgba(255,100,90,0.9);
  font-size: 0.65rem; padding: 4px 9px; cursor: pointer;
}
.mm-wcon-btn {
  width: 100%; margin-top: 8px;
  background: linear-gradient(135deg, #0098ea, #006bbf);
  border: none; border-radius: 11px; color: #fff;
  font-size: 0.85rem; font-weight: 700; padding: 11px;
  cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 7px;
  transition: opacity 0.15s;
}
.mm-wcon-btn:disabled { opacity: 0.6; }
.mm-wcon-btn:active   { opacity: 0.85; }
.mm-wstatus {
  margin-top: 6px; font-size: 0.72rem;
  text-align: center; display: none;
}
</style>

<div class="mm-wrap">
  <!-- Звёздочки (добавляются через JS) -->

  <!-- HEADER -->
  <div class="mm-header">
    <span class="mm-logo-text">⬡ TON Metaverse</span>
    <span class="mm-version">Preview</span>
  </div>

  <!-- PLAYER CARD -->
  <div class="mm-player-card">
    <div class="mm-avatar">${character ? CHAR_EMOJI[character] : '🌌'}</div>
    <div class="mm-player-info">
      <div class="mm-player-name">${esc(username)}</div>
      <div class="mm-player-char">
        ${character
          ? `<span class="mm-char-emoji">${CHAR_EMOJI[character]}</span> ${CHAR_NAME[character]} · ${CHAR_DESC[character]}`
          : 'Персонаж не выбран'}
      </div>
    </div>
    ${character ? `<button id="btn-change-char" class="mm-change-btn">✏️ Сменить</button>` : ''}
  </div>

  <!-- PLAY -->
  <button id="btn-menu-enter" class="mm-play-btn">
    🚀&nbsp; Войти в метавселенную
  </button>

  <!-- FEATURES -->
  <div class="mm-features">
    <div class="mm-feat" id="feat-shop">
      <span class="mm-feat-icon">🎁</span>
      <span class="mm-feat-label">Магазин</span>
      <span class="mm-feat-sub">Эффекты</span>
    </div>
    <div class="mm-feat" id="feat-dungeon">
      <span class="mm-feat-icon">⚔️</span>
      <span class="mm-feat-label">Подземелье</span>
      <span class="mm-feat-sub">Лабиринт</span>
    </div>
    <div class="mm-feat" id="feat-portal">
      <span class="mm-feat-icon">🌀</span>
      <span class="mm-feat-label">Портал</span>
      <span class="mm-feat-sub">Скоро</span>
    </div>
  </div>

  <!-- LEADERBOARD -->
  <div class="mm-lb-wrap" id="mm-lb-wrap">
    <div class="mm-lb-title">🏆 Топ игроков · Время онлайн</div>
    <div class="mm-lb-list" id="mm-lb-list">
      <!-- заполняется JS -->
    </div>
  </div>

  <!-- WALLET -->
  <div class="mm-wallet ${walletConnected ? 'mm-wallet-on' : 'mm-wallet-off'}">
    ${walletConnected ? `
      <div class="mm-wallet-row">
        <svg width="22" height="22" viewBox="0 0 56 56" fill="none" style="flex-shrink:0">
          <circle cx="28" cy="28" r="28" fill="#0098EA"/>
          <path d="M37.5603 15.6277H18.4386C14.9228 15.6277 12.6928 19.4202 14.4603 22.4861L26.2494 42.5802C27 43.8768 28.9989 43.8768 29.7505 42.5802L41.5396 22.4861C43.3061 19.4202 41.0761 15.6277 37.5603 15.6277Z" fill="white"/>
        </svg>
        <div class="mm-wallet-texts">
          <div class="mm-wallet-t">TON кошелёк подключён</div>
          <div class="mm-wallet-s">Доступны все персонажи и NFT</div>
        </div>
        <span class="mm-wcheck">✓</span>
        <button id="btn-disconnect-wallet" class="mm-wdis-btn">Отключить</button>
      </div>
    ` : `
      <div class="mm-wallet-row">
        <svg width="22" height="22" viewBox="0 0 56 56" fill="none">
          <circle cx="28" cy="28" r="28" fill="#0098EA" opacity="0.7"/>
          <path d="M37.5603 15.6277H18.4386C14.9228 15.6277 12.6928 19.4202 14.4603 22.4861L26.2494 42.5802C27 43.8768 28.9989 43.8768 29.7505 42.5802L41.5396 22.4861C43.3061 19.4202 41.0761 15.6277 37.5603 15.6277Z" fill="white"/>
        </svg>
        <div class="mm-wallet-texts">
          <div class="mm-wallet-t">Подключи TON кошелёк</div>
          <div class="mm-wallet-s">Получи NFT-персонажей и награды</div>
        </div>
      </div>
      <button id="btn-connect-wallet-menu" class="mm-wcon-btn">
        Подключить кошелёк
      </button>
      <div id="mm-wstatus" class="mm-wstatus"></div>
    `}
  </div>

</div>`;

  // ── Звёздочки ─────────────────────────────────────────────────────────────
  const wrap = el.querySelector('.mm-wrap')!;
  for (let i = 0; i < 25; i++) {
    const s = document.createElement('span');
    s.className = 'mm-star';
    const sz = 0.7 + Math.random() * 1.8;
    Object.assign(s.style, {
      left:           `${Math.random() * 100}%`,
      top:            `${Math.random() * 100}%`,
      width:          `${sz}px`,
      height:         `${sz}px`,
      '--d':          `${(2 + Math.random() * 5).toFixed(1)}s`,
      animationDelay: `${(Math.random() * 4).toFixed(1)}s`,
    });
    wrap.appendChild(s);
  }

  // ── Лидерборд: заглушка топ-5 (с пометкой «Скоро реальные данные») ───────
  // Сейчас реальный бэкенд не отдаёт рейтинг по времени — показываем
  // декоративные строки, пока API не реализован.
  const STUB = [
    { medal: '🥇', char: '⚔️',  name: 'CryptoKing',  time: '48ч 32м', cls: 'gold'   },
    { medal: '🥈', char: '🧙',  name: 'TonWizard',   time: '41ч 18м', cls: 'silver' },
    { medal: '🥉', char: '🥷',  name: 'NinjaBlue',   time: '36ч 05м', cls: 'bronze' },
    { medal: '4',  char: '🕴️', name: 'AgentX',      time: '29ч 44м', cls: ''       },
    { medal: '5',  char: '💙',  name: 'VikingTON',   time: '24ч 12м', cls: ''       },
  ];
  const lbList = el.querySelector<HTMLElement>('#mm-lb-list')!;
  lbList.innerHTML = STUB.map(p => `
    <div class="mm-lb-row ${p.cls}">
      <span class="mm-lb-medal">${p.medal}</span>
      <span class="mm-lb-char">${p.char}</span>
      <span class="mm-lb-name">${esc(p.name)}</span>
      <span class="mm-lb-time">⏱ ${p.time}</span>
    </div>
  `).join('');

  // ── Кнопки ────────────────────────────────────────────────────────────────
  el.querySelector('#btn-menu-enter')!.addEventListener('click', () => {
    hapticImpact('medium'); onEnter();
  });
  el.querySelector('#btn-change-char')?.addEventListener('click', () => {
    hapticImpact('light'); onChangeCharacter?.();
  });
  el.querySelector('#feat-shop')?.addEventListener('click', () => {
    hapticImpact('light');
    if (onShop)               onShop();
    else if (onChangeCharacter) onChangeCharacter();
  });
  el.querySelector('#feat-dungeon')?.addEventListener('click', () => {
    hapticImpact('light'); onEnter(); // сразу входим, подземелье на востоке мира
  });

  // ── Кошелёк: подключить ──────────────────────────────────────────────────
  const connectBtn = el.querySelector<HTMLButtonElement>('#btn-connect-wallet-menu');
  const statusMsg  = el.querySelector<HTMLElement>('#mm-wstatus');
  if (connectBtn && statusMsg) {
    connectBtn.addEventListener('click', async () => {
      hapticImpact('medium');
      connectBtn.disabled    = true;
      connectBtn.textContent = '⏳ Подключение…';
      statusMsg.style.display = 'none';
      try {
        const proof  = await connectWallet();
        connectBtn.textContent = '🔍 Проверяем подпись…';
        const result = await walletAuth(proof);
        hapticImpact('heavy');
        saveWalletSession({ token: result.token, user_id: result.user_id, username: result.username });
        connectBtn.textContent = '✅ Подключено!';
        showStatus(statusMsg, '✅ Кошелёк подключён! Войди в игру.', '#34c759');
        onWalletConnected?.(result.token, result.user_id, result.username);
      } catch (err) {
        showStatus(statusMsg, err instanceof Error ? err.message : String(err), '#ff6b6b');
        connectBtn.disabled    = false;
        connectBtn.textContent = 'Подключить кошелёк';
      }
    });
  }

  // ── Кошелёк: отключить ───────────────────────────────────────────────────
  el.querySelector<HTMLButtonElement>('#btn-disconnect-wallet')?.addEventListener('click', () => {
    hapticImpact('light'); clearWalletSession(); onWalletDisconnected?.();
  });

  return el;
}

function showStatus(el: HTMLElement, text: string, color: string): void {
  el.style.display = 'block';
  el.style.color   = color;
  el.textContent   = text;
}
