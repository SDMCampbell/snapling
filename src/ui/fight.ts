/**
 * The creature fights back (the UI half): while it winds up, a red "GRRR" bubble shakes over its
 * head; hit it in time for a gold COUNTER! starburst; miss the window and it lunges at the glass,
 * which cracks for a moment where it hit. Pure DOM over the room, pointer-transparent.
 */
import type { FightPhase } from '../core/contracts';
import { sfx } from '../audio';
import type { App } from './app';
import type { Bubble } from './bubble';
import { h, reducedMotion } from './dom';
import { buzz, prefs } from './platform';
import { TEMPER_LINES, temperOf } from '../core/temper';

const WINDUP_LINES = ['Grrr...', 'Oh, it is ON.', 'Here I come!', 'Rrraaagh...', "That's it!"];
const COUNTER_LINES = ['Ow ow ow... no fair!', 'How did you...?!', 'Stars... so many stars...', 'Okay, okay! Truce?'];
const LUNGE_LINES = ['Ha! Too slow!', 'Boop! Gotcha!', 'Bet you flinched!', 'Mwahaha!'];
const pick = (a: string[]) => a[(Math.random() * a.length) | 0];
/** Mostly its temper's own line (from its photo), sometimes the shared one. */
const pickFor = (app: App, kind: 'windup' | 'lunge', shared: string[]) => {
  const own = TEMPER_LINES[temperOf(app.world.model)][kind];
  return pick(own && Math.random() < 0.65 ? own : shared);
};

/** Cartoon crack in the "glass" (the screen): radial shards + a ring, drawn once as SVG. */
const CRACK_SVG = (() => {
  const lines: string[] = [];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 2) * 0.2;
    const r1 = 38 + (i % 3) * 9, r2 = 70 + (i % 4) * 7;
    const kx = Math.cos(a + 0.18) * r1 * 0.55, ky = Math.sin(a + 0.18) * r1 * 0.55;
    lines.push(`M0 0 L${kx.toFixed(1)} ${ky.toFixed(1)} L${(Math.cos(a) * r1).toFixed(1)} ${(Math.sin(a) * r1).toFixed(1)} L${(Math.cos(a - 0.1) * r2).toFixed(1)} ${(Math.sin(a - 0.1) * r2).toFixed(1)}`);
  }
  const ring = Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2, r = i % 2 ? 26 : 32;
    return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');
  const d = lines.join(' ');
  return `<svg viewBox="-80 -80 160 160" aria-hidden="true"><g fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + `<path d="${d}" stroke="#2b2238" stroke-width="5"/><polygon points="${ring}" stroke="#2b2238" stroke-width="5"/>`
    + `<path d="${d}" stroke="#fff" stroke-width="2"/><polygon points="${ring}" stroke="#fff" stroke-width="2"/></g></svg>`;
})();

export interface FightFx {
  readonly el: HTMLElement;
  start(): void;
  stop(): void;
}

export function createFightFx(app: App, bubble: Bubble): FightFx {
  const el = h('div', { class: 'fight-layer', 'aria-hidden': 'true' });
  const hint = h('div', { class: 'fight-hint', role: 'status', 'data-testid': 'fight-hint' }, 'Guard up! Slap it or swing a tool!');
  hint.hidden = true;
  let unsub: (() => void) | null = null;
  const timers: number[] = [];
  const later = (ms: number, fn: () => void) => { timers.push(window.setTimeout(fn, ms)); };
  const pos = { x: 0, y: 0 };
  let windups = 0;

  const at = (): { x: number; y: number } => {
    if (app.world.bodyScreenPos(pos)) return { x: pos.x, y: pos.y };
    const sb = app.stageBox;
    return { x: (sb.left + sb.right) / 2, y: (sb.top + sb.bottom) / 2 };
  };

  const onFight = (p: FightPhase) => {
    if (app.current !== 'play') return;
    el.dataset.phase = p;
    if (p === 'windup') {
      windups++;
      bubble.say(pickFor(app, 'windup', WINDUP_LINES), 1400, { mood: 'angry' });
      bubble.el.classList.add('bubble--windup');
      sfx.growl();
      buzz(10);
      // The first wind-up or two: say what to do about it.
      if (windups <= 2 && !prefs.get('counterDone')) { hint.hidden = false; hint.classList.remove('is-in'); void hint.offsetWidth; hint.classList.add('is-in'); }
      return;
    }
    if (p === 'block') {
      // Shown on the hit itself (BLOCKED! popup + tonk); repeat the tip while they're learning.
      if (!prefs.get('counterDone') && hint.hidden) { hint.hidden = false; hint.classList.remove('is-in'); void hint.offsetWidth; hint.classList.add('is-in'); }
      return;
    }
    bubble.el.classList.remove('bubble--windup');
    hint.hidden = true;
    if (p === 'counter') {
      prefs.set('counterDone', '1');
      const { x, y } = at();
      const call = h('div', { class: 'fight-call', 'data-testid': 'fight-counter', style: `left:${x.toFixed(0)}px;top:${(y - 30).toFixed(0)}px` },
        h('span', { class: 'fight-call__burst' }), h('span', { class: 'fight-call__word' }, 'COUNTER!'));
      el.appendChild(call);
      later(1200, () => call.remove());
      sfx.counter();
      buzz([30, 40, 60]);
      bubble.hide();
      later(650, () => { if (app.current === 'play' && app.world.damage < 1) bubble.say(pick(COUNTER_LINES), 2200, { mood: 'dizzy' }); });
    } else if (p === 'lunge') {
      // It hits the glass at the top of its leap.
      later(reducedMotion() ? 0 : 280, () => {
        if (app.current !== 'play') return;
        const { x, y } = at();
        const crack = h('div', { class: 'fight-crack', 'data-testid': 'fight-crack', style: `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--spin:${(Math.random() * 360).toFixed(0)}deg`, html: CRACK_SVG },
          h('span', { class: 'fight-crack__word' }, 'SMACK!'));
        el.appendChild(crack);
        later(1700, () => crack.remove());
        try { app.world.game?.shake(0.6); } catch { /* cosmetic */ }
        sfx.glassHit();
        buzz([20, 30, 40]);
        later(350, () => { if (app.current === 'play') bubble.say(pickFor(app, 'lunge', LUNGE_LINES), 2000, { mood: 'happy' }); });
      });
    } else if (p === 'cancel') {
      bubble.hide();
    }
  };

  return {
    el: h('div', { class: 'fight-host' }, el, hint),
    start() {
      if (!unsub) unsub = app.world.onFight(onFight);
    },
    stop() {
      unsub?.();
      unsub = null;
      timers.splice(0).forEach((t) => clearTimeout(t));
      el.replaceChildren();
      hint.hidden = true;
      bubble.el.classList.remove('bubble--windup');
    },
  };
}
