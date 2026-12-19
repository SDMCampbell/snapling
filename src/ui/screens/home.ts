/** Home: the creature lives in the room behind; chunky panel with snap / upload / play + gallery strip. */
import type { App, Screen } from '../app';
import { layoutBox, type StageLayout } from '../stagebox';
import { createBubble } from '../bubble';
import { button, toast } from '../components';
import type { CreatureEntry } from '../creatures';
import { clear, h } from '../dom';
import { icon } from '../icons';
import { openTimeline } from '../timeline';

export function wordmark(): HTMLElement {
  const letters = 'Snapling'.split('');
  const colors = ['c1', 'c2', 'c3', 'c4', 'c1', 'c2', 'c3', 'c4'];
  return h('h1', { class: 'wordmark', 'aria-label': 'Snapling' },
    letters.map((l, i) => h('span', { class: `wordmark__l ${colors[i]}`, 'aria-hidden': 'true', style: `--i:${i}` }, l)));
}

export function creatureCard(e: CreatureEntry, opts: { active: boolean; onClick: () => void; extra?: HTMLElement | null; testid?: string }): HTMLElement {
  return h('div', { class: 'ccard' + (opts.active ? ' is-active' : ''), 'data-id': e.id },
    h('button', {
      type: 'button',
      class: 'ccard__btn',
      'aria-label': `${opts.active ? 'Current creature: ' : 'Play with '}${e.name}`,
      'aria-pressed': opts.active ? 'true' : 'false',
      'data-testid': opts.testid ?? 'creature-card',
      onClick: opts.onClick,
    },
    h('span', { class: 'ccard__img' },
      e.portrait ? h('img', { src: e.portrait, alt: '', draggable: 'false', decoding: 'async' }) : icon('sparkle', 36)),
    h('span', { class: 'ccard__name' }, e.name)),
    opts.extra ?? null,
  );
}

export function createHome(app: App): Screen {
  const strip = h('div', { class: 'strip', role: 'list', 'data-testid': 'gallery-strip' });
  const count = h('span', { class: 'strip-head__count' });
  const playLabel = h('span', { class: 'btn__label' });
  const playBtn = h('button', { type: 'button', class: 'btn btn--sky btn--md', 'data-testid': 'play-btn', onClick: () => app.go('play') },
    icon('play'), playLabel);
  const engineChip = h('button', { type: 'button', class: 'chip chip--warn', hidden: true, onClick: () => app.showEngineError(), 'data-testid': 'engine-chip' },
    icon('alert', 20), h('span', null, 'Playroom is napping'));

  const bubble = createBubble(app, { followMood: true, topFallback: 0.3, minTop: 128 });

  const upload = () => app.pickPhoto(false);

  const panel = h('div', { class: 'home-panel' },
    h('div', { class: 'strip-head' },
      h('h2', { class: 'strip-head__title' }, 'Your critters', count),
      h('button', { type: 'button', class: 'link-btn', onClick: () => app.openGallery(), 'data-testid': 'see-all' }, 'See all'),
    ),
    strip,
    button({ label: 'Snap a thing', icon: 'camera', variant: 'primary', size: 'lg', className: 'btn--block snap-btn', onClick: () => app.go('capture'), testid: 'snap-btn' }),
    h('div', { class: 'home-row' },
      button({ label: 'Upload', icon: 'image', variant: 'secondary', size: 'md', aria: 'Upload a photo', onClick: upload, testid: 'upload-btn' }),
      playBtn,
    ),
  );

  const el = h('section', { class: 'screen screen-home', 'aria-label': 'Home', 'data-screen': 'home' },
    h('header', { class: 'home-top' },
      h('div', { class: 'home-brand' }, wordmark(), h('p', { class: 'tagline' }, 'Snap it. Smack it. Feel better.'),
        h('button', { type: 'button', class: 'versions-link', onClick: () => openTimeline(), 'data-testid': 'versions-link' }, icon('history', 16), 'Versions')),
      button({ icon: 'grid', size: 'icon', variant: 'secondary', aria: 'Open gallery', onClick: () => app.openGallery(), testid: 'home-gallery' }),
    ),
    engineChip,
    bubble.el,
    panel,
  );

  const render = () => {
    const entries = app.creatures.entries;
    const active = app.creatures.active;
    clear(strip);
    strip.appendChild(h('div', { class: 'strip__item', role: 'listitem' },
      h('button', { type: 'button', class: 'ccard__btn ccard--add', 'aria-label': 'Make a new creature', onClick: () => app.go('capture'), 'data-testid': 'strip-add' },
        h('span', { class: 'ccard__img' }, icon('plus', 34)), h('span', { class: 'ccard__name' }, 'New'))));
    for (const e of entries) {
      strip.appendChild(h('div', { class: 'strip__item', role: 'listitem' },
        creatureCard(e, {
          active: e.id === active.id,
          onClick: () => {
            if (e.id === app.creatures.activeId) { app.go('play'); return; }
            app.switchCreature(e.id).then(() => bubble.say(`Hi, I'm ${e.name}!`, 2600, { mood: 'happy' }));
          },
        })));
    }
    count.textContent = entries.length > 1 ? String(entries.length) : '';
    playLabel.textContent = `Play with ${active.name}`;
    const failed = app.world.status === 'failed';
    engineChip.hidden = !failed;
  };

  app.creatures.onChange(render);
  app.world.onChange(render);
  render();

  // The room lives above the panel (portrait) or left of it (landscape / desktop, panel docked right).
  const stage = (): StageLayout => {
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const p = layoutBox(panel);
    if (!p.visible) return { top: 0, right: 0, bottom: 0, left: 0, framed: false };
    const docked = p.top < vh * 0.4 && p.left > vw * 0.3;
    if (docked) return { top: 0, right: Math.max(0, vw - p.left + 6), bottom: 0, left: 0, framed: false };
    return { top: 0, right: 0, bottom: Math.max(0, vh - p.top + 6), left: 0, framed: false };
  };

  let greeted = false;
  let memWarned = false;
  return {
    el,
    stage,
    stageWatch: [panel],
    enter() {
      render();
      app.world.resume();
      bubble.start();
      if (!greeted) {
        greeted = true;
        setTimeout(() => { if (app.current === 'home') bubble.say(`Hi, I'm ${app.creatures.active.name}! Go on, poke me!`, 3600, { mood: 'happy' }); }, 1400);
      }
      if (!app.creatures.persistent && !memWarned) {
        memWarned = true;
        toast("Private mode: creatures won't be saved after you leave", 'info', 4200);
      }
    },
    leave() { bubble.stop(); },
  };
}
