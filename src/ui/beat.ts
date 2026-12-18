/**
 * The beat-up HUD: Pulp-o-meter, combo counter, comic hit popups, screen-edge flash, the K.O. banner
 * and the per-device controls help. Pure DOM over the 2D room; nothing here swallows pointer
 * events except real buttons, so the hand keeps working everywhere else.
 */
import type { HitResult } from '../core/contracts';
import { sfx } from '../audio';
import type { App } from './app';
import { button } from './components';
import { clear, h, reducedMotion } from './dom';
import { icon, type IconName } from './icons';
import { buzz, prefs } from './platform';

const COMBO_WINDOW_MS = 1500;
const MAX_POPUPS = 9;

const WORDS: Record<HitResult['kind'], { soft: string[]; hard: string[] }> = {
  punch: { soft: ['BOP!', 'BONK!', 'POP!', 'BIFF!'], hard: ['POW!', 'BAM!', 'WHAM!', 'KAPOW!'] },
  slap: { soft: ['WHAP!', 'SLAP!', 'SMACK!'], hard: ['THWACK!', 'KER-SLAP!', 'WHAP!!'] },
  smash: { soft: ['THUD!', 'SPLAT!', 'KLONK!'], hard: ['CRUNCH!', 'SPLAT!!', 'KRAKOOM!'] },
};

export interface BeatStats {
  hits: number;
  bestCombo: number;
  firstHitAt: number;
}

export function isMouseDevice(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function controlsLines(mouse = isMouseDevice()): { icon: IconName; text: string }[] {
  return mouse
    ? [
      { icon: 'fist', text: 'Click to punch' },
      { icon: 'toss', text: 'Drag it to grab & throw' },
      { icon: 'swipe', text: 'Hold & swipe to slap' },
    ]
    : [
      { icon: 'fist', text: 'Tap to punch' },
      { icon: 'toss', text: 'Hold to grab & throw' },
      { icon: 'swipe', text: 'Swipe to slap' },
    ];
}

/** 12-point comic starburst as a CSS clip-path polygon. */
const STARBURST = (() => {
  const pts: string[] = [];
  const n = 12;
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? 50 : 34 + (i % 4 === 1 ? 4 : 0);
    pts.push(`${(50 + Math.cos(a) * r).toFixed(1)}% ${(50 + Math.sin(a) * r).toFixed(1)}%`);
  }
  return `polygon(${pts.join(',')})`;
})();

function damageColor(d: number): string {
  // green (150) -> orange (32) -> red (2)
  const hue = d < 0.5 ? 150 - (d / 0.5) * 118 : 32 - ((d - 0.5) / 0.5) * 30;
  return `hsl(${hue.toFixed(0)} 85% 55%)`;
}

export interface BeatHud {
  /** HUD elements to place in the play screen. */
  readonly meter: HTMLElement;
  readonly combo: HTMLElement;
  readonly layer: HTMLElement;
  /** Holds the K.O. banner; place it last so it sits above the whole HUD. */
  readonly ko: HTMLElement;
  readonly help: HTMLElement;
  readonly stats: BeatStats;
  start(): void;
  stop(): void;
  /** Fresh creature (switch or heal): zero the stats and the meter. */
  reset(): void;
  showHelp(auto: boolean): void;
  toggleHelp(): void;
  heal(): void;
}

export function createBeatHud(app: App): BeatHud {
  // ---- Pulp-o-meter --------------------------------------------------------
  const nameEl = h('span', { class: 'pulp__name' });
  const pctEl = h('span', { class: 'pulp__pct' }, '0%');
  const fill = h('div', { class: 'pulp__fill' });
  const trail = h('div', { class: 'pulp__trail' });
  const grudgeEl = h('p', { class: 'pulp__grudge' });
  const meter = h('div', { class: 'pulp', 'data-testid': 'pulp-meter', role: 'meter', 'aria-label': 'Pulp-o-meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' },
    h('div', { class: 'pulp__head' }, h('span', { class: 'pulp__label' }, 'PULP-O-METER'), nameEl, pctEl),
    h('div', { class: 'pulp__bar' }, trail, fill, h('div', { class: 'pulp__ticks', 'aria-hidden': 'true' })),
    grudgeEl,
  );

  // ---- Combo -----------------------------------------------------------------
  const comboN = h('span', { class: 'combo__n' });
  const combo = h('div', { class: 'combo', 'aria-live': 'off', 'data-testid': 'combo' }, comboN, h('span', { class: 'combo__label' }, 'HIT COMBO!'));

  // ---- Layer: popups, edge flash, KO banner ---------------------------------
  const popups = h('div', { class: 'popups', 'aria-hidden': 'true' });
  const flash = h('div', { class: 'edge-flash', 'aria-hidden': 'true' });
  const koHost = h('div', { class: 'ko-host' });
  const layer = h('div', { class: 'beat-layer' }, flash, popups);
  const setKoOpen = (open: boolean) => {
    koOpen = open;
    koHost.closest('.screen')?.classList.toggle('is-ko', open);
  };

  // ---- Controls help ------------------------------------------------------
  const help = h('div', { class: 'controls-help', hidden: true, 'data-testid': 'controls-help', role: 'note' });

  const stats: BeatStats = { hits: 0, bestCombo: 0, firstHitAt: 0 };
  let comboCount = 0;
  let comboTimer = 0;
  let shown = 0; // displayed damage (smoothed)
  let trailV = 0;
  let trailHold = 0;
  let raf = 0;
  let koOpen = false;
  let helpTimer = 0;
  const unsubs: (() => void)[] = [];
  const pos = { x: 0, y: 0 };

  const renderMeterText = () => {
    const e = app.creatures.active;
    nameEl.textContent = e.name;
    grudgeEl.textContent = e.grudge ? `Crime: ${e.grudge}` : '';
    grudgeEl.hidden = !e.grudge;
  };

  const tick = () => {
    raf = requestAnimationFrame(tick);
    const target = app.world.damage;
    shown += (target - shown) * 0.25;
    if (target < trailV) trailV = target; // healed
    else if (performance.now() > trailHold) trailV += (shown - trailV) * 0.06; // chip-damage trail catches up
    if (Math.abs(target - shown) < 0.001) shown = target;
    fill.style.width = `${(shown * 100).toFixed(1)}%`;
    trail.style.width = `${(Math.max(trailV, shown) * 100).toFixed(1)}%`;
    fill.style.background = damageColor(shown);
    const pct = Math.round(target * 100);
    if (pctEl.textContent !== `${pct}%`) {
      pctEl.textContent = `${pct}%`;
      meter.setAttribute('aria-valuenow', String(pct));
      meter.classList.toggle('is-high', target >= 0.66);
    }
  };

  const restart = (el: HTMLElement, cls: string) => {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  };

  const popup = (r: HitResult) => {
    const s = Math.max(0, Math.min(1, r.strength || 0));
    const pool = s > 0.55 ? WORDS[r.kind].hard : WORDS[r.kind].soft;
    const word = pool[(Math.random() * pool.length) | 0];
    let x = (app.stageBox.left + app.stageBox.right) / 2, y = (app.stageBox.top + app.stageBox.bottom) / 2;
    if (app.world.screenPos(r.point, pos)) { x = pos.x; y = pos.y; }
    x += (Math.random() - 0.5) * 50;
    y += (Math.random() - 0.5) * 30 - 30;
    const size = 26 + s * 46;
    // Keep the starburst inside the room so it never sits on top of the HUD.
    const sb = app.stageBox;
    x = Math.max(sb.left + size * 1.5, Math.min(sb.right - size * 1.5, x));
    y = Math.max(sb.top + size * 1.1, Math.min(sb.bottom - size * 1.1, y));
    const tilt = (Math.random() - 0.5) * 36;
    const el = h('div', {
      class: `popup popup--${r.kind}${s > 0.75 ? ' popup--huge' : ''}`,
      style: `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--size:${size.toFixed(0)}px;--tilt:${tilt.toFixed(1)}deg;--burst:${STARBURST}`,
    }, h('span', { class: 'popup__burst' }), h('span', { class: 'popup__word' }, word));
    popups.appendChild(el);
    while (popups.childElementCount > MAX_POPUPS) popups.firstElementChild?.remove();
    setTimeout(() => el.remove(), 1000);
  };

  const onHit = (r: HitResult) => {
    const now = performance.now();
    if (!stats.firstHitAt) stats.firstHitAt = now;
    stats.hits++;
    comboCount++;
    stats.bestCombo = Math.max(stats.bestCombo, comboCount);
    clearTimeout(comboTimer);
    comboTimer = window.setTimeout(() => {
      combo.classList.remove('is-on');
      comboCount = 0;
    }, COMBO_WINDOW_MS);
    if (comboCount >= 2) {
      comboN.textContent = String(comboCount);
      combo.style.setProperty('--grow', String(Math.min(1.9, 1 + comboCount * 0.045)));
      combo.dataset.tier = comboCount >= 20 ? '3' : comboCount >= 10 ? '2' : '1';
      combo.classList.add('is-on');
      restart(combo, 'is-bump');
    }
    trailHold = now + 450;
    restart(meter, 'is-hit');
    popup(r);
    const s = r.strength || 0;
    if (s > 0.75 || r.ko) {
      restart(flash, 'is-on');
      buzz(r.ko ? [40, 60, 80] : 28);
    } else buzz(12);
    if (r.ko) setTimeout(() => showKo(), reducedMotion() ? 200 : 900);
  };

  // ---- KO banner -----------------------------------------------------------
  const showKo = () => {
    if (koOpen || app.current !== 'play') return;
    setKoOpen(true);
    help.hidden = true;
    const secs = stats.firstHitAt ? (performance.now() - stats.firstHitAt) / 1000 : 0;
    const name = app.creatures.active.name;
    const close = () => {
      setKoOpen(false);
      card.classList.add('is-out');
      setTimeout(() => clear(koHost), 250);
    };
    const stat = (label: string, value: string, testid: string) =>
      h('div', { class: 'ko__stat' }, h('span', { class: 'ko__value', 'data-testid': testid }, value), h('span', { class: 'ko__label' }, label));
    const card = h('div', { class: 'ko', role: 'dialog', 'aria-label': 'Knock out', 'data-testid': 'ko-banner' },
      h('div', { class: 'ko__title', 'aria-hidden': 'true' }, 'K.O.!'),
      h('div', { class: 'card ko__card' },
        h('p', { class: 'ko__sub' }, `${name} has been pulped.`),
        h('div', { class: 'ko__stats' },
          stat('total hits', String(stats.hits), 'ko-hits'),
          stat('best combo', String(stats.bestCombo), 'ko-combo'),
          stat('time to K.O.', `${secs.toFixed(1)}s`, 'ko-time'),
        ),
        h('div', { class: 'ko__actions' },
          button({ label: 'Fresh one', icon: 'heart', variant: 'primary', size: 'md', className: 'btn--block', testid: 'ko-fresh', onClick: () => { close(); hud.heal(); } }),
          button({ label: 'Keep whacking', icon: 'fist', variant: 'pink', size: 'md', className: 'btn--block', testid: 'ko-keep', onClick: close }),
          button({ label: 'Snap another', icon: 'camera', variant: 'ghost', size: 'md', className: 'btn--block', testid: 'ko-snap', onClick: () => { close(); app.go('capture'); } }),
        ),
      ),
    );
    clear(koHost);
    koHost.appendChild(card);
  };

  // ---- Help ------------------------------------------------------------------
  const renderHelp = () => {
    clear(help);
    help.appendChild(h('p', { class: 'controls-help__title' }, 'How to vent'));
    help.appendChild(h('ul', null, controlsLines().map((l) => h('li', null, icon(l.icon, 24), h('span', null, l.text)))));
  };

  const hud: BeatHud = {
    meter, combo, layer, ko: koHost, help, stats,
    start() {
      renderMeterText();
      renderHelp();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
      if (!unsubs.length) {
        unsubs.push(app.world.onHit(onHit));
        unsubs.push(app.creatures.onChange(renderMeterText));
      }
    },
    stop() {
      cancelAnimationFrame(raf);
      unsubs.splice(0).forEach((u) => u());
      clearTimeout(helpTimer);
      help.hidden = true;
      clear(popups);
      clear(koHost);
      setKoOpen(false);
    },
    reset() {
      stats.hits = 0; stats.bestCombo = 0; stats.firstHitAt = 0;
      comboCount = 0;
      combo.classList.remove('is-on');
      shown = trailV = app.world.damage;
      clear(koHost);
      setKoOpen(false);
      renderMeterText();
    },
    showHelp(auto) {
      renderHelp();
      help.hidden = false;
      restart(help, 'is-in');
      clearTimeout(helpTimer);
      if (auto) helpTimer = window.setTimeout(() => { help.hidden = true; }, 9000);
      prefs.set('helpSeen', '1');
    },
    toggleHelp() {
      if (help.hidden) hud.showHelp(false); else help.hidden = true;
    },
    heal() {
      if (app.world.heal()) {
        sfx.heal();
        hud.reset();
        buzz([10, 30, 10]);
      }
    },
  };

  // The player's first punch/slap tucks the help away (they've got it).
  app.world.onHit((r) => {
    if (help.hidden || r.kind === 'smash') return;
    clearTimeout(helpTimer);
    helpTimer = window.setTimeout(() => { help.hidden = true; }, 2500);
  });
  return hud;
}
