/**
 * Speech bubble that floats above the creature's head (projected from 3D every frame),
 * falling back to a fixed spot near the top when 3D isn't available.
 */
import type { Mood } from '../core/contracts';
import type { App } from './app';
import { h } from './dom';

export const MOOD_LINES: Record<Mood, string[] | null> = {
  idle: null,
  curious: ["Ooh, what's that?", 'Hm? Hello?', 'Whatcha doing?'],
  happy: ['Wheee!', 'Hehe, again!', 'Best day ever!'],
  dizzy: ['Woah... wobbly', 'Room is spinny', '@#%&!'],
  scared: ['Put me dooown!', 'Eek!', 'Too high!'],
  sleepy: ['Zzz...', 'Five more minutes...'],
};

export interface Bubble {
  readonly el: HTMLElement;
  start(): void;
  stop(): void;
  say(text: string, ms?: number): void;
  hide(): void;
}

export function createBubble(app: App, opts: { followMood: boolean; topFallback?: number; minTop?: number }): Bubble {
  const text = h('span', { class: 'bubble__text' });
  const el = h('div', { class: 'bubble', 'aria-live': 'polite', 'data-testid': 'mood-bubble' }, text);
  let raf = 0;
  let hideTimer = 0;
  let unsub: (() => void) | null = null;
  const pos = { x: 0, y: 0 };
  let sx = -1, sy = -1;

  const place = () => {
    raf = requestAnimationFrame(place);
    if (!el.classList.contains('is-on')) return;
    let x: number, y: number;
    if (app.world.headScreenPos(pos)) { x = pos.x; y = pos.y; }
    else {
      // No live 3D: perch on the 2D stand-in if it's showing, else a fixed spot.
      const img = document.querySelector<HTMLElement>('.stage-fallback:not([hidden]) .stage-fallback__img');
      const r = img?.getBoundingClientRect();
      if (r && r.height > 0) { x = r.left + r.width / 2; y = r.top + r.height * 0.08; }
      else { x = window.innerWidth / 2; y = window.innerHeight * (opts.topFallback ?? 0.3); }
    }
    const w = el.offsetWidth, hh = el.offsetHeight;
    const margin = 12;
    x = Math.max(margin + w / 2, Math.min(window.innerWidth - margin - w / 2, x));
    y = Math.max(hh + (opts.minTop ?? 84), Math.min(window.innerHeight - 160, y));
    // Smooth a little so it floats instead of jittering with the jelly.
    sx = sx < 0 ? x : sx + (x - sx) * 0.25;
    sy = sy < 0 ? y : sy + (y - sy) * 0.25;
    el.style.transform = `translate3d(${(sx - w / 2).toFixed(1)}px, ${(sy - hh).toFixed(1)}px, 0)`;
  };

  const say = (t: string, ms = 3200) => {
    text.textContent = t;
    el.classList.remove('is-on');
    void el.offsetWidth; // restart pop animation
    el.classList.add('is-on');
    clearTimeout(hideTimer);
    if (ms > 0) hideTimer = window.setTimeout(() => el.classList.remove('is-on'), ms);
  };

  const onMood = (m: Mood) => {
    const lines = MOOD_LINES[m];
    if (!lines) return;
    say(lines[(Math.random() * lines.length) | 0], m === 'sleepy' ? 0 : 3200);
    el.dataset.mood = m;
  };

  return {
    el,
    start() {
      cancelAnimationFrame(raf);
      sx = sy = -1;
      raf = requestAnimationFrame(place);
      if (opts.followMood && !unsub) unsub = app.world.onMood(onMood);
    },
    stop() {
      cancelAnimationFrame(raf);
      unsub?.();
      unsub = null;
      clearTimeout(hideTimer);
      el.classList.remove('is-on');
    },
    say,
    hide() { clearTimeout(hideTimer); el.classList.remove('is-on'); },
  };
}
