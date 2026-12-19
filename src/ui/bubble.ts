/**
 * Speech bubble that floats above the creature's head (projected from the room every frame),
 * falling back to a fixed spot near the top when the live room isn't available.
 */
import type { Mood } from '../core/contracts';
import { planBabble, sfx, voiceFor, type BabblePlan } from '../audio';
import type { App } from './app';
import { h, reducedMotion } from './dom';
import { TEMPER_LINES, TEMPERS, temperOf } from '../core/temper';

export const MOOD_LINES: Record<Mood, string[] | null> = {
  idle: null,
  curious: ["Ooh, what's that?", 'Hm? Hello?', 'Whatcha doing?'],
  happy: ['Wheee!', 'Hehe, again!', 'Best day ever!'],
  dizzy: ['Woah... wobbly', 'Room is spinny', '@#%&!'],
  scared: ['Put me dooown!', 'Eek!', 'Too high!'],
  sleepy: ['Zzz...', 'Five more minutes...'],
  hurt: ['Ow!', 'Not the face!', 'Hey!!', 'Owie...', 'Rude!'],
  angry: ['Is that all you got?!', 'My grandma hits harder!', 'Bring it!', 'You call that a punch?', "I'm not even dented!"],
  ko: ['@#%&...', 'Mommy...?', 'I see stars...', 'Tell my toaster I loved it...'],
  shocked: ['BZZZT-OW!', 'M-m-my t-t-teeth!', 'I can taste colours!', 'Not the zappy thing!'],
  giggly: ['Hee hee, stop!', 'Not the tickles!', 'Hahaha no fair!', "I'm not ticklish! Hee!"],
  soggy: ['Ugh... soggy.', 'I am MOIST.', 'Brrr...', "I'm gonna get you for that."],
};

/** Taunts that reference the player's grudge ("what did it do to you?"). `$` = the grudge. */
const GRUDGE_TAUNTS = [
  'Is this about "$"?',
  '"$"? I regret nothing!',
  'Still mad about "$"? Ha!',
  '"$" was worth it!',
  "I'd \"$\" again!",
];
const GRUDGE_SORRY = ['Okay okay, sorry about "$"!', 'I promise: no more "$"...'];

function grudgeLine(grudge: string, sorry: boolean): string {
  const g = grudge.length > 34 ? grudge.slice(0, 32).trimEnd() + '...' : grudge;
  const pool = sorry ? GRUDGE_SORRY : GRUDGE_TAUNTS;
  return pool[(Math.random() * pool.length) | 0].replace('$', g);
}

export interface SayOpts {
  /** How the line is voiced (defaults to the creature's current mood). */
  mood?: Mood;
  /** Wait this long (ms) before the line starts (e.g. after the K.O. bell). */
  delay?: number;
}

export interface Bubble {
  readonly el: HTMLElement;
  start(): void;
  stop(): void;
  /** Show a line over the creature's head; it types out while the creature says it aloud. */
  say(text: string, ms?: number, opts?: SayOpts): void;
  hide(): void;
}

export function createBubble(app: App, opts: { followMood: boolean; topFallback?: number; minTop?: number | (() => number) }): Bubble {
  // Typewriter: the full line is laid out from the start (so the bubble never resizes); the part
  // not yet spoken is invisible. Screen readers get the whole line once, from the sr-only copy.
  const said = h('span', { class: 'bubble__said' });
  const rest = h('span', { class: 'bubble__rest' });
  const srText = h('span', { class: 'sr-only' });
  const text = h('span', { class: 'bubble__text', 'aria-hidden': 'true' }, said, rest);
  const line = h('span', { class: 'bubble__line' }, text, srText);
  const el = h('div', { class: 'bubble', 'aria-live': 'polite', 'data-testid': 'mood-bubble' }, line);
  let typing: { line: string; plan: BabblePlan; start: number; shown: number } | null = null;
  let showTimer = 0;
  let raf = 0;
  let hideTimer = 0;
  let unsub: (() => void) | null = null;
  const pos = { x: 0, y: 0 };
  let sx = -1, sy = -1;

  const type = () => {
    if (!typing) return;
    const t = (performance.now() - typing.start) / 1000;
    let n = 0;
    for (const syl of typing.plan.syllables) { if (syl.at <= t) n = syl.reveal; else break; }
    if (t >= typing.plan.dur) n = typing.line.length;
    if (n !== typing.shown) {
      // Each spoken syllable gives the bubble a little bump, so you "see" the voice with sound off.
      if (n < typing.line.length && typing.shown >= 0) { line.classList.remove('is-blip'); void line.offsetWidth; line.classList.add('is-blip'); }
      typing.shown = n;
      said.textContent = typing.line.slice(0, n);
      rest.textContent = typing.line.slice(n);
    }
    if (n >= typing.line.length) typing = null;
  };

  const place = () => {
    raf = requestAnimationFrame(place);
    type();
    if (!el.classList.contains('is-on')) return;
    let x: number, y: number;
    if (app.world.headScreenPos(pos)) { x = pos.x; y = pos.y; }
    else {
      // No live room: perch on the 2D stand-in if it's showing, else a fixed spot.
      const img = document.querySelector<HTMLElement>('.stage-fallback:not([hidden]) .stage-fallback__img');
      const r = img?.getBoundingClientRect();
      if (r && r.height > 0) { x = r.left + r.width / 2; y = r.top + r.height * 0.08; }
      else { x = window.innerWidth / 2; y = window.innerHeight * (opts.topFallback ?? 0.3); }
    }
    const w = el.offsetWidth, hh = el.offsetHeight;
    const margin = 12;
    x = Math.max(margin + w / 2, Math.min(window.innerWidth - margin - w / 2, x));
    const minTop = typeof opts.minTop === 'function' ? opts.minTop() : opts.minTop ?? 84;
    y = Math.max(hh + minTop, Math.min(window.innerHeight - 160, y));
    // Smooth a little so it floats instead of jittering with the jelly.
    sx = sx < 0 ? x : sx + (x - sx) * 0.25;
    sy = sy < 0 ? y : sy + (y - sy) * 0.25;
    el.style.transform = `translate3d(${(sx - w / 2).toFixed(1)}px, ${(sy - hh).toFixed(1)}px, 0)`;
  };

  const say = (t: string, ms = 3200, o: SayOpts = {}) => {
    const name = app.creatures.active.name;
    const mood = o.mood ?? app.world.mood ?? 'idle';
    const delay = Math.max(0, o.delay ?? 0);
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    sfx.hush();
    const show = () => {
      // The creature says it aloud (if sound is on); the text types out in step with the syllables.
      const pace = TEMPERS[temperOf(app.world.model)].pace;
      const plan = sfx.speak(t, name, mood, 0, pace) ?? planBabble(t, mood, voiceFor(name, 1).pace * pace);
      el.dataset.mood = mood;
      srText.textContent = t;
      if (reducedMotion()) { typing = null; said.textContent = t; rest.textContent = ''; }
      else { typing = { line: t, plan, start: performance.now(), shown: -1 }; said.textContent = ''; rest.textContent = t; type(); }
      el.classList.remove('is-on');
      void el.offsetWidth; // restart pop animation
      el.classList.add('is-on');
      // Stay up long enough to read after the last word lands.
      const hold = ms > 0 ? Math.max(ms, plan.dur * 1000 + 1300) : 0;
      if (hold > 0) hideTimer = window.setTimeout(() => el.classList.remove('is-on'), hold);
    };
    if (delay > 0) showTimer = window.setTimeout(show, delay);
    else show();
  };

  let lastSaid = 0;
  const onMood = (m: Mood) => {
    const lines = MOOD_LINES[m];
    if (!lines) return;
    const now = performance.now();
    // During a flurry the mood flips hurt/angry constantly: don't strobe the bubble.
    if ((m === 'hurt' || m === 'angry') && now - lastSaid < 1400) return;
    lastSaid = now;
    const grudge = app.creatures.active.grudge;
    // Its temper (from its photo) has its own lines for the big moods.
    const own = TEMPER_LINES[temperOf(app.world.model)][m as 'hurt' | 'angry' | 'ko'];
    const pool = own && Math.random() < 0.75 ? own : lines;
    let line = pool[(Math.random() * pool.length) | 0];
    if (grudge && (m === 'angry' || m === 'hurt') && Math.random() < 0.35) line = grudgeLine(grudge, m === 'hurt' && Math.random() < 0.4);
    // K.O.: the line comes after the ring-side bell, slow and slurred.
    say(line, m === 'sleepy' || m === 'ko' ? (m === 'ko' ? 4500 : 0) : 2600, { mood: m, delay: m === 'ko' ? 1100 : 0 });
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
      clearTimeout(showTimer);
      typing = null;
      sfx.hush();
      el.classList.remove('is-on');
    },
    say,
    hide() { clearTimeout(hideTimer); clearTimeout(showTimer); typing = null; sfx.hush(); el.classList.remove('is-on'); },
  };
}
