/**
 * screens/podium.ts — Экран 3D-Подиума / Гардероба
 *
 * Согласно ТЗ §1: "При старте приложения игрок попадает на изолированную
 * 3D-сцену (3D-Подиум / Гардероб) перед выходом в общий мир."
 *
 * Экран содержит:
 *   - <canvas> с PodiumScene (3D персонаж + круговой облёт + bloom)
 *   - Карточки выбора персонажей (free / premium / Telegram Premium)
 *   - Кнопки «Войти» / «Купить за X Stars»
 *   - Кнопка «← Назад» для возврата в главное меню
 */

import type { Character, GLBCharacter } from '../api/auth';
import { GLB_CHARACTER_INFO }           from '../game/character-controller';
import { PodiumScene }                  from '../game/podium-scene';
import { openStarsInvoice, isTelegramPremium } from '../telegram/stars';
import { hapticImpact }                 from '../ui/haptic';
import { getTwa }                       from '../telegram/init';

// Тип конфига из characters.json
interface CharacterConfig {
  id:                string;
  name:              string;
  description:       string;
  emoji:             string;
  accentColor:       string;
  isPremium:         boolean;
  priceStars:        number;
  isTelegramPremium: boolean;
  premiumEffect?:    string;
  modelUrl:          string;
  /** Если задано — персонаж виден в выборе ТОЛЬКО пользователю с этим Telegram user_id */
  ownerOnly?:        number;
}

export interface PodiumScreenOpts {
  /** Список купленных персонажей (по ID) — с бэкенда */
  ownedCharacters: string[];
  /** Telegram user_id текущего игрока — нужен для фильтрации ownerOnly-персонажей */
  currentUserId?: number;
  /** Колбэк после выбора/покупки → идём в игру */
  onEnter: (character: Character) => void;
  /** Возврат в главное меню */
  onBack: () => void;
}

export async function createPodiumScreen(opts: PodiumScreenOpts): Promise<HTMLElement> {
  const { ownedCharacters, currentUserId, onEnter, onBack } = opts;

  const isPremiumUser = isTelegramPremium();

  // ── Загрузка конфига ──────────────────────────────────────────────────────
  let configs: CharacterConfig[] = [];
  try {
    const res  = await fetch('/characters.json');
    const json = await res.json() as { characters: CharacterConfig[] };
    configs    = json.characters.filter(c => {
      // Telegram Premium скин — показываем только premium-пользователям
      if (c.isTelegramPremium && !isPremiumUser) return false;
      // ownerOnly — персонаж виден в выборе только конкретному пользователю
      if (c.ownerOnly && c.ownerOnly !== currentUserId) return false;
      return true;
    });
  } catch {
    // Fallback: дефолтный список из CharacterController
    configs = Object.values(GLB_CHARACTER_INFO).map(info => ({
      id:                info.id,
      name:              info.name,
      description:       info.description,
      emoji:             info.emoji,
      accentColor:       info.accentColor,
      isPremium:         info.id !== 'suit',
      priceStars:        info.id === 'wizard' ? 150 : info.id === 'ninja' || info.id === 'viking' ? 100 : 75,
      isTelegramPremium: false,
      modelUrl:          `/models/character/${info.id}.glb`,
    }));
  }

  // ── DOM-структура ─────────────────────────────────────────────────────────
  const wrapper = document.createElement('div');
  wrapper.id        = 'screen-podium';
  wrapper.className = 'screen';

  wrapper.innerHTML = `
    <!-- 3D Canvas -->
    <canvas id="podium-canvas" style="
      position:absolute;inset:0;width:100%;height:100%;z-index:0;
      background:linear-gradient(180deg,#0a0a1e 0%,#050510 100%);
    "></canvas>

    <!-- UI поверх сцены -->
    <div id="podium-ui" style="
      position:absolute;inset:0;z-index:10;display:flex;
      flex-direction:column;justify-content:flex-end;pointer-events:none;
    ">
      <!-- Кнопка назад -->
      <button id="podium-back" style="
        position:absolute;top:calc(env(safe-area-inset-top,0px)+12px);left:14px;
        pointer-events:all;
      ">← Назад</button>

      <!-- Заголовок -->
      <div id="podium-title" style="
        position:absolute;top:calc(env(safe-area-inset-top,0px)+14px);
        left:50%;transform:translateX(-50%);text-align:center;
        pointer-events:none;
      ">
        <div class="podium-title-text">Выбор персонажа</div>
        <div class="podium-subtitle-text">Нажми на карточку чтобы примерить</div>
      </div>

      <!-- Скролл-список персонажей -->
      <div id="podium-chars-scroll" style="pointer-events:all;">
        <div id="podium-chars-list"></div>
      </div>

      <!-- Нижняя панель действий -->
      <div id="podium-action-bar" style="pointer-events:all;">
        <div id="podium-char-info">
          <span id="podium-char-name">Выбери персонажа</span>
          <span id="podium-char-desc"></span>
        </div>
        <button id="podium-enter-btn" disabled>Выбери персонажа</button>
      </div>
    </div>
  `;

  // ── Инициализация PodiumScene ──────────────────────────────────────────────
  // Canvas берём из wrapper (querySelector работает до добавления в DOM)
  // PodiumScene инициализируется немедленно, рендер идёт в canvas-буфер
  const canvas = wrapper.querySelector<HTMLCanvasElement>('#podium-canvas')!;
  const podium = new PodiumScene(canvas);

  // ── Элементы UI ───────────────────────────────────────────────────────────
  const charsList  = wrapper.querySelector<HTMLElement>('#podium-chars-list')!;
  const enterBtn   = wrapper.querySelector<HTMLButtonElement>('#podium-enter-btn')!;
  const charName   = wrapper.querySelector<HTMLElement>('#podium-char-name')!;
  const charDesc   = wrapper.querySelector<HTMLElement>('#podium-char-desc')!;
  const backBtn    = wrapper.querySelector<HTMLButtonElement>('#podium-back')!;

  let selectedConfig: CharacterConfig | null = null;

  // ── Рендер карточек ───────────────────────────────────────────────────────
  for (const cfg of configs) {
    const isOwned  = true; // все персонажи бесплатны
    const card     = document.createElement('div');
    card.className = 'podium-char-card';
    card.dataset['id'] = cfg.id;
    card.style.setProperty('--accent', cfg.accentColor);

    card.innerHTML = `
      <div class="podium-card-avatar" style="background:${cfg.accentColor}22;">
        <span>${cfg.emoji}</span>
        ${cfg.isTelegramPremium ? '<span class="podium-premium-badge">✨</span>' : ''}
      </div>
      <div class="podium-card-name">${cfg.name}</div>
      ${cfg.isTelegramPremium ? '<div class="podium-card-price" style="color:#ffd700">Premium</div>' : ''}
    `;

    card.addEventListener('click', () => {
      hapticImpact('medium');
      selectChar(cfg, isOwned);
    });

    charsList.appendChild(card);
  }

  // Загружаем первого по умолчанию (Suit)
  const defaultCfg = configs.find(c => c.id === 'suit' && !c.isTelegramPremium) ?? configs[0];
  if (defaultCfg) {
    selectChar(defaultCfg, true);
  }

  // ── Логика выбора ─────────────────────────────────────────────────────────
  function selectChar(cfg: CharacterConfig, isOwned: boolean): void {
    selectedConfig = cfg;

    // Выделение карточки
    charsList.querySelectorAll<HTMLElement>('.podium-char-card').forEach(c => {
      c.classList.toggle('podium-card-selected', c.dataset['id'] === cfg.id);
    });

    // Информация
    charName.textContent = cfg.name;
    charDesc.textContent = cfg.description;

    // Загрузить персонажа на подиум
    const glbId = cfg.id as GLBCharacter;
    podium.loadCharacter(glbId).catch(() => { /* silent */ });

    // Кнопка действия (только in-screen кнопка — без Telegram MainButton во избежание дублирования)
    if (isOwned) {
      enterBtn.disabled    = false;
      enterBtn.textContent = `Играть за ${cfg.name} →`;
      enterBtn.style.background = cfg.accentColor;
      enterBtn.style.color      = '#ffffff';
      enterBtn.dataset['action'] = 'enter';
    } else {
      enterBtn.disabled    = false;
      enterBtn.textContent = `⭐ Купить за ${cfg.priceStars} Stars`;
      enterBtn.style.background = '#f4b400';
      enterBtn.style.color      = '#1a1a1a';
      enterBtn.dataset['action'] = 'buy';
    }
  }

  // ── Обработка кнопки Enter / Buy ─────────────────────────────────────────
  const handleAction = async (): Promise<void> => {
    if (!selectedConfig) return;
    hapticImpact('heavy');

    if (enterBtn.dataset['action'] === 'enter') {
      getTwa()?.MainButton.hide();
      podium.pause();
      podium.dispose();
      onEnter(selectedConfig.id as Character);
    } else {
      // Покупка через Telegram Stars Invoice API
      enterBtn.disabled    = true;
      enterBtn.textContent = '⏳ Открываем...';
      try {
        const success = await openStarsInvoice(selectedConfig.id, selectedConfig.priceStars);
        if (success) {
          // Перезагружаем экран с обновлённым списком
          ownedCharacters.push(selectedConfig.id);
          selectChar(selectedConfig, true);
          hapticImpact('heavy');
        }
      } catch {
        // Оплата отменена или ошибка
      } finally {
        enterBtn.disabled = false;
      }
    }
  };

  enterBtn.addEventListener('click', handleAction);
  getTwa()?.MainButton.onClick(handleAction);

  // ── Кнопка «Назад» ────────────────────────────────────────────────────────
  backBtn.addEventListener('click', () => {
    hapticImpact('light');
    getTwa()?.MainButton.hide();
    podium.pause();
    podium.dispose();
    onBack();
  });

  return wrapper;
}
