/**
 * First-play coach: teaches one move at a time, in the room, next to the creature, instead of a big
 * help card over the room. Punch -> grab it into the cannon -> slap -> toolbox, each step advancing when the
 * player actually does it (or after a while, so nobody gets stuck). A compact pill sits at the top of
 * the room; a pulsing target ring with a little gesture glyph follows the creature. Skippable; shown
 * once per device (the ? button still opens the full controls help).
 */
import type { HandEvent, HitResult, ToolId } from '../core/contracts';
import type { PropEvent } from '../room/props';
import type { App } from './app';
import { isMouseDevice } from './beat';
import { clear, h, reducedMotion } from './dom';
import { icon, type IconName } from './icons';
import { prefs } from './platform';
import { roomDef, type RoomId } from '../room/rooms';
import { TICK_KINDS, TOOL_TEACH } from './tools';

type StepId = 'punch' | 'cannon' | 'slap' | 'tools';
interface Step { id: StepId; icon: IconName; touch: string; mouse: string; ring: boolean; timeout: number }

const STEPS: Step[] = [
  { id: 'punch', icon: 'fist', touch: 'Tap {name} to punch!', mouse: 'Click {name} to punch!', ring: true, timeout: 25000 },
  // v22: the grab is taught by stuffing it into the cannon (the first BOOM comes in the first minute);
  // in the other rooms, into that room's attraction ({thing})
  { id: 'cannon', icon: 'toss', touch: 'Hold {name} and drop it in {thing}!', mouse: 'Drag {name} into {thing} and let go!', ring: true, timeout: 25000 },
  { id: 'slap', icon: 'swipe', touch: 'Swipe across {name} to slap!', mouse: 'Hold the button, swipe across to slap!', ring: true, timeout: 20000 },
  { id: 'tools', icon: 'toolbox', touch: 'More ways to vent: open Tools', mouse: 'More ways to vent: Tools (or press T)', ring: false, timeout: 9000 },
];
const PUNCHES = 3;

export interface Coach {
  /** Pill + ring; place them in the play screen (above the room, below modals). */
  readonly el: HTMLElement;
  readonly active: boolean;
  /** Start if the player hasn't finished (or skipped) the coach on this device. Returns true if started. */
  maybeStart(): boolean;
  /**
   * The first visit to a room (other than the playroom, which the coach itself teaches): a one-time
   * tip pointing at its attraction. Does nothing while the coach runs or once seen. Returns true if shown.
   */
  roomHint(id: RoomId): boolean;
  /**
   * A tool's first equip on this device (not the bare hand): the gesture ring with the tool's own glyph follows
   * the creature (no pill: the equip tag says the how-to) until the tool lands a hit, the tool changes, or 6 s
   * pass. Does nothing while the coach or a room tip runs. Returns true if shown.
   */
  toolHint(id: ToolId): boolean;
  stop(): void;
}

export function createCoach(app: App, opts: { toolboxButton: HTMLElement; toolboxOpen: () => boolean; belt?: HTMLElement }): Coach {
  const beltShown = () => !!opts.belt && opts.belt.offsetParent !== null;
  const text = h('span', { class: 'coach__text' });
  const glyph = h('span', { class: 'coach__glyph', 'aria-hidden': 'true' });
  const dots = h('span', { class: 'coach__dots', 'aria-hidden': 'true' }, STEPS.map(() => h('i')));
  const skip = h('button', { type: 'button', class: 'coach__skip', 'aria-label': 'Skip the tips', 'data-testid': 'coach-skip', onClick: () => finish(true) }, icon('close', 18));
  const pill = h('div', { class: 'coach__pill', role: 'status', 'aria-live': 'polite', 'data-testid': 'coach' }, glyph, text, dots, skip);
  const ringGlyph = h('span', { class: 'coach-ring__glyph' });
  const ring = h('div', { class: 'coach-ring', 'aria-hidden': 'true' }, h('span', { class: 'coach-ring__pulse' }), ringGlyph);
  // the cannon step: a target on the cannon's mouth, and the glyph drags from the creature to it
  const target = h('div', { class: 'coach-target', 'aria-hidden': 'true', hidden: true, 'data-testid': 'coach-target' }, h('span', { class: 'coach-target__pulse' }), h('span', { class: 'coach-target__dot' }));
  const el = h('div', { class: 'coach', hidden: true }, pill, ring, target);
  const tpos = { x: 0, y: 0 };
  let throwsMissed = 0;

  let step = -1;
  let punches = 0;
  let tickCount = 0;
  /** A tool's first-equip ring is up (toolHint). */
  let toolHintOn = false;
  let raf = 0;
  let stepTimer = 0;
  let unsubs: (() => void)[] = [];
  const pos = { x: 0, y: 0 };

  const name = () => app.creatures.active.name;
  const thing = () => roomDef(app.world.room).target;
  /** The step's line, with the creature's current name (re-run after a rename or creature switch). */
  const renderText = () => {
    if (hint) { renderHint(); return; }
    if (step < 0) return;
    const s = STEPS[step];
    const teach = TOOL_TEACH[app.world.game?.tool ?? 'hand'] ?? TOOL_TEACH.hand;
    // the first step teaches whatever is in your hand (a slingshot isn't tapped to punch)
    const line = s.id === 'punch' ? (isMouseDevice() ? teach.mouse : teach.touch)
      : s.id === 'tools' && beltShown() ? 'More ways to vent: tap a tool below!' : (isMouseDevice() ? s.mouse : s.touch);
    text.textContent = line.replace('{name}', name()).replace('{thing}', thing());
  };
  /** The gesture glyph for a tool (the ring on the creature and the pill's icon). */
  const glyphFor = (id: ToolId): IconName => {
    const g = (TOOL_TEACH[id] ?? TOOL_TEACH.hand).glyph;
    return g === 'tap' ? (isMouseDevice() ? 'fist' : 'finger') : g;
  };
  const setPunchGlyph = () => {
    if (step < 0 || STEPS[step].id !== 'punch') return;
    const g = glyphFor(app.world.game?.tool ?? 'hand');
    clear(glyph); glyph.appendChild(icon(g, 22));
    clear(ringGlyph); ringGlyph.appendChild(icon(g, 26));
    ring.dataset.glyph = (TOOL_TEACH[app.world.game?.tool ?? 'hand'] ?? TOOL_TEACH.hand).glyph;
  };
  // --- the one-time room tip ---
  let hint: RoomId | null = null;
  let hintTimer = 0;
  const renderHint = () => {
    if (!hint) return;
    const def = roomDef(hint);
    text.textContent = isMouseDevice() ? `${def.name}! Drag ${name()} into ${def.target}.` : `${def.name}! Hold ${name()} and drop it in ${def.target}.`;
  };
  const endHint = () => {
    if (!hint) return;
    hint = null;
    clearTimeout(hintTimer);
    if (step < 0) api.stop();
  };

  /** A room with nothing to carry it into (the training room) skips the grab step. */
  const noThing = () => !roomDef(app.world.room).attractions.length;
  const show = (i: number) => {
    if (STEPS[i].id === 'cannon' && noThing() && i + 1 < STEPS.length) i++;
    step = i;
    const s = STEPS[i];
    clearTimeout(stepTimer);
    stepTimer = window.setTimeout(() => advance(s.id), s.timeout);
    clear(glyph); glyph.appendChild(icon(s.icon, 22));
    renderText();
    [...dots.children].forEach((d, j) => d.classList.toggle('is-on', j <= i));
    clear(ringGlyph);
    ringGlyph.appendChild(icon(s.id === 'punch' ? (isMouseDevice() ? 'fist' : 'finger') : s.icon, 26));
    ring.dataset.step = s.id;
    el.dataset.step = s.id;
    delete ring.dataset.glyph;
    setPunchGlyph();
    ring.hidden = !s.ring;
    target.hidden = s.id !== 'cannon';
    throwsMissed = 0;
    opts.toolboxButton.classList.toggle('is-coach', s.id === 'tools' && !beltShown());
    opts.belt?.classList.toggle('is-coach', s.id === 'tools');
    pill.classList.remove('is-in'); void pill.offsetWidth; pill.classList.add('is-in');
  };

  const advance = (id: StepId) => {
    if (step < 0 || STEPS[step].id !== id) return;
    if (step + 1 < STEPS.length) show(step + 1);
    else finish(false);
  };

  const onHit = (r: HitResult) => {
    if (step < 0) return;
    const id = STEPS[step].id;
    // the first step: any hit the equipped tool lands counts (ticks once per burst, roughly: every 4th tick)
    if (id === 'punch' && r.kind !== 'smash' && r.tool === (app.world.game?.tool ?? r.tool)) {
      if (!TICK_KINDS.has(r.kind) || ++tickCount % 4 === 1) { if (++punches >= PUNCHES) advance('punch'); }
    }
    else if (id === 'slap' && (r.kind === 'slap' || r.kind === 'whip')) advance('slap');
  };
  const onHand = (e: HandEvent) => {
    if (step < 0) return;
    // thrown somewhere else twice: they've got the grab; move on (the cannon is still there)
    if (STEPS[step].id === 'cannon' && e.type === 'throw') setTimeout(() => { if (step >= 0 && STEPS[step].id === 'cannon' && ++throwsMissed >= 2) advance('cannon'); }, 400);
  };
  const onProps = (e: PropEvent) => {
    const loaded = (e.type === 'cannon' || e.type === 'gadget') && e.phase === 'load';
    if (hint && loaded) { setTimeout(endHint, 1400); return; }
    if (step < 0) return;
    if (STEPS[step].id === 'cannon' && loaded) setTimeout(() => advance('cannon'), 1600);
  };

  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (toolHintOn) {
      if (app.world.bodyScreenPos(pos)) ring.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
      return;
    }
    if (hint && step < 0) {
      if (app.world.bodyScreenPos(pos)) ring.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
      if (app.world.attractionScreenPos(tpos)) {
        target.hidden = false;
        target.style.transform = `translate(${tpos.x.toFixed(1)}px, ${tpos.y.toFixed(1)}px)`;
        ring.style.setProperty('--to-x', `${(tpos.x - pos.x).toFixed(0)}px`);
        ring.style.setProperty('--to-y', `${(tpos.y - pos.y).toFixed(0)}px`);
      } else target.hidden = true;
      return;
    }
    if (step < 0) return;
    if (STEPS[step].id === 'tools' && opts.toolboxOpen()) { advance('tools'); return; }
    if (!ring.hidden && app.world.bodyScreenPos(pos)) {
      ring.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
    }
    if (STEPS[step].id === 'cannon' && target.hidden && app.world.attractionScreenPos(tpos)) target.hidden = false;
    if (!target.hidden) {
      if (app.world.attractionScreenPos(tpos)) {
        target.style.transform = `translate(${tpos.x.toFixed(1)}px, ${tpos.y.toFixed(1)}px)`;
        ring.style.setProperty('--to-x', `${(tpos.x - pos.x).toFixed(0)}px`);
        ring.style.setProperty('--to-y', `${(tpos.y - pos.y).toFixed(0)}px`);
      } else target.hidden = true;
    }
  };

  function finish(skipped: boolean) {
    if (hint) { endHint(); return; }
    prefs.set('coachDone', '1');
    prefs.set('helpSeen', '1');
    clearTimeout(stepTimer);
    opts.toolboxButton.classList.remove('is-coach');
    opts.belt?.classList.remove('is-coach');
    ring.hidden = true;
    target.hidden = true;
    step = -1;
    if (skipped) { api.stop(); return; }
    clear(glyph); glyph.appendChild(icon('check', 22));
    text.textContent = "You've got it. Go wild!";
    [...dots.children].forEach((d) => d.classList.add('is-on'));
    skip.hidden = true;
    setTimeout(() => api.stop(), reducedMotion() ? 1200 : 2200);
  }

  const api: Coach = {
    el,
    get active() { return step >= 0; },
    maybeStart() {
      if (prefs.get('coachDone')) return false;
      api.stop();
      punches = 0;
      tickCount = 0;
      skip.hidden = false;
      el.hidden = false;
      unsubs = [app.world.onHit(onHit), app.world.onHand(onHand), app.world.onProps(onProps), app.world.onTool(() => { if (step >= 0 && STEPS[step].id === 'punch') { renderText(); setPunchGlyph(); } else advance('tools'); }), app.creatures.onChange(renderText), app.world.onRoom(() => { if (step >= 0 && STEPS[step].id === 'cannon' && noThing()) advance('cannon'); else renderText(); })];
      raf = requestAnimationFrame(tick);
      show(0);
      return true;
    },
    roomHint(id) {
      if (step >= 0 || id === 'playroom') return false;
      const key = `roomHint.${id}`;
      if (prefs.get(key)) return false;
      if (!roomDef(id).attractions.length) return false;
      prefs.set(key, '1');
      api.stop();
      hint = id;
      skip.hidden = false;
      el.hidden = false;
      el.classList.add('coach--hint');
      dots.hidden = true;
      clear(glyph); glyph.appendChild(icon('toss', 22));
      clear(ringGlyph); ringGlyph.appendChild(icon('toss', 26));
      ring.dataset.step = 'cannon';
      ring.hidden = false;
      renderHint();
      unsubs = [app.world.onProps(onProps), app.creatures.onChange(renderText), app.world.onRoom((r) => { if (r !== hint) endHint(); })];
      raf = requestAnimationFrame(tick);
      clearTimeout(hintTimer);
      hintTimer = window.setTimeout(endHint, 14000);
      pill.classList.remove('is-in'); void pill.offsetWidth; pill.classList.add('is-in');
      return true;
    },
    toolHint(id) {
      if (step >= 0 || hint || id === 'hand' || !TOOL_TEACH[id]) return false;
      const key = `toolHint.${id}`;
      if (prefs.get(key)) return false;
      prefs.set(key, '1');
      api.stop();
      el.hidden = false;
      el.classList.add('coach--ring-only');
      toolHintOn = true;
      clear(ringGlyph); ringGlyph.appendChild(icon(glyphFor(id), 26));
      ring.dataset.step = 'tool';
      ring.dataset.glyph = TOOL_TEACH[id].glyph;
      ring.hidden = false;
      const end = () => api.stop();
      unsubs = [
        app.world.onHit((r) => { if (r.tool === id && r.kind !== 'smash') end(); }),
        app.world.onTool((t) => { if (t !== id) end(); }),
        app.world.onRoom(end),
      ];
      raf = requestAnimationFrame(tick);
      clearTimeout(hintTimer);
      hintTimer = window.setTimeout(end, 6000);
      return true;
    },
    stop() {
      cancelAnimationFrame(raf);
      el.classList.remove('coach--ring-only');
      toolHintOn = false;
      delete el.dataset.step;
      delete ring.dataset.glyph;
      clearTimeout(stepTimer);
      clearTimeout(hintTimer);
      hint = null;
      el.classList.remove('coach--hint');
      dots.hidden = false;
      unsubs.splice(0).forEach((u) => u());
      opts.toolboxButton.classList.remove('is-coach');
      opts.belt?.classList.remove('is-coach');
      step = -1;
      target.hidden = true;
      el.hidden = true;
    },
  };
  return api;
}
