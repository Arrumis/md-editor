// アイコンにマウスを重ねたとき（またはキーボードで選んだとき）に、説明を少し待ってから表示する。
// ブラウザ標準のtitleは表示までが遅く見落としやすいため、data-tooltip を持つ要素はこの吹き出しで案内する。
const DELAY = 300;
const GAP = 6;

export function initializeTooltips() {
  const tip = document.createElement('div');
  tip.id = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hide = () => { clearTimeout(timer); target = null; tip.hidden = true; };
  const show = (element: HTMLElement) => {
    const text = element.dataset.tooltip;
    if (!text || !element.isConnected) return;
    tip.textContent = text;
    tip.hidden = false;
    const anchor = element.getBoundingClientRect();
    const size = tip.getBoundingClientRect();
    // 下に収まらない（ステータスバーなど）ときは上に出す
    const below = anchor.bottom + GAP + size.height <= window.innerHeight;
    const top = below ? anchor.bottom + GAP : anchor.top - GAP - size.height;
    const left = Math.min(Math.max(GAP, anchor.left + anchor.width / 2 - size.width / 2), window.innerWidth - size.width - GAP);
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
  };
  const schedule = (element: HTMLElement | null) => {
    if (element === target) return;
    hide();
    if (!element) return;
    target = element;
    timer = setTimeout(() => show(element), DELAY);
  };

  document.addEventListener('pointerover', (event) => schedule((event.target as Element).closest<HTMLElement>('[data-tooltip]')));
  document.documentElement.addEventListener('pointerleave', hide);
  document.addEventListener('focusin', (event) => {
    const element = (event.target as Element).closest<HTMLElement>('[data-tooltip]');
    if (element?.matches(':focus-visible')) schedule(element);
  });
  document.addEventListener('focusout', (event) => { if (event.target === target) hide(); });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', (event) => { if (event.key !== 'Tab' && event.key !== 'Shift') hide(); }, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}
