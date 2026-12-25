/**
 * Play: the whole 2D room, framed by the beat-up HUD (never covering the room itself).
 *   top:    back · name + Pulp-o-meter (one card; tap: name, grudge, eyes) · ⋯ menu (room, critters, move eyes,
 *           sound, calmer hits, help) — on desktop the menu's items sit in the bar instead
 *   bottom: toolbox · tricks bubble (jump / wave / spin pop-up) · Fresh (heal) — a right-hand rail on short
 *           landscape screens; on desktop the tricks sit in the bar
 * On phones the tool belt over the room's floor holds every tool, so the toolbox shrinks to a bubble.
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
import { popMenu } from '../popmenu';
import { calmHits, onCalmHits, setCalmHits } from '../comfort';
import { layoutBox, type StageLayout } from '../stagebox';
import type { AvatarAction } from '../world';
import { createToolbox } from '../toolbox';
import { createCoach } from '../coach';
import { createFightFx } from '../fight';
import { openRoomPicker } from '../roompicker';
import { createTrainingPanel } from '../training';
import { roomDef, type AttractionId } from '../../room/rooms';

const TRICKS: { id: AvatarAction; label: string; icon: IconName }[] = [
  { id: 'jump', label: 'Jump', icon: 'jump' },
  { id: 'wave', label: 'Wave', icon: 'wave' },
  { id: 'spin', label: 'Spin', icon: 'spin' },
];

export function createPlay(app: App): Screen {
  const nameText = h('span', { class: 'namepill__text' });
  const namePill = h('button', {
    type: 'button', class: 'namepill', 'data-testid': 'name-pill',
    onClick: () => app.renameCreature(app.creatures.activeId),
  }, nameText, icon('pencil', 16));

  const bubble = createBubble(app, {
    followMood: true, topFallback: 0.32,
    // Stay inside the room, clear of the top HUD.
    minTop: () => app.stageBox.top + 6,
  });
  const hud = createBeatHud(app);
  const training = createTrainingPanel(app, hud);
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
  // a tool's first equip on this device: its gesture ring on the creature until it's been tried
  app.world.onTool((id) => { if (app.current === 'play') coach.toolHint(id); });

  // ---- The ⋯ menu (phones) / a row of icon buttons (desktop) ------------------------------
  const item = (o: { icon: IconName; label: string; testid: string; onClick: () => void }) => h('button', {
    type: 'button', class: 'hud-item', 'data-testid': o.testid, onClick: o.onClick,
  }, icon(o.icon, 24), h('span', { class: 'hud-item__label' }, o.label));
  const switchKnob = () => h('span', { class: 'hud-item__switch', 'aria-hidden': 'true' }, h('span'));

  // Rooms: a door opens the picker (R on a keyboard).
  const roomLabel = h('span', { class: 'hud-item__label' });
  const roomBtn = h('button', { type: 'button', class: 'hud-item room-btn', 'data-testid': 'room-btn', onClick: () => openRooms() },
    icon('door', 24), roomLabel, h('kbd', { class: 'room-btn__key', 'aria-hidden': 'true' }, 'R'));
  const renderRoomBtn = () => {
    const def = roomDef(app.world.room);
    roomLabel.textContent = `Room: ${def.name}`;
    roomBtn.setAttribute('aria-label', `Room: ${def.name} (change room)`);
    roomBtn.title = `Room: ${def.name} (R)`;
  };
  renderRoomBtn();
  const galleryBtn = item({ icon: 'grid', label: 'Critters', testid: 'play-gallery', onClick: () => app.openGallery() });
  galleryBtn.setAttribute('aria-label', 'Open gallery');
  galleryBtn.title = 'Your critters';
  const eyesBtn = item({ icon: 'eyes', label: 'Move eyes', testid: 'menu-eyes', onClick: () => { void app.editEyes(app.creatures.activeId); } });
  eyesBtn.title = 'Move eyes';
  // pressed = muted (the label stays put; the icon and the switch show the state)
  const muteIco = h('span', { class: 'hud-item__ico' });
  const muteBtn = h('button', {
    type: 'button', class: 'hud-item', 'data-testid': 'mute-btn', 'data-keep-open': true,
    onClick: () => sfx.setMuted(!sfx.muted),
  }, muteIco, h('span', { class: 'hud-item__label' }, 'Mute sound'), switchKnob());
  const renderMute = () => {
    clear(muteIco);
    muteIco.appendChild(icon(sfx.muted ? 'mute' : 'volume', 24));
    muteBtn.setAttribute('aria-pressed', sfx.muted ? 'true' : 'false');
    muteBtn.title = sfx.muted ? 'Sound is off' : 'Sound is on';
  };
  sfx.onMuteChange(renderMute);
  renderMute();
  // "Calmer hits" (also in the help card): impact frames without flashes
  const calmBtn = h('button', {
    type: 'button', class: 'hud-item hud-item--calm', role: 'switch', 'data-testid': 'menu-calm', 'data-keep-open': true,
    onClick: () => setCalmHits(!calmHits(), app.world.game),
  }, icon('sparkle', 24), h('span', { class: 'hud-item__label' }, 'Calmer hits', h('small', null, 'No flashing impact frames')), switchKnob());
  const renderCalm = (on: boolean) => calmBtn.setAttribute('aria-checked', String(on));
  onCalmHits(renderCalm);
  renderCalm(calmHits());
  const helpBtn = item({ icon: 'help', label: 'How to play', testid: 'help-btn', onClick: () => hud.toggleHelp() });
  helpBtn.title = 'How to play';

  const menuPanel = h('div', { class: 'hud-menu', role: 'group', 'aria-label': 'Menu', 'data-testid': 'hud-menu' },
    roomBtn, galleryBtn, eyesBtn, h('hr', { class: 'hud-menu__rule', 'aria-hidden': 'true' }), muteBtn, calmBtn, helpBtn);
  const menuBtn = button({ icon: 'more', size: 'icon', variant: 'secondary', aria: 'Menu: room, critters, eyes, sound, help', className: 'hud-bubble hud-menu-btn', testid: 'hud-menu-btn' });
  const popToggled = () => { top.classList.toggle('has-pop', menu.isOpen); bottom.classList.toggle('has-pop', tricksMenu.isOpen); };
  const menu = popMenu({ button: menuBtn, panel: menuPanel, side: () => 'below', onToggle: popToggled });

  let pickerOpen = false;
  const openRooms = () => {
    if (pickerOpen || app.current !== 'play') return;
    if (toolbox.isOpen) toolbox.close();
    menu.close();
    tricksMenu.close();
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
      bubble.say(id === 'playroom' ? 'Home sweet home.' : def.training ? 'Training mode? Bring it.' : `The ${def.name.toLowerCase()}? Why?`, 2000, { mood: def.training ? 'angry' : 'curious' });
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
    type: 'button', class: 'btn btn--mint btn--md heal-btn', 'data-testid': 'heal-btn', 'aria-label': 'Fresh one: heal the creature', title: 'Fresh one',
    onClick: () => {
      if (!app.world.avatar) return;
      const before = app.world.damage;
      hud.heal();
      if (typeof app.world.avatar.heal !== 'function') toast('Healing is still being invented. Hang tight!', 'info');
      else if (before > 0.05) bubble.say('Good as new!', 2000, { mood: 'happy' });
    },
  }, icon('heart', 24), h('span', { class: 'btn__label' }, 'Fresh'));

  // Tricks: a bubble with a pop-up on phones (it stays open, so you can chain them), a pill on desktop.
  const tricks = h('nav', { class: 'tricks', 'aria-label': 'Tricks', 'data-testid': 'tricks' }, trickBtns);
  const tricksBtn = button({ icon: 'sparkle', size: 'icon', variant: 'secondary', aria: 'Tricks: jump, wave, spin', className: 'hud-bubble tricks-btn', testid: 'tricks-btn' });
  const bottom = h('div', { class: 'play-bottom' }, toolbox.dock, h('span', { class: 'play-bottom__gap' }), tricksBtn, tricks, healBtn);
  const tricksMenu = popMenu({
    button: tricksBtn, panel: tricks, closeOnPick: false, onToggle: popToggled,
    side: () => (getComputedStyle(bottom).flexDirection === 'column' ? 'left' : 'above'),
  });
  const idCard = h('div', { class: 'hud-id' }, namePill, hud.meter);
  const top = h('header', { class: 'play-top' },
    button({ icon: 'back', size: 'icon', variant: 'secondary', aria: 'Back to home', onClick: () => app.go('home'), testid: 'play-back', className: 'hud-bubble' }),
    idCard,
    menuBtn,
    menuPanel,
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
    training.el,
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
    const name = app.creatures.active.name;
    if (nameText.textContent !== name) {
      nameText.textContent = name;
      namePill.setAttribute('aria-label', `${name}: edit name, grudge and eyes`);
      namePill.title = `${name} (tap to edit)`;
    }
    if (w.avatar !== lastAvatar) { lastAvatar = w.avatar; hud.reset(); w.setRound(1); }
    clear(statusBox);
    const live = !!w.avatar;
    bottom.classList.toggle('is-disabled', !live);
    [...trickBtns, healBtn, tricksBtn].forEach((b) => b.setAttribute('aria-disabled', live ? 'false' : 'true'));
    if (!live) tricksMenu.close();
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
      if (menu.isOpen) { menu.close(true); return true; }
      if (tricksMenu.isOpen) { tricksMenu.close(true); return true; }
      if (toolbox.isOpen) { toolbox.close(); return true; }
      return false;
    },
    enter(params) {
      app.world.resume();
      renderStatus();
      hud.start();
      training.start();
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
      menu.close();
      tricksMenu.close();
      window.removeEventListener('keydown', onRoomKey);
      toolbox.detach();
      coach.stop();
      fight.stop();
      bubble.stop();
      training.stop();
      hud.stop();
    },
  };
}
