/**
 * Pop-up menus from icon bubbles (the play HUD on small screens): a round button and a panel anchored to it.
 *
 * Disclosure pattern: the button carries aria-expanded / aria-controls; opening moves focus to the first
 * item, Esc closes and gives focus back to the button, a tap outside or focus leaving the panel closes it.
 * Arrow keys / Home / End move between the items. Only one menu is open at a time.
 *
 * The panel is shown by the `is-open` class (CSS hides `.pop:not(.is-open)`). On layouts where CSS shows the
 * panel inline (and hides the button), the menu never opens: the items are simply there.
 */
import { reducedMotion } from './dom';

export type PopSide = 'below' | 'above' | 'left';

export interface PopMenu {
  readonly button: HTMLButtonElement;
  readonly panel: HTMLElement;
  readonly isOpen: boolean;
  open(): void;
  /** Close; `focusButton` gives focus back to the bubble (Esc, picking an item). */
  close(focusButton?: boolean): void;
  toggle(): void;
}

let current: PopMenu | null = null;

export function popMenu(opts: {
  button: HTMLButtonElement;
  panel: HTMLElement;
  /** Where the panel goes relative to the bubble (re-read on every open). */
  side: () => PopSide;
  /** Close after an item is picked (default true). Items with data-keep-open never close it. */
  closeOnPick?: boolean;
  onToggle?: (open: boolean) => void;
}): PopMenu {
  const { button, panel } = opts;
  const closeOnPick = opts.closeOnPick ?? true;
  let isOpen = false;
  if (!panel.id) panel.id = `pop-${Math.random().toString(36).slice(2, 8)}`;
  panel.classList.add('pop');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', panel.id);

  const items = () => [...panel.querySelectorAll<HTMLElement>('button, [href], input')].filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
  const inline = () => getComputedStyle(button).display === 'none';

  const place = () => {
    const b = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const pw = panel.offsetWidth, ph = panel.offsetHeight;
    const m = 8, gap = 10;
    let side = opts.side();
    if (side === 'below' && b.bottom + gap + ph > vh - m && b.top - gap - ph >= m) side = 'above';
    if (side === 'above' && b.top - gap - ph < m && b.bottom + gap + ph <= vh - m) side = 'below';
    let x: number, y: number;
    if (side === 'left') {
      x = b.left - gap - pw;
      y = b.top + b.height / 2 - ph / 2;
    } else {
      // right-align to a bubble on the right half of the screen, left-align otherwise
      x = b.left + b.width / 2 > vw / 2 ? b.right - pw : b.left;
      y = side === 'below' ? b.bottom + gap : b.top - gap - ph;
    }
    x = Math.round(Math.max(m, Math.min(vw - m - pw, x)));
    y = Math.round(Math.max(m, Math.min(vh - m - ph, y)));
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
    panel.dataset.side = side;
    // the little nub points at the bubble's centre
    if (side === 'left') panel.style.setProperty('--nub', `${Math.round(b.top + b.height / 2 - y)}px`);
    else panel.style.setProperty('--nub', `${Math.round(b.left + b.width / 2 - x)}px`);
  };

  const onDown = (e: PointerEvent) => {
    const t = e.target as Node | null;
    if (t && (panel.contains(t) || button.contains(t))) return;
    api.close(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      api.close(true);
      return;
    }
    if (!panel.contains(document.activeElement)) return;
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % list.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    if (next >= 0 && list[next]) { e.preventDefault(); list[next].focus(); }
  };
  const onFocusOut = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && !panel.contains(to) && !button.contains(to)) api.close(false);
  };
  const onResize = () => { if (inline()) api.close(false); else place(); };
  // Picking an item: close first (capture), so a sheet the item opens returns focus to the bubble.
  panel.addEventListener('click', (e) => {
    if (!isOpen || !closeOnPick) return;
    const item = (e.target as HTMLElement).closest('button');
    if (item && panel.contains(item) && !item.hasAttribute('data-keep-open')) api.close(true);
  }, true);
  button.addEventListener('click', () => api.toggle());

  const api: PopMenu = {
    button,
    panel,
    get isOpen() { return isOpen; },
    open() {
      if (isOpen || inline()) return;
      if (current && current !== api) current.close(false);
      current = api;
      isOpen = true;
      panel.classList.remove('is-in');
      panel.classList.add('is-open');
      place();
      void panel.offsetWidth;
      panel.classList.add('is-in');
      button.setAttribute('aria-expanded', 'true');
      button.classList.add('is-on');
      document.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', onResize);
      panel.addEventListener('focusout', onFocusOut);
      button.addEventListener('focusout', onFocusOut);
      const first = items()[0];
      // after the pop-in has started, so the first item isn't scrolled or shifted
      setTimeout(() => { if (isOpen) first?.focus({ preventScroll: true }); }, reducedMotion() ? 0 : 30);
      opts.onToggle?.(true);
    },
    close(focusButton = false) {
      if (!isOpen) return;
      isOpen = false;
      if (current === api) current = null;
      panel.classList.remove('is-open', 'is-in');
      button.setAttribute('aria-expanded', 'false');
      button.classList.remove('is-on');
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      panel.removeEventListener('focusout', onFocusOut);
      button.removeEventListener('focusout', onFocusOut);
      if (focusButton) button.focus({ preventScroll: true });
      opts.onToggle?.(false);
    },
    toggle() { if (isOpen) api.close(true); else api.open(); },
  };
  return api;
}
