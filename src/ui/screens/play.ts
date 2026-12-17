/** Play: full-screen 3D with a minimal HUD (back, name, gallery, actions, mood bubble, first-play hint). */
import type { App, Screen } from '../app';
import { createBubble } from '../bubble';
import { button, errorCard } from '../components';
import { clear, h } from '../dom';
import { icon, type IconName } from '../icons';
import { prefs } from '../platform';
import type { AvatarAction } from '../world';

const ACTIONS: { id: AvatarAction; label: string; icon: IconName; tone: string }[] = [
  { id: 'jump', label: 'Jump', icon: 'jump', tone: 'sun' },
  { id: 'wave', label: 'Wave', icon: 'wave', tone: 'pink' },
  { id: 'spin', label: 'Spin', icon: 'spin', tone: 'mint' },
  { id: 'sleep', label: 'Sleep', icon: 'sleep', tone: 'grape' },
];

export function createPlay(app: App): Screen {
  const nameText = h('span', { class: 'namepill__text' });
  const namePill = h('button', {
    type: 'button', class: 'namepill', 'aria-label': 'Rename creature', 'data-testid': 'name-pill',
    onClick: () => app.renameCreature(app.creatures.activeId),
  }, nameText, icon('pencil', 18));

  const bubble = createBubble(app, { followMood: true, topFallback: 0.28 });

  const hint = h('div', { class: 'hint', hidden: true, 'data-testid': 'play-hint' },
    h('div', { class: 'hint__finger', 'aria-hidden': 'true' }, icon('finger', 40)),
    h('p', { class: 'hint__text' }, 'drag me! fling me!'),
  );

  const statusBox = h('div', { class: 'play-status' });

  let sleepBtn: HTMLButtonElement | null = null;
  const actionBtns = ACTIONS.map((a) => {
    const b = h('button', {
      type: 'button', class: `act act--${a.tone}`, 'data-action': a.id, 'data-testid': `act-${a.id}`, 'data-buzz': '14',
      onClick: () => doAct(a.id === 'sleep' && app.world.mood === 'sleepy' ? 'wake' : a.id, b),
    }, h('span', { class: 'act__ico' }, icon(a.icon, 28)), h('span', { class: 'act__label' }, a.label));
    if (a.id === 'sleep') sleepBtn = b;
    return b;
  });
  const actionBar = h('nav', { class: 'actions', 'aria-label': 'Actions' }, actionBtns);

  const el = h('section', { class: 'screen screen-play', 'aria-label': 'Play', 'data-screen': 'play' },
    h('header', { class: 'play-top' },
      button({ icon: 'back', size: 'icon', variant: 'secondary', aria: 'Back to home', onClick: () => app.go('home'), testid: 'play-back' }),
      namePill,
      button({ icon: 'grid', size: 'icon', variant: 'secondary', aria: 'Open gallery', onClick: () => app.openGallery(), testid: 'play-gallery' }),
    ),
    bubble.el,
    hint,
    statusBox,
    actionBar,
  );

  function doAct(action: AvatarAction, btn: HTMLElement) {
    btn.classList.remove('is-pop');
    void btn.offsetWidth;
    btn.classList.add('is-pop');
    dismissHint();
    if (!app.world.act(action)) return;
    if (action === 'sleep') setSleepLabel(true);
    if (action === 'wake') setSleepLabel(false);
  }

  function setSleepLabel(asleep: boolean) {
    if (!sleepBtn) return;
    sleepBtn.querySelector('.act__label')!.textContent = asleep ? 'Wake' : 'Sleep';
    const ico = sleepBtn.querySelector('.act__ico')!;
    clear(ico);
    ico.appendChild(icon(asleep ? 'sun' : 'sleep', 28));
  }

  const renderStatus = () => {
    const w = app.world;
    nameText.textContent = app.creatures.active.name;
    clear(statusBox);
    const live = !!w.avatar;
    actionBar.classList.toggle('is-disabled', !live);
    actionBtns.forEach((b) => b.setAttribute('aria-disabled', live ? 'false' : 'true'));
    if (w.status === 'booting' && !live) {
      statusBox.appendChild(h('div', { class: 'card loading-card', role: 'status' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, 'Setting up the playroom...')));
    } else if (w.status === 'failed') {
      statusBox.appendChild(errorCard({
        title: 'The playroom is napping',
        body: "3D couldn't start on this device right now, so here's a picture of your critter instead.",
        error: w.error,
        testid: 'play-error',
        actions: [
          button({ label: 'Try again', icon: 'refresh', variant: 'primary', size: 'md', onClick: () => location.reload() }),
          button({ label: 'Back home', icon: 'home', variant: 'ghost', size: 'md', onClick: () => app.go('home') }),
        ],
      }));
    } else if (w.avatarError) {
      statusBox.appendChild(errorCard({
        title: `${app.creatures.active.name} is feeling shy`,
        body: "We couldn't bring this critter to life just now. Try another one from your gallery.",
        error: w.avatarError,
        testid: 'play-error',
        actions: [
          button({ label: 'Gallery', icon: 'grid', variant: 'primary', size: 'md', onClick: () => app.openGallery() }),
          button({ label: 'Back home', icon: 'home', variant: 'ghost', size: 'md', onClick: () => app.go('home') }),
        ],
      }));
    }
    el.classList.toggle('has-status', statusBox.childElementCount > 0);
  };

  let hintTimer = 0;
  const dismissHint = () => {
    if (hint.hidden) return;
    hint.classList.add('is-out');
    clearTimeout(hintTimer);
    setTimeout(() => { hint.hidden = true; hint.classList.remove('is-out'); }, 300);
    prefs.set('hinted', '1');
  };
  const onStageTouch = (e: PointerEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && t.closest('#stage')) dismissHint();
  };

  app.creatures.onChange(() => { if (app.current === 'play') renderStatus(); });
  app.world.onChange(() => { if (app.current === 'play') renderStatus(); });
  app.world.onMood((m) => setSleepLabel(m === 'sleepy'));

  return {
    el,
    enter(params) {
      app.world.resume();
      app.world.follow(0.08);
      renderStatus();
      setSleepLabel(app.world.mood === 'sleepy');
      bubble.start();
      const fresh = (params as { fresh?: boolean } | undefined)?.fresh;
      if (fresh) setTimeout(() => bubble.say(`Hi! I'm ${app.creatures.active.name}!`, 3000), 500);
      if (!prefs.get('hinted') && app.world.status !== 'failed') {
        hint.hidden = false;
        hintTimer = window.setTimeout(dismissHint, 8000);
      }
      document.addEventListener('pointerdown', onStageTouch, true);
    },
    leave() {
      bubble.stop();
      clearTimeout(hintTimer);
      if (!hint.hidden) { hint.hidden = true; }
      document.removeEventListener('pointerdown', onStageTouch, true);
    },
  };
}
