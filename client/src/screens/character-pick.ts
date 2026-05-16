/**
 * screens/character-pick.ts — Переиспользуемый виджет выбора 3D-персонажа
 *
 * Показывает 6 карточек с 3D-персонажами (GLB-модели).
 * Используется на экране выбора персонажа.
 *
 * Каждая карточка:
 *   - Цветной аватар с эмодзи персонажа
 *   - Имя и описание
 *   - Анимированный выбор (glow + check)
 *   - Кнопка «Войти» активируется после выбора
 */

import type { GLBCharacter }         from '../api/auth';
import { GLB_CHARACTER_INFO }         from '../game/character-controller';
import { getTwa }                     from '../telegram/init';
import { hapticImpact }               from '../ui/haptic';

/** Все персонажи доступны всем (временно бесплатно) */
const ALL_GLB: GLBCharacter[] = ['suit', 'blue_soldier', 'kimono', 'ninja', 'viking', 'wizard'];

/**
 * Создаёт DOM-элемент выбора из 6 персонажей.
 *
 * @param title    Заголовок экрана
 * @param subtitle Подзаголовок
 * @param onPick   Колбэк с выбранным персонажем
 * @returns        HTMLElement для вставки на страницу
 */
export function createCharacterPick(
  title:    string,
  subtitle: string,
  onPick:   (character: GLBCharacter) => void,
): HTMLElement {
  const el = document.createElement('div');
  el.className = 'char-pick-container';

  // ── Стили (инлайн для независимости от внешних CSS) ───────────────────────
  el.innerHTML = `
    <style>
      .char-pick-container {
        display: flex;
        flex-direction: column;
        align-items: center;
        width: 100%;
        max-width: 480px;
        margin: 0 auto;
        padding: 0 12px;
        box-sizing: border-box;
      }
      .char-pick-title {
        font-size: 1.35rem;
        font-weight: 800;
        color: #fff;
        text-align: center;
        margin: 0 0 6px;
        letter-spacing: -0.3px;
      }
      .char-pick-subtitle {
        font-size: 0.82rem;
        color: rgba(255,255,255,0.5);
        text-align: center;
        margin: 0 0 20px;
        line-height: 1.5;
      }
      .char-pick-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
        width: 100%;
        margin-bottom: 20px;
      }
      @media (min-width: 420px) {
        .char-pick-grid {
          grid-template-columns: repeat(6, 1fr);
        }
      }
      .char-pick-card {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        padding: 10px 6px 8px;
        border-radius: 16px;
        background: rgba(255,255,255,0.05);
        border: 1.5px solid rgba(255,255,255,0.08);
        cursor: pointer;
        transition: transform 0.18s ease, border-color 0.18s ease, background 0.18s ease;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
      }
      .char-pick-card:active {
        transform: scale(0.94);
      }
      .char-pick-card.selected {
        background: rgba(255,255,255,0.1);
        transform: translateY(-2px);
      }
      .char-pick-avatar {
        width: 52px;
        height: 52px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 1.7rem;
        margin-bottom: 6px;
        transition: box-shadow 0.2s ease;
        position: relative;
      }
      .char-pick-card.selected .char-pick-avatar {
        box-shadow: 0 0 0 3px var(--char-accent);
      }
      .char-pick-check {
        position: absolute;
        top: -4px;
        right: -4px;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: var(--char-accent);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 0.65rem;
        font-weight: 900;
        color: #fff;
        opacity: 0;
        transform: scale(0);
        transition: opacity 0.18s ease, transform 0.18s ease;
      }
      .char-pick-card.selected .char-pick-check {
        opacity: 1;
        transform: scale(1);
      }
      .char-pick-name {
        font-size: 0.65rem;
        font-weight: 700;
        color: rgba(255,255,255,0.9);
        text-align: center;
        line-height: 1.2;
      }
      .char-pick-desc {
        font-size: 0.72rem;
        color: rgba(255,255,255,0.5);
        text-align: center;
        line-height: 1.45;
        min-height: 48px;
        max-width: 340px;
        margin: 0 auto 20px;
        transition: opacity 0.2s;
      }
      .char-pick-btn {
        width: 100%;
        max-width: 320px;
        padding: 15px 0;
        border-radius: 14px;
        border: none;
        font-size: 1rem;
        font-weight: 700;
        cursor: pointer;
        transition: opacity 0.2s, transform 0.15s;
        background: #0098ea;
        color: #fff;
        letter-spacing: 0.2px;
      }
      .char-pick-btn:disabled {
        opacity: 0.35;
        cursor: default;
      }
      .char-pick-btn:not(:disabled):active {
        transform: scale(0.97);
      }
      .char-pick-btn.ready {
        box-shadow: 0 4px 20px rgba(0,152,234,0.45);
      }
    </style>

    <h2 class="char-pick-title">${title}</h2>
    <p class="char-pick-subtitle">${subtitle}</p>

    <div class="char-pick-grid" id="char-grid"></div>

    <p class="char-pick-desc" id="char-desc">Выбери персонажа для игры</p>

    <button class="char-pick-btn" id="char-pick-btn" disabled>
      Войти в метавселенную
    </button>
  `;

  // ── Создаём карточки ───────────────────────────────────────────────────────
  const grid     = el.querySelector<HTMLElement>('#char-grid')!;
  const desc     = el.querySelector<HTMLElement>('#char-desc')!;
  const enterBtn = el.querySelector<HTMLButtonElement>('#char-pick-btn')!;
  const twa      = getTwa();

  let selected: GLBCharacter | null = null;

  for (const id of ALL_GLB) {
    const info = GLB_CHARACTER_INFO[id];

    const card = document.createElement('div');
    card.className       = 'char-pick-card';
    card.dataset['char'] = id;
    card.setAttribute('role',     'button');
    card.setAttribute('tabindex', '0');
    card.style.setProperty('--char-accent', info.accentColor);
    card.innerHTML = `
      <div class="char-pick-avatar" style="background: ${info.accentColor}22;">
        <span>${info.emoji}</span>
        <div class="char-pick-check">✓</div>
      </div>
      <div class="char-pick-name">${info.name}</div>
    `;

    card.addEventListener('click',   () => pickCharacter(id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickCharacter(id); }
    });

    grid.appendChild(card);
  }

  // ── Логика выбора ──────────────────────────────────────────────────────────
  function pickCharacter(id: GLBCharacter): void {
    hapticImpact('medium');
    selected = id;

    const info = GLB_CHARACTER_INFO[id];

    // Обновляем карточки
    grid.querySelectorAll<HTMLElement>('.char-pick-card').forEach(c => {
      c.classList.toggle('selected', c.dataset['char'] === id);
    });

    // Описание
    desc.textContent = info.description;

    // Кнопка — все персонажи доступны
    enterBtn.textContent      = `Играть за ${info.name} →`;
    enterBtn.disabled         = false;
    enterBtn.classList.add('ready');
    enterBtn.style.background = info.accentColor;
    enterBtn.style.color      = '#fff';

    if (twa) {
      twa.MainButton.setText(`Играть за ${info.name}`).enable().show();
    }
  }

  function doEnter(): void {
    if (!selected) return;
    hapticImpact('heavy');
    twa?.MainButton.hide();
    onPick(selected);
  }

  enterBtn.addEventListener('click', doEnter);
  twa?.MainButton.onClick(doEnter);

  return el;
}
