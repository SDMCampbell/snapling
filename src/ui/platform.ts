/** Haptics, small persisted preferences and mobile browser hardening. */

export function buzz(pattern: number | number[] = 8): void {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch { /* unsupported (iOS Safari) */ }
}

const PREFIX = 'snapling.';

export const prefs = {
  get(key: string): string | null {
    try { return localStorage.getItem(PREFIX + key); } catch { return null; }
  },
  set(key: string, value: string): void {
    try { localStorage.setItem(PREFIX + key, value); } catch { /* private mode / quota */ }
  },
  remove(key: string): void {
    try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
  },
};

/**
 * Stop the browser from behaving like a web page: no pinch/double-tap zoom, no pull-to-refresh,
 * no long-press callouts on the game. Scrollable areas opt back in with CSS touch-action.
 */
export function hardenPage(): void {
  const stop = (e: Event) => e.preventDefault();
  // iOS Safari ignores user-scalable=no; these gesture events are WebKit-only.
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('dblclick', stop, { passive: false });
  document.addEventListener('contextmenu', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.closest('input, textarea')) return;
    e.preventDefault();
  });
  // Multi-touch outside the game canvas would pinch-zoom the page on some browsers.
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1 && !(e.target as HTMLElement | null)?.closest('#stage')) e.preventDefault();
  }, { passive: false });

  // Buttons buzz on press.
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement | null;
    const btn = t?.closest('button, [role="button"]') as HTMLElement | null;
    if (btn && !btn.hasAttribute('disabled') && btn.getAttribute('aria-disabled') !== 'true') buzz(btn.dataset.buzz ? Number(btn.dataset.buzz) : 8);
  }, { passive: true });

  // Keep a CSS var with the real visible height (mobile URL bars).
  const setVh = () => document.documentElement.style.setProperty('--app-h', `${window.innerHeight}px`);
  setVh();
  window.addEventListener('resize', setVh);
  window.addEventListener('orientationchange', () => setTimeout(setVh, 250));
}
