/** Экран загрузки — показывается пока идёт /api/auth */
export function createLoaderScreen(): HTMLElement {
  const el = document.createElement('div');
  el.id        = 'screen-loader';
  el.className = 'screen';
  el.innerHTML = `
    <div class="loader-dots">
      <div class="loader-dot"></div>
      <div class="loader-dot"></div>
      <div class="loader-dot"></div>
    </div>
    <span class="loader-text">Загрузка…</span>
  `;
  return el;
}
