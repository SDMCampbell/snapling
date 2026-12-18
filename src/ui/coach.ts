/**
 * First-play coach: teaches one move at a time, in the room, next to the creature, instead of a big
 * help card over the room. Punch -> grab & throw -> slap -> toolbox, each step advancing when the
 * player actually does it (or after a while, so nobody gets stuck). A compact pill sits at the top of
 * the room; a pulsing target ring with a little gesture glyph follows the creature. Skippable; shown
 * once per device (the ? button still opens the full controls help).
 */
import type { HandEvent, HitResult } from '../core/contracts';
import type { App } from './app';
import { isMouseDevice } from './beat';
import { clear, h, reducedMotion } from './dom';
import { icon, type IconName } from './icons';
import { prefs } from './platform';

type StepId = 'punch' | 'grab' | 'slap' | 'tools';
interface Step { id: StepId; icon: IconName; touch: string; mouse: string; ring: boolean; timeout: number }

const STEPS: Step[] = [
  { id: 'punch', icon: 'fist', touch: 'Tap {name} to punch!', mouse: 'Click {name} to punch!', ring: true, timeout: 25000 },
  { id: 'grab', icon: 'toss', touch: 'Hold {name}, then fling!', mouse: 'Drag {name} and let go to throw!', ring: true, timeout: 20000 },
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
  const el = h('div', { class: 'coach', hidden: true }, pill, ring);

  let step = -1;
  let punches = 0;
  let raf = 0;
  let stepTimer = 0;
  let unsubs: (() => void)[] = [];
  const pos = { x: 0, y: 0 };

  const name = () => app.creatures.active.name;

  const show = (i: number) => {
    step = i;
    const s = STEPS[i];
    clearTimeout(stepTimer);
    stepTimer = window.setTimeout(() => advance(s.id), s.timeout);
    clear(glyph); glyph.appendChild(icon(s.icon, 22));
    text.textContent = (s.id === 'tools' && beltShown() ? 'More ways to vent: tap a tool below!' : (isMouseDevice() ? s.mouse : s.touch)).replace('{name}', name());
    [...dots.children].forEach((d, j) => d.classList.toggle('is-on', j <= i));
    clear(ringGlyph);
    ringGlyph.appendChild(icon(s.id === 'punch' ? (isMouseDevice() ? 'fist' : 'finger') : s.icon, 26));
    ring.dataset.step = s.id;
    ring.hidden = !s.ring;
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
    if (id === 'punch' && (r.kind === 'punch' || r.kind === 'whack')) { if (++punches >= PUNCHES) advance('punch'); }
    else if (id === 'grab' && r.kind === 'smash') advance('grab');
    else if (id === 'slap' && (r.kind === 'slap' || r.kind === 'whip')) advance('slap');
  };
  const onHand = (e: HandEvent) => {
    if (step < 0) return;
    if (STEPS[step].id === 'grab' && e.type === 'throw') advance('grab');
  };

  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (step < 0) return;
    if (STEPS[step].id === 'tools' && opts.toolboxOpen()) { advance('tools'); return; }
    if (!ring.hidden && app.world.bodyScreenPos(pos)) {
      ring.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
    }
  };

  function finish(skipped: boolean) {
    prefs.set('coachDone', '1');
    prefs.set('helpSeen', '1');
    clearTimeout(stepTimer);
    opts.toolboxButton.classList.remove('is-coach');
    opts.belt?.classList.remove('is-coach');
    ring.hidden = true;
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
      skip.hidden = false;
      el.hidden = false;
      unsubs = [app.world.onHit(onHit), app.world.onHand(onHand), app.world.onTool(() => advance('tools'))];
      raf = requestAnimationFrame(tick);
      show(0);
      return true;
    },
    stop() {
      cancelAnimationFrame(raf);
      clearTimeout(stepTimer);
      unsubs.splice(0).forEach((u) => u());
      opts.toolboxButton.classList.remove('is-coach');
      opts.belt?.classList.remove('is-coach');
      step = -1;
      el.hidden = true;
    },
  };
  return api;
}
