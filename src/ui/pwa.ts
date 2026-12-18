/** Service worker registration: production builds only (dev uses Vite HMR, which a SW would fight). */
export function registerServiceWorker(): void {
  // Version snapshots (/versions/v<N>/) never register a worker: they must not take over the live game.
  if (!import.meta.env.PROD || import.meta.env.MODE === 'snapshot' || !('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch((err) => console.warn('[pwa] service worker registration failed:', err));
  });
}
