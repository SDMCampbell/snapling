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
import { openRoomPicker } from '../roompicker';
import { roomDef, type AttractionId } from '../../room/rooms';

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
  // Stuffed into the cannon (or any gadget): it protests from inside.
  const CANNON_LINES = ['Wait. WAIT!', 'Not the cannon!', 'Let me OUT!', "It's dark in here!", 'Mmmf! MMMF!'];
  const GADGET_LINES: Record<Exclude<AttractionId, 'cannon'>, { load: string[]; after: string[] }> = {
    washer: { load: ['Not the spin cycle!', "I'm dry-clean only!", 'Wait, is that bleach?!'], after: ['Bleurgh...', 'Everything is spinning...', 'I smell like lavender now.'] },
    toaster: { load: ["I'm not bread!", 'Why is it getting warm?', 'Hey! No! Not the slot!'], after: ['Golden brown...', 'My head hurts.', 'Toasty. Rude.'] },
    microwave: { load: ['Ding? What ding?!', "It's getting HOT in here!", 'Not on HIGH!'], after: ['*cough*', 'Extra crispy...', 'I glow now.'] },
    press: { load: ['What does this lever do?', 'Uh oh.', 'Wait, I can explain!'], after: ['I am a pancake.', 'Flat. Thanks.', 'Ow. Flatly.'] },
  };
  let cannonLine = 0, gadgetLine = 0;
  app.world.onProps((e) => {
    if (app.current !== 'play') return;
    if (e.type === 'cannon' && e.phase === 'load') bubble.say(CANNON_LINES[cannonLine++ % CANNON_LINES.length], 1300, { mood: 'scared' });
    else if (e.type === 'gadget' && e.gadget !== 'cannon') {
      const lines = GADGET_LINES[e.gadget];
      if (e.phase === 'load') bubble.say(lines.load[gadgetLine++ % lines.load.length], 1500, { mood: 'scared' });
      else if (e.phase === 'payoff') setTimeout(() => { if (app.current === 'play') bubble.say(lines.after[gadgetLine++ % lines.after.length], 1900, { mood: 'dizzy' }); }, 1100);
    }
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
  // Rooms: a door in the top bar opens the picker (R on a keyboard).
  const roomBtn = button({ icon: 'door', size: 'icon', variant: 'secondary', onClick: () => openRooms(), testid: 'room-btn', className: 'room-btn' });
  const roomBtnKey = h('span', { class: 'room-btn__key', 'aria-hidden': 'true' }, 'R');
  roomBtn.appendChild(roomBtnKey);
  const renderRoomBtn = () => {
    const def = roomDef(app.world.room);
    roomBtn.setAttribute('aria-label', `Change room (now: ${def.name})`);
    roomBtn.title = `Room: ${def.name}`;
  };
  renderRoomBtn();
  let pickerOpen = false;
  const openRooms = () => {
    if (pickerOpen || app.current !== 'play') return;
    if (toolbox.isOpen) toolbox.close();
    pickerOpen = true;
    openRoomPicker(app, () => {});
    // the sheet closes itself; track it so R doesn't stack two
    const watch = () => { if (document.querySelector('[data-testid=room-picker]')) requestAnimationFrame(watch); else pickerOpen = false; };
    requestAnimationFrame(watch);
  };
  const onRoomKey = (e: KeyboardEvent) => {
    if (e.key !== 'r' && e.key !== 'R') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target as HTMLElement | null;
    if (t && t.closest('input, textarea, [contenteditable], .modal-root')) return;
    if (document.querySelector('.modal-root')) return;
    e.preventDefault();
    openRooms();
  };
  app.world.onRoom((id) => {
    renderRoomBtn();
    if (app.current !== 'play') return;
    const def = roomDef(id);
    setTimeout(() => {
      if (app.current !== 'play') return;
      bubble.say(id === 'playroom' ? 'Home sweet home.' : `The ${def.name.toLowerCase()}? Why?`, 2000, { mood: 'curious' });
      coach.roomHint(id);
    }, 450);
  });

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
      h('div', { class: 'play-top__end' },
        roomBtn,
        button({ icon: 'grid', size: 'icon', variant: 'secondary', aria: 'Open gallery', onClick: () => app.openGallery(), testid: 'play-gallery' }),
      ),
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
      window.addEventListener('keydown', onRoomKey);
      renderRoomBtn();
      const fresh = (params as { fresh?: boolean } | undefined)?.fresh;
      const grudge = app.creatures.active.grudge;
      if (fresh) setTimeout(() => bubble.say(grudge ? `What? "${grudge.slice(0, 30)}"? Prove it!` : `Hi! I'm ${app.creatures.active.name}!`, 3200, { mood: grudge ? 'angry' : 'happy' }), 500);
      // First play: the coach teaches one move at a time in the room (falls back to the help card).
      if (app.world.status !== 'failed') setTimeout(() => {
        if (app.current !== 'play' || coach.active) return;
        if (!coach.maybeStart() && !prefs.get('helpSeen')) hud.showHelp(true);
        else if (!coach.active) coach.roomHint(app.world.room);
      }, 700);
    },
    leave() {
      window.removeEventListener('keydown', onRoomKey);
      toolbox.detach();
      coach.stop();
      fight.stop();
      bubble.stop();
      hud.stop();
    },
  };
}
