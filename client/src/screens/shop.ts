/**
 * screens/shop.ts — Магазин премиум-эффектов.
 *
 * 5 перков (Aurora, Cosmic Aura, Star Trail, Orbital Crystals, Titan).
 * Превью на 3D-Подиуме — навешиваем выбранный перк на текущую модель
 * прямо в реальном времени, чтобы игрок видел эффект до покупки.
 *
 * Покупка: POST /api/buy-perk → в MOCK_GIFTS режиме мгновенно грантуется.
 * После покупки эффект отмечается активным и сохраняется в localStorage.
 */
import type { Character, GLBCharacter } from '../api/auth';
import {
  buyPerk,
  fetchOwnedPerks,
  loadActivePerks,
  saveActivePerks,
} from '../api/auth';
import { PodiumScene }       from '../game/podium-scene';
import { PerkManager }       from '../game/perks/PerkManager';
import { PERK_LIST }         from '../game/perks/registry';
import type { PerkDefinition } from '../game/perks/Perk';
import { hapticImpact, hapticSelection } from '../ui/haptic';
import { getTwa }            from '../telegram/init';
import { GLB_CHARACTER_INFO } from '../game/character-controller';

export interface ShopOpts {
  token:        string;
  userId:       number;
  /** Какого персонажа показывать на подиуме для превью */
  character:    Character;
  onBack:       () => void;
}

export async function createShopScreen(opts: ShopOpts): Promise<HTMLElement> {
  const { token, userId, character, onBack } = opts;

  // На подиуме показываем только GLB-персонажей. Если пришёл спрайт-персонаж
  // (pepe/mishka/redo) — fallback на 'suit'.
  const previewChar: GLBCharacter =
    (character === 'pepe' || character === 'mishka' || character === 'redo')
      ? 'suit'
      : character as GLBCharacter;

  const wrapper = document.createElement('div');
  wrapper.id        = 'screen-shop';
  wrapper.className = 'screen';

  wrapper.innerHTML = `
    <style>
      #screen-shop {
        position: relative;
        background: #070d1c;
        overflow: hidden;
        height: 100%;
      }
      .shop-canvas {
        position: absolute; inset: 0;
        width: 100%; height: 100%;
        z-index: 0;
      }
      .shop-ui {
        position: absolute; inset: 0;
        z-index: 10;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        pointer-events: none;
        padding: calc(env(safe-area-inset-top, 0px) + 12px) 12px
                 calc(env(safe-area-inset-bottom, 0px) + 16px);
      }
      .shop-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        pointer-events: auto;
      }
      .shop-back {
        background: rgba(0,0,0,0.45);
        color: #fff;
        border: 1px solid rgba(255,255,255,0.16);
        border-radius: 12px;
        padding: 8px 14px;
        font-size: 0.88rem;
        font-weight: 600;
        cursor: pointer;
      }
      .shop-title {
        font-size: 0.95rem;
        font-weight: 800;
        color: #fff;
        text-align: center;
        flex: 1;
        text-shadow: 0 1px 4px rgba(0,0,0,0.7);
      }
      .shop-title-sub {
        font-size: 0.7rem;
        color: rgba(255,255,255,0.55);
        margin-top: 1px;
      }
      .shop-bottom {
        pointer-events: auto;
      }
      .shop-cards {
        display: flex;
        gap: 8px;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        padding: 6px 0 10px;
        -webkit-overflow-scrolling: touch;
      }
      .shop-cards::-webkit-scrollbar { display: none; }
      .shop-card {
        flex: 0 0 130px;
        scroll-snap-align: center;
        background: rgba(255,255,255,0.06);
        border: 1.5px solid rgba(255,255,255,0.10);
        border-radius: 14px;
        padding: 12px 8px;
        text-align: center;
        cursor: pointer;
        transition: transform 0.15s, border-color 0.15s, background 0.15s;
        user-select: none;
      }
      .shop-card:active { transform: scale(0.96); }
      .shop-card.selected {
        background: rgba(0,198,255,0.12);
        border-color: var(--perk-accent, #0098ea);
        box-shadow: 0 0 18px var(--perk-accent, #0098ea)55;
      }
      .shop-card.owned::before {
        content: '✓';
        position: absolute;
        margin-top: -16px; margin-left: 90px;
        background: #34c759;
        color: #fff;
        width: 20px; height: 20px;
        border-radius: 50%;
        display: flex; align-items: center; justify-content: center;
        font-size: 0.7rem;
        font-weight: 900;
      }
      .shop-card-emoji {
        font-size: 2rem;
        line-height: 1;
        margin-bottom: 4px;
        filter: drop-shadow(0 0 8px var(--perk-accent, #0098ea));
      }
      .shop-card-name {
        font-size: 0.78rem;
        font-weight: 700;
        color: #fff;
        line-height: 1.2;
        min-height: 32px;
      }
      .shop-card-price {
        font-size: 0.72rem;
        color: #ffd700;
        font-weight: 700;
        margin-top: 4px;
      }
      .shop-card-price.owned-label {
        color: #34c759;
      }
      .shop-info {
        background: rgba(0,0,0,0.55);
        border: 1px solid rgba(255,255,255,0.10);
        border-radius: 14px;
        padding: 14px;
        margin-bottom: 8px;
        backdrop-filter: blur(8px);
        color: #fff;
      }
      .shop-info-name {
        font-size: 1rem;
        font-weight: 800;
        margin-bottom: 4px;
      }
      .shop-info-desc {
        font-size: 0.82rem;
        color: rgba(255,255,255,0.7);
        line-height: 1.4;
      }
      .shop-actions {
        display: flex;
        gap: 8px;
      }
      .shop-btn {
        flex: 1;
        border: none;
        border-radius: 13px;
        padding: 14px;
        font-size: 0.92rem;
        font-weight: 700;
        cursor: pointer;
        transition: opacity 0.15s, transform 0.1s;
      }
      .shop-btn:active:not(:disabled) { transform: scale(0.97); }
      .shop-btn:disabled { opacity: 0.45; cursor: default; }
      .shop-btn-buy {
        background: linear-gradient(135deg, #f4b400 0%, #ff8a00 100%);
        color: #1a1a1a;
        box-shadow: 0 4px 18px rgba(244,180,0,0.35);
      }
      .shop-btn-toggle {
        background: var(--perk-accent, #0098ea);
        color: #fff;
      }
      .shop-btn-toggle.active {
        background: #34c759;
      }
      .shop-status {
        text-align: center;
        font-size: 0.78rem;
        margin-top: 6px;
        min-height: 16px;
      }
    </style>

    <canvas id="shop-canvas" class="shop-canvas"></canvas>

    <div class="shop-ui">
      <div class="shop-top">
        <button class="shop-back" id="shop-back">← Назад</button>
        <div class="shop-title">
          🎁 Магазин эффектов
          <div class="shop-title-sub">Покупай раз — носи на любом персонаже</div>
        </div>
        <div style="width:78px"></div>
      </div>

      <div class="shop-bottom">
        <div class="shop-info">
          <div class="shop-info-name" id="shop-info-name">Выбери перк</div>
          <div class="shop-info-desc" id="shop-info-desc">Тапни по карточке внизу чтобы увидеть превью.</div>
        </div>

        <div class="shop-cards" id="shop-cards"></div>

        <div class="shop-actions">
          <button class="shop-btn shop-btn-buy"    id="shop-btn-buy"    disabled>Купить</button>
          <button class="shop-btn shop-btn-toggle" id="shop-btn-toggle" disabled>Включить</button>
        </div>
        <div class="shop-status" id="shop-status"></div>
      </div>
    </div>
  `;

  // ── 3D Подиум для превью ──────────────────────────────────────────────────
  const canvas = wrapper.querySelector<HTMLCanvasElement>('#shop-canvas')!;
  const podium = new PodiumScene(canvas);
  await podium.loadCharacter(previewChar);

  // PerkManager для превью — навешиваем на ту же группу что и подиум.
  // PodiumScene не отдаёт group наружу — придётся пересоздать перки через
  // setTimeout, когда модель появилась. Используем приватный доступ через as,
  // помечая это как ограниченную интеграцию.
  const podiumGroup = (podium as unknown as {
    _charCtrl: { group: import('three').Group } | null
  })._charCtrl?.group;
  const sceneObj = (podium as unknown as {
    _scene: import('three').Scene
  })._scene;

  const previewMgr: PerkManager | null = podiumGroup
    ? new PerkManager(podiumGroup, sceneObj, true)
    : null;

  // PerkManager.update вызывается из PodiumScene._tick? Нет — у Podium свой loop.
  // Нам нужен независимый RAF-цикл для апдейта перков превью.
  let lastT = performance.now();
  let rafId = 0;
  const previewTick = (): void => {
    const now = performance.now();
    const dt  = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    if (podiumGroup && previewMgr) {
      previewMgr.update(dt, podiumGroup.position, false);
    }
    rafId = requestAnimationFrame(previewTick);
  };
  rafId = requestAnimationFrame(previewTick);

  // ── State ─────────────────────────────────────────────────────────────────
  let owned:    string[] = await fetchOwnedPerks(token);
  let active:   string[] = loadActivePerks(userId).filter(id => owned.includes(id));
  let selected: PerkDefinition | null = null;

  // Применяем активные перки сразу — чтобы пользователь видел свой текущий лук
  previewMgr?.setActive(active);

  // ── Рендер карточек ───────────────────────────────────────────────────────
  const cardsEl   = wrapper.querySelector<HTMLElement>('#shop-cards')!;
  const infoName  = wrapper.querySelector<HTMLElement>('#shop-info-name')!;
  const infoDesc  = wrapper.querySelector<HTMLElement>('#shop-info-desc')!;
  const btnBuy    = wrapper.querySelector<HTMLButtonElement>('#shop-btn-buy')!;
  const btnToggle = wrapper.querySelector<HTMLButtonElement>('#shop-btn-toggle')!;
  const statusEl  = wrapper.querySelector<HTMLElement>('#shop-status')!;

  function renderCards(): void {
    cardsEl.innerHTML = '';
    for (const def of PERK_LIST) {
      const card = document.createElement('div');
      card.className = 'shop-card';
      if (owned.includes(def.id))    card.classList.add('owned');
      if (selected?.id === def.id)   card.classList.add('selected');
      card.style.setProperty('--perk-accent', def.accentColor);
      card.innerHTML = `
        <div class="shop-card-emoji">${def.emoji}</div>
        <div class="shop-card-name">${def.name}</div>
        <div class="shop-card-price ${owned.includes(def.id) ? 'owned-label' : ''}">
          ${owned.includes(def.id) ? 'Куплено' : `⭐ ${def.priceStars}`}
        </div>
      `;
      card.addEventListener('click', () => {
        hapticImpact('light');
        selected = def;
        // Превью: к активным добавляем выбранный (даже если не куплен)
        const preview = [...active];
        if (!preview.includes(def.id)) preview.push(def.id);
        previewMgr?.setActive(preview);
        statusEl.textContent = '';
        updateUI();
      });
      cardsEl.appendChild(card);
    }
  }

  function updateUI(): void {
    if (!selected) {
      infoName.textContent = 'Выбери перк';
      infoDesc.textContent = 'Тапни по карточке внизу чтобы увидеть превью.';
      btnBuy.disabled    = true;
      btnToggle.disabled = true;
      return;
    }

    infoName.textContent = `${selected.emoji} ${selected.name}`;
    infoDesc.textContent = selected.description;

    const isOwned  = owned.includes(selected.id);
    const isActive = active.includes(selected.id);

    btnBuy.disabled    = isOwned;
    btnBuy.textContent = isOwned ? 'Уже куплено' : `Купить · ⭐ ${selected.priceStars}`;

    btnToggle.disabled    = !isOwned;
    btnToggle.textContent = isActive ? 'Выключить' : 'Включить';
    btnToggle.classList.toggle('active', isActive);
    btnToggle.style.setProperty('--perk-accent', selected.accentColor);

    // Перерисовываем карточки чтобы обновить classes
    renderCards();
  }

  // ── Buy ───────────────────────────────────────────────────────────────────
  btnBuy.addEventListener('click', async () => {
    if (!selected) return;
    hapticImpact('medium');
    const id = selected.id;
    btnBuy.disabled = true;
    btnBuy.textContent = '⏳ Покупаем…';
    statusEl.textContent = '';
    try {
      const newOwned = await buyPerk(token, id);
      owned = newOwned;
      // Автоматически включаем только что купленный
      if (!active.includes(id)) {
        active = [...active, id];
        saveActivePerks(userId, active);
        previewMgr?.setActive(active);
      }
      statusEl.style.color = '#34c759';
      statusEl.textContent = '✅ Успех! Перк активирован.';
      hapticImpact('heavy');
    } catch (err) {
      statusEl.style.color = '#ff6b6b';
      statusEl.textContent = err instanceof Error ? err.message : 'Не удалось купить';
    } finally {
      updateUI();
    }
  });

  // ── Toggle ────────────────────────────────────────────────────────────────
  btnToggle.addEventListener('click', () => {
    if (!selected) return;
    hapticSelection();
    const id = selected.id;
    if (active.includes(id)) {
      active = active.filter(x => x !== id);
    } else {
      active = [...active, id];
    }
    saveActivePerks(userId, active);
    previewMgr?.setActive(active);
    updateUI();
  });

  // ── Back ──────────────────────────────────────────────────────────────────
  wrapper.querySelector<HTMLButtonElement>('#shop-back')!.addEventListener('click', () => {
    hapticImpact('light');
    cancelAnimationFrame(rafId);
    previewMgr?.dispose();
    podium.pause();
    podium.dispose();
    getTwa()?.MainButton.hide();
    onBack();
  });

  // Подсказка для разработки: какой персонаж в превью
  const previewInfo = GLB_CHARACTER_INFO[previewChar];
  if (previewInfo) {
    console.log(`[shop] превью на персонаже: ${previewInfo.name}`);
  }

  renderCards();
  updateUI();

  return wrapper;
}
