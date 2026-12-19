/**
 * Play: the whole 2D room, framed by the beat-up HUD (never covering the room itself).
 *   top:    back · name pill (tap: name + grudge) · gallery · Pulp-o-meter (+ grudge line) · mute / help
 *   bottom: compact tricks (jump / wave / spin) · Fresh (heal)   — a right-hand rail on short landscape screens
 * Popups, combo, edge flash and the K.O. banner live in a pointer-transparent layer.
 */
import { sfx } from '../../audio';
import type { App, Screen } from '../app';
import { createBeatHud } from '../beat';
import { createBubble } from '../bubble';
import { button, errorCard, toast } from '../components';
import { clear, h } from '../dom';
import { icon, type IconName } from '../icons';
import { prefs } from '../platform';
import { layoutBox, type StageLayout } from '../stagebox';
import type { AvatarAction } from '../world';
import { createToolbox } from '../toolbox';
import { createCoach } from '../coach';
import { createFightFx } from '../fight';

const TRICKS: { id: AvatarAction; label: string; icon: IconName }[] = [
  { id: 'jump', label: 'Jump', icon: 'jump' },
  { id: 'wave', label: 'Wave', icon: 'wave' },
  { id: 'spin', label: 'Spin', icon: 'spin' },
];

export function createPlay(app: App): Screen {
  const nameText = h('span', { class: 'namepill__text' });
  const namePill = h('button', {
    type: 'button', class: 'namepill', 'aria-label': 'Edit name and grudge', 'data-testid': 'name-pill',
    onClick: () => app.renameCreature(app.creatures.activeId),
  }, nameText, icon('pencil', 18));

  const bubble = createBubble(app, {
    followMood: true, topFallback: 0.32,
    // Stay inside the room, clear of the top HUD.
    minTop: () => app.stageBox.top + 6,
  });
  const hud = createBeatHud(app);
  const fight = createFightFx(app, bubble);
  const COMEBACKS = ["I'm back! That was a warm-up.", "Round {n}? I've been training!", 'Ha! Missed me?', 'Again? Fine. Bring it!', "Didn't even hurt. Much."];
  hud.onRound((n) => app.world.setRound(n));
  hud.onRound((n) => setTimeout(() => {
    if (app.current === 'play') bubble.say(COMEBACKS[(n - 2) % COMEBACKS.length].replace('{n}', String(n)), 2600, { mood: 'angry' });
  }, 1300));
  // Stuffed into the cannon: it protests from inside the barrel.
  const CANNON_LINES = ['Wait. WAIT!', 'Not the cannon!', 'Let me OUT!', "It's dark in here!", 'Mmmf! MMMF!'];
  let cannonLine = 0;
  app.world.onProps((e) => {
    if (e.type === 'cannon' && e.phase === 'load' && app.current === 'play') bubble.say(CANNON_LINES[cannonLine++ % CANNON_LINES.length], 1300, { mood: 'scared' });
  });
  const toolbox = createToolbox(app);
  const statusBox = h('div', { class: 'play-status' });
  const coach = createCoach(app, {
    toolboxButton: toolbox.dock.querySelector<HTMLElement>('[data-testid=toolbox-btn]') ?? toolbox.dock,
    toolboxOpen: () => toolbox.isOpen,
    belt: toolbox.belt,
  });

  const muteBtn = h('button', {
    type: 'button', class: 'btn btn--secondary btn--round', 'data-testid': 'mute-btn',
    onClick: () => sfx.setMuted(!sfx.muted),
  });
  const renderMute = () => {
    clear(muteBtn);
    muteBtn.appendChild(icon(sfx.muted ? 'mute' : 'volume', 24));
    muteBtn.setAttribute('aria-label', sfx.muted ? 'Sound off (tap to turn on)' : 'Sound on (tap to mute)');
    muteBtn.setAttribute('aria-pressed', sfx.muted ? 'true' : 'false');
  };
  sfx.onMuteChange(renderMute);
  renderMute();
  const helpBtn = button({ icon: 'help', size: 'icon', variant: 'secondary', aria: 'How to play', className: 'btn--round', onClick: () => hud.toggleHelp(), testid: 'help-btn' });

  const trickBtns = TRICKS.map((a) => {
    const b = h('button', {
      type: 'button', class: 'trick', 'aria-label': a.label, title: a.label, 'data-testid': `act-${a.id}`, 'data-buzz': '14',
      onClick: () => doAct(a.id, b),
    }, icon(a.icon, 24), h('span', { class: 'trick__label' }, a.label));
    return b;
  });
  const healBtn = h('button', {
    type: 'button', class: 'btn btn--mint btn--md heal-btn', 'data-testid': 'heal-btn', 'aria-label': 'Fresh one: heal the creature',
    onClick: () => {
      if (!app.world.avatar) return;
      const before = app.world.damage;
      hud.heal();
      if (typeof app.world.avatar.heal !== 'function') toast('Healing is still being invented. Hang tight!', 'info');
      else if (before > 0.05) bubble.say('Good as new!', 2000, { mood: 'happy' });
    },
  }, icon('heart', 24), h('span', { class: 'btn__label' }, 'Fresh'));

  const tricks = h('nav', { class: 'tricks', 'aria-label': 'Tricks' }, trickBtns);
  const bottom = h('div', { class: 'play-bottom' }, toolbox.dock, tricks, healBtn);
  const top = h('header', { class: 'play-top' },
    h('div', { class: 'play-top__row' },
      button({ icon: 'back', size: 'icon', variant: 'secondary', aria: 'Back to home', onClick: () => app.go('home'), testid: 'play-back' }),
      namePill,
      button({ icon: 'grid', size: 'icon', variant: 'secondary', aria: 'Open gallery', onClick: () => app.openGallery(), testid: 'play-gallery' }),
    ),
    h('div', { class: 'play-top__row play-top__row--meter' },
      hud.meter,
      h('div', { class: 'play-side' }, muteBtn, helpBtn),
    ),
  );

  // The room gets everything between the top HUD and the bottom bar (or left of the rail).
  const stage = (): StageLayout => {
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const t = layoutBox(top), b = layoutBox(bottom);
    const gap = 8;
    const rail = b.visible && b.bottom - b.top > b.right - b.left;
    const edge = (side: 'left' | 'right') => Math.max(8, parseFloat(getComputedStyle(top).getPropertyValue(side === 'left' ? 'padding-left' : 'padding-right')) - 4 || 10);
    return {
      top: t.bottom + gap,
      left: edge('left'),
      right: rail ? vw - b.left + gap : edge('right'),
      bottom: rail ? Math.max(10, vh - b.bottom) : vh - b.top + gap,
      framed: true,
    };
  };

  const el = h('section', { class: 'screen screen-play', 'aria-label': 'Play', 'data-screen': 'play' },
    hud.layer,
    fight.el,
    top,
    hud.combo,
    coach.el,
    bubble.el,
    hud.help,
    statusBox,
    bottom,
    toolbox.tag,
    toolbox.belt,
    toolbox.el,
    hud.ko,
  );

  function doAct(action: AvatarAction, btn: HTMLElement) {
    btn.classList.remove('is-pop');
    void btn.offsetWidth;
    btn.classList.add('is-pop');
    app.world.act(action);
  }

  let lastAvatar: unknown = null;
  const renderStatus = () => {
    const w = app.world;
    nameText.textContent = app.creatures.active.name;
    if (w.avatar !== lastAvatar) { lastAvatar = w.avatar; hud.reset(); w.setRound(1); }
    clear(statusBox);
    const live = !!w.avatar;
    bottom.classList.toggle('is-disabled', !live);
    [...trickBtns, healBtn].forEach((b) => b.setAttribute('aria-disabled', live ? 'false' : 'true'));
    if (w.status === 'booting' && !live) {
      statusBox.appendChild(h('div', { class: 'card loading-card', role: 'status' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, 'Setting up the playroom...')));
    } else if (w.status === 'failed') {
      statusBox.appendChild(errorCard({
        title: 'The playroom is napping',
        body: "The playroom couldn't start on this device right now, so here's a picture of your critter instead.",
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

  app.creatures.onChange(() => { if (app.current === 'play') renderStatus(); });
  app.world.onChange(() => { if (app.current === 'play') renderStatus(); });

  return {
    el,
    stage,
    stageWatch: [top, bottom],
    back() {
      if (toolbox.isOpen) { toolbox.close(); return true; }
      return false;
    },
    enter(params) {
      app.world.resume();
      renderStatus();
      hud.start();
      bubble.start();
      fight.start();
      toolbox.attach();
      const fresh = (params as { fresh?: boolean } | undefined)?.fresh;
      const grudge = app.creatures.active.grudge;
      if (fresh) setTimeout(() => bubble.say(grudge ? `What? "${grudge.slice(0, 30)}"? Prove it!` : `Hi! I'm ${app.creatures.active.name}!`, 3200, { mood: grudge ? 'angry' : 'happy' }), 500);
      // First play: the coach teaches one move at a time in the room (falls back to the help card).
      if (app.world.status !== 'failed') setTimeout(() => {
        if (app.current !== 'play' || coach.active) return;
        if (!coach.maybeStart() && !prefs.get('helpSeen')) hud.showHelp(true);
      }, 700);
    },
    leave() {
      toolbox.detach();
      coach.stop();
      fight.stop();
      bubble.stop();
      hud.stop();
    },
  };
}
