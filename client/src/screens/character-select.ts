/**
 * screens/character-select.ts — Экран выбора персонажа
 *
 * Показывает 6 3D-персонажей (GLB-модели) для выбора.
 * Доступен после авторизации через Telegram-подарки.
 *
 * Экран состоит из:
 *   - Заголовок
 *   - 6 карточек персонажей (createCharacterPick)
 *
 * После выбора — onEnter(character) → initGame()
 */

import type { Character }         from '../api/auth';
import type { GLBCharacter }      from '../api/auth';
import { createCharacterPick }    from './character-pick';

// Для обратной совместимости принимаем GiftCount (не используется в новом UI,
// но сигнатура функции остаётся прежней чтобы main.ts не менять)
import type { GiftCount }         from '../api/auth';

export function createCharacterSelectScreen(
  _gifts:  GiftCount[],     // оставлено для совместимости с main.ts
  onEnter: (character: Character) => void,
): HTMLElement {
  const el = document.createElement('div');
  el.id        = 'screen-select';
  el.className = 'screen';

  // ── Контейнер ─────────────────────────────────────────────────────────────
  el.style.cssText = `
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 24px 0;
    min-height: 100%;
    box-sizing: border-box;
  `;

  // ── Заголовок ─────────────────────────────────────────────────────────────
  const header = document.createElement('div');
  header.innerHTML = `
    <div style="
      font-size: 2.2rem;
      text-align: center;
      margin-bottom: 4px;
    ">🌐</div>
  `;
  el.appendChild(header);

  // ── Виджет выбора персонажа ───────────────────────────────────────────────
  const picker = createCharacterPick(
    'Выбери персонажа',
    'Все 6 героев доступны тебе.\nКаждый со своим стилем и характером.',
    (character: GLBCharacter) => onEnter(character as Character),
  );

  el.appendChild(picker);

  return el;
}
