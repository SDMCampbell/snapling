/**
 * The training room's readout: a small corner panel like a fighting game's practice mode. Only in the
 * training room. It shows what the beat HUD already counts (no damage model of its own):
 *   HIT    the last hit's damage (share of the Pulp-o-meter, HitResult.damageDealt) and its strength
 *   COMBO  the combo as the HUD counts it, and the damage it has done so far (dims when it runs out)
 *   TOTAL  damage since the last reset, and how many hits
 * The header toggles it down to a small tab (remembered on this device); the reset button zeroes it.
 * Only the two buttons take taps: everything else lets a punch through to the room.
 */
import type { HitResult } from '../core/contracts';
import { roomDef } from '../room/rooms';
import type { App } from './app';
import type { BeatHud } from './beat';
import { h } from './dom';
import { icon } from './icons';
import { prefs } from './platform';
import { TICK_KINDS } from './tools';

export interface TrainingPanel {
  readonly el: HTMLElement;
  start(): void;
  stop(): void;
}

const pct = (d: number) => `${(Math.max(0, d) * 100).toFixed(1)}%`;

export function createTrainingPanel(app: App, hud: BeatHud): TrainingPanel {
  const val = (testid: string) => h('span', { class: 'training__v', 'data-testid': testid }, '–');
  const sub = (testid: string) => h('span', { class: 'training__s', 'data-testid': testid }, '');
  const hitV = val('training-hit'), hitS = sub('training-str');
  const comboV = val('training-combo'), comboS = sub('training-combo-dmg');
  const totalV = val('training-total'), totalS = sub('training-hits');
  const row = (label: string, v: HTMLElement, s: HTMLElement, extra = '') => h('div', { class: `training__row${extra}` }, h('span', { class: 'training__k' }, label), v, s);
  const comboRow = row('COMBO', comboV, comboS, ' training__row--combo');
  const body = h('div', { class: 'training__body', id: 'training-body' },
    row('HIT', hitV, hitS),
    comboRow,
    row('TOTAL', totalV, totalS));

  const toggle = h('button', {
    type: 'button', class: 'training__toggle', 'data-testid': 'training-toggle', 'aria-controls': 'training-body',
    onClick: () => setCollapsed(!collapsed),
  }, h('span', { class: 'training__chev', 'aria-hidden': 'true' }), h('span', { class: 'training__title' }, 'TRAINING'));
  const reset = h('button', {
    type: 'button', class: 'training__reset', 'data-testid': 'training-reset', 'aria-label': 'Reset the training numbers', title: 'Reset the numbers',
    onClick: () => { zero(); render(); },
  }, icon('refresh', 16));
  const el = h('section', { class: 'training', 'aria-label': 'Training readout', 'data-testid': 'training', hidden: true },
    h('div', { class: 'training__head' }, toggle, reset),
    body);

  // ---- the numbers (all from the beat HUD's tally) ---------------------------------------
  let last: { dmg: number; str: number; blocked: boolean } | null = null;
  let combo = 0, comboDmg = 0, comboLive = false, lastCombo = 0;
  let total = 0, hits = 0;
  const zero = () => { last = null; combo = 0; comboDmg = 0; comboLive = false; total = 0; hits = 0; };

  const onTally = ({ hit, combo: n }: { hit: HitResult | null; combo: number }) => {
    if (!hit) { comboLive = false; lastCombo = 0; render(); return; }
    if (hit.blocked) { last = { dmg: 0, str: hit.strength || 0, blocked: true }; render(); return; }
    // a new counted hit (tick tools send their follow-up ticks with the same combo: those add to the last hit)
    const counted = n !== lastCombo;
    if (n === 1 && lastCombo !== 1) comboDmg = 0;
    lastCombo = n;
    const d = Math.max(0, hit.damageDealt || 0);
    // a harmless tick (soap, a spray, a tickle) doesn't wipe the last real hit off the HIT line
    if (d === 0 && TICK_KINDS.has(hit.kind) && last && !last.blocked && last.dmg > 0) {
      if (counted) hits++;
      combo = n; comboLive = true; render(); return;
    }
    if (counted || !last || last.blocked) { last = { dmg: d, str: hit.strength || 0, blocked: false }; hits++; }
    else { last.dmg += d; last.str = Math.max(last.str, hit.strength || 0); }
    combo = n;
    comboLive = true;
    comboDmg += d;
    total += d;
    render();
  };

  const render = () => {
    if (!last) { hitV.textContent = '–'; hitS.textContent = ''; }
    else if (last.blocked) { hitV.textContent = 'BLOCK'; hitS.textContent = ''; }
    else { hitV.textContent = pct(last.dmg); hitS.textContent = `str ${Math.round(last.str * 100)}`; }
    comboV.textContent = combo ? String(combo) : '–';
    comboS.textContent = combo ? pct(comboDmg) : '';
    comboRow.classList.toggle('is-done', !comboLive && combo > 0);
    totalV.textContent = pct(total);
    totalS.textContent = `${hits} hit${hits === 1 ? '' : 's'}`;
  };

  // ---- collapse (a small tab) ------------------------------------------------------------
  let collapsed = prefs.get('trainingPanel') === 'min';
  const setCollapsed = (v: boolean) => {
    collapsed = v;
    el.classList.toggle('is-min', v);
    toggle.setAttribute('aria-expanded', String(!v));
    toggle.setAttribute('aria-label', v ? 'Show the training readout' : 'Hide the training readout');
    if (v) prefs.set('trainingPanel', 'min'); else prefs.remove('trainingPanel');
  };
  setCollapsed(collapsed);

  // ---- only in the training room ------------------------------------------------------------
  const sync = () => {
    const on = !!roomDef(app.world.room).training;
    if (on && el.hidden) { zero(); render(); }
    el.hidden = !on;
  };
  // ---- fade out of the way when the creature is knocked behind the panel ---------------------
  const bp = { x: 0, y: 0 };
  const fx = { l: 0, t: 0, r: 0, b: 0 };
  let raf = 0, behind = false;
  const watch = () => {
    raf = requestAnimationFrame(watch);
    if (el.hidden) return;
    const b = el.getBoundingClientRect(), m = 28;
    let on = app.world.bodyScreenPos(bp) && bp.x > b.left - m && bp.x < b.right + m && bp.y > b.top - m && bp.y < b.bottom + m;
    // a big tool effect passing behind it (a falling anvil, a black hole) fades it too
    const g = app.world.game as { canvas?: HTMLCanvasElement; toolEffectRect?: (o: typeof fx) => boolean } | null;
    if (!on && g?.toolEffectRect?.(fx) && g.canvas) {
      const c = g.canvas.getBoundingClientRect();
      on = fx.l + c.left < b.right && fx.r + c.left > b.left && fx.t + c.top < b.bottom && fx.b + c.top > b.top;
    }
    if (on !== behind) { behind = on; el.classList.toggle('is-behind', on); }
  };
  let unsubs: (() => void)[] = [];
  render();
  return {
    el,
    start() {
      if (unsubs.length) return;
      unsubs = [hud.onTally(onTally), app.world.onRoom(sync), () => cancelAnimationFrame(raf)];
      raf = requestAnimationFrame(watch);
      sync();
    },
    stop() {
      unsubs.splice(0).forEach((u) => u());
      el.hidden = true;
    },
  };
}
