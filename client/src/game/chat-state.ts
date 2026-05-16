/**
 * game/chat-state.ts — Общее реактивное состояние чата.
 *
 * Разделяется между GameChat, GameScene и JoystickControls,
 * чтобы заморозить управление когда пользователь вводит сообщение.
 *
 * Использование:
 *   import { chatState } from './chat-state';
 *
 *   // В chat.ts:
 *   input.addEventListener('focus', () => { chatState.isChatting = true; });
 *   input.addEventListener('blur',  () => { chatState.isChatting = false; });
 *
 *   // В scene.ts / controls.ts:
 *   if (chatState.isChatting) return; // заморозить обработку
 */
export const chatState = {
  /** true пока открыта клавиатура / фокус на инпуте чата */
  isChatting: false,
};
