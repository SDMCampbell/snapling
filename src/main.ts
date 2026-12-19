import './ui/styles.css';
import { mountApp } from './ui';
import { registerServiceWorker } from './ui/pwa';

const root = document.getElementById('app')!;

mountApp(root).then(() => {
  // The app started: allow index.html's one-time asset self-heal again for a future stale page.
  try { sessionStorage.removeItem('snapling.reloadedForAssets'); } catch { /* storage blocked */ }
}).catch((err) => {
  // Last-resort friendly card (the UI catches module failures itself; this is for a broken shell).
  console.error(err);
  document.getElementById('splash')?.remove();
  root.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'boot-error';
  const title = document.createElement('h1');
  title.textContent = 'Snapling tripped over its own feet';
  const body = document.createElement('p');
  body.textContent = 'Something went wrong while starting up. Reloading usually helps.';
  const detail = document.createElement('code');
  detail.textContent = String(err?.message ?? err);
  const btn = document.createElement('button');
  btn.className = 'btn btn--primary btn--md';
  btn.textContent = 'Reload';
  btn.onclick = () => location.reload();
  card.append(title, body, detail, btn);
  root.appendChild(card);
});

registerServiceWorker();
