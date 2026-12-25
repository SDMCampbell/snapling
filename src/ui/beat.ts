/**
 * The beat-up HUD: Pulp-o-meter, combo counter, comic hit popups, screen-edge flash, the K.O. banner
 * and the per-device controls help. Pure DOM over the 2D room; nothing here swallows pointer
 * events except real buttons, so the hand keeps working everywhere else.
 */
import type { AvatarStatus, HitResult, ToolId, ToolInfo } from '../core/contracts';
import type { PropEvent } from '../room/props';
import { sfx } from '../audio';
import type { App } from './app';
import { button } from './components';
import { clear, h, reducedMotion } from './dom';
import { icon, type IconName } from './icons';
import { buzz, prefs } from './platform';
import { howParts, STATUS_KEYS, TICK_KINDS } from './tools';
import { toolIcon } from './toolart';
import { openKoShare } from './share';
import { materialOf, type Material } from '../core/material';
import { calmHits, onCalmHits, setCalmHits } from './comfort';

const COMBO_WINDOW_MS = 1500;
/** The K.O. blow is a finisher: slow motion + a camera punch-in, then the K.O. card. */
const FINISH = { scale: 0.22, slowMs: 850, zoom: 1.45, zoomMs: 1200, cardMs: 1300 };
/** Round 2+ of the same creature: a short snap (no letterbox) instead of the full show, so the loop keeps its pace. */
const FINISH_SHORT = { scale: 0.4, slowMs: 380, zoom: 1.2, zoomMs: 650, cardMs: 650 };
const finishFor = (round: number) => (round >= 2 ? FINISH_SHORT : FINISH);
const MAX_POPUPS = 9;
const BLOCK_WORDS = ['BLOCKED!', 'NOPE!', 'TINK!'];

type Words = { soft: string[]; hard: string[] };
const WORDS: Record<HitResult['kind'], Words> = {
  punch: { soft: ['BOP!', 'BONK!', 'POP!', 'BIFF!'], hard: ['POW!', 'BAM!', 'WHAM!', 'KAPOW!'] },
  slap: { soft: ['WHAP!', 'SLAP!', 'SMACK!'], hard: ['THWACK!', 'KER-SLAP!', 'WHAP!!'] },
  smash: { soft: ['THUD!', 'SPLAT!', 'KLONK!'], hard: ['CRUNCH!', 'SPLAT!!', 'KRAKOOM!'] },
  whack: { soft: ['WHACK!', 'BONK!'], hard: ['WHAM!!', 'KER-WHACK!'] },
  zap: { soft: ['ZAP!', 'BZZT!'], hard: ['BZZZZT!', 'ZAAAP!'] },
  splash: { soft: ['SPRITZ!', 'PSST!'], hard: ['SPLOOSH!', 'SPLASH!'] },
  whip: { soft: ['SNAP!', 'THWIP!'], hard: ['KRA-SNAP!', 'SNAP!!'] },
  tickle: { soft: ['hee hee!', 'tee hee!'], hard: ['HAHAHA!', 'hee hee hee!'] },
};
/** Tool flavour wins over the kind for these tools (a mallet 'whack' says BOING!). */
const TOOL_WORDS: Partial<Record<ToolId, Words>> = {
  boxing: { soft: ['POW!', 'BOP!', 'THUMP!'], hard: ['KA-POW!', 'HAYMAKER!', 'DING DING!'] },
  mallet: { soft: ['BOING!', 'BONK!'], hard: ['SPLAT!', 'BOI-OING!', 'FLATTENED!'] },
  bat: { soft: ['CRACK!', 'THWOCK!'], hard: ['CRACK!!', 'THWAAACK!'] },
  pan: { soft: ['BONK!', 'CLANG!'], hard: ['BONG!!', 'CLAAANG!'] },
  anvil: { soft: ['KA-CHUNK!', 'KLANG!'], hard: ['KA-CHUNK!!', 'KLANNNG!!'] },
  plunger: { soft: ['THWUCK!', 'SHLUP!'], hard: ['THWUCK!!', 'SHLORP!'] },
  blackhole: { soft: ['PTOO!', 'BLORP!'], hard: ['PTOOIE!!', 'YOINK!!'] },
  bubble: { soft: ['BLUB!', 'PLIP!'], hard: ['KER-PLOP!', 'SPLAT!'] },
  slingshot: { soft: ['PLINK!', 'BOINK!', 'THWIP!'], hard: ['BULLSEYE!', 'BOINNNG!', 'THWAP!'] },
  express: { soft: ['CHOO!', 'TOOT!'], hard: ['CHOO-CHOO!!', 'ALL ABOARD!!'] },
  peel: { soft: ['WHOOPS!', 'SLIP!', 'WHOA!'], hard: ['WHOOOPS!!', "BANANA'D!", 'WHOA-OA!'] },
  rag: WORDS.whip,
  feather: WORDS.tickle,
};
/** Bare-hand hits on a creature that isn't jelly sometimes say what it's made of. */
const MATERIAL_WORDS: Record<Exclude<Material, 'jelly'>, Words> = {
  hard: { soft: ['TINK!', 'CLINK!', 'TING!'], hard: ['KLANG!', 'CLONK!!', 'KER-CLINK!'] },
  plush: { soft: ['FWUMP!', 'FLUMF!', 'PFFT!'], hard: ['FWOOMP!', 'POOF!!', 'WHUMPF!'] },
  rubber: { soft: ['BWOMP!', 'SQUEAK!', 'BOIP!'], hard: ['BWOOOMP!', 'SQUEEEAK!', 'BA-BOING!'] },
};
/** Landing on its back after a banana-peel slip (a 'smash' the peel delivers). */
const PEEL_LAND: Words = { soft: ['THUD!', 'FLOP!', 'OOF!'], hard: ['SPLAT!', 'KER-THUD!', 'FLUMP!'] };
const wordsFor = (r: HitResult, mat: Material = 'jelly'): Words => {
  if (r.kind === 'smash' && r.tool === 'peel') return PEEL_LAND;
  const tool = r.kind !== 'smash' && r.tool ? TOOL_WORDS[r.tool] : undefined;
  if (tool) return tool;
  if (mat !== 'jelly' && (r.kind === 'punch' || r.kind === 'slap') && Math.random() < 0.45) return MATERIAL_WORDS[mat];
  return WORDS[r.kind] || WORDS.punch;
};

/** Growing word for a coalesced tick burst (n = ticks so far). */
function burstWord(kind: HitResult['kind'], n: number, wet: boolean, tool?: HitResult['tool']): string {
  if (kind === 'splash' && tool === 'bubble') return n < 3 ? 'BLUB!' : n < 6 ? 'BLUB BLUB!' : 'SUDS!';
  if (kind === 'zap') {
    if (wet && n >= 4) return 'SHORT CIRCUIT!';
    return n < 3 ? 'ZAP!' : `B${'Z'.repeat(Math.min(7, 1 + Math.floor(n / 2)))}T!`;
  }
  if (kind === 'splash') return n < 4 ? 'SPRITZ!' : n < 10 ? 'SPLOOSH!' : 'SPLOOOSH!';
  if (kind === 'tickle') return n < 3 ? 'hee hee!' : n < 7 ? 'hee hee hee!' : 'HAHAHA!';
  return wordsFor({ kind } as HitResult).soft[0];
}

const STATUS_ART: Record<string, { icon: IconName; label: string }> = {
  wet: { icon: 'drop', label: 'Soggy' },
  charged: { icon: 'bolt', label: 'Charged' },
  flattened: { icon: 'flat', label: 'Flat' },
};

export interface BeatStats {
  hits: number;
  bestCombo: number;
  firstHitAt: number;
  /** Round number for this creature this session (a heal after a K.O. starts the next round). */
  round: number;
}

/** Best (fastest) K.O. time in seconds per creature, kept on this device. */
const bestKoKey = (id: string) => `bestKo:${id}`;
function readBestKo(id: string): number | null {
  const v = parseFloat(prefs.get(bestKoKey(id)) ?? '');
  return Number.isFinite(v) && v > 0 ? v : null;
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
  /** Called when a new round starts (heal after a K.O.), with the new round number. */
  onRound(fn: (round: number) => void): void;
  /**
   * Every hit the HUD has counted (blocked ones too, with r.blocked), with the combo as the HUD counts
   * it (tick tools count once per burst, so their follow-up ticks come with the same combo); and
   * { hit: null, combo: 0 } when the combo runs out. The training room's readout listens to this.
   */
  onTally(fn: (t: { hit: HitResult | null; combo: number }) => void): () => void;
}

export function createBeatHud(app: App): BeatHud {
  // ---- Pulp-o-meter --------------------------------------------------------
  // The creature's name is shown once, by the play screen's name button next to this meter.
  const roundEl = h('span', { class: 'pulp__round', hidden: true, 'data-testid': 'round-chip' });
  const pctEl = h('span', { class: 'pulp__pct' }, '0%');
  const fill = h('div', { class: 'pulp__fill' });
  const trail = h('div', { class: 'pulp__trail' });
  const grudgeEl = h('p', { class: 'pulp__grudge' });
  const meter = h('div', { class: 'pulp', 'data-testid': 'pulp-meter', role: 'meter', 'aria-label': 'Pulp-o-meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' },
    h('span', { class: 'pulp__label', 'aria-hidden': 'true' }, 'PULP-O-METER'),
    roundEl,
    h('div', { class: 'pulp__bar' }, trail, fill, h('div', { class: 'pulp__ticks', 'aria-hidden': 'true' })),
    pctEl,
    grudgeEl,
  );

  // ---- Status chips (wet / charged / flattened, shown when > 0.2) --------------
  const chips = h('div', { class: 'status-chips', 'data-testid': 'status-chips', 'aria-live': 'off' });
  const chipEls = new Map<string, HTMLElement>();
  for (const k of STATUS_KEYS) {
    const art = STATUS_ART[k];
    const el = h('span', { class: `chip-status chip-status--${k}`, hidden: true, 'data-status': k, title: art.label },
      icon(art.icon, 16), h('span', null, art.label), h('span', { class: 'chip-status__bar' }, h('i')));
    chipEls.set(k, el);
    chips.appendChild(el);
  }
  // they hang just under the meter, over the room's top edge (so they never resize the HUD)
  meter.appendChild(chips);
  const renderChips = (st: Readonly<AvatarStatus>) => {
    let any = false;
    for (const k of STATUS_KEYS) {
      const v = Number(st[k]) || 0;
      const el = chipEls.get(k)!;
      const on = v > 0.2;
      if (el.hidden === on) el.hidden = !on;
      if (on) { any = true; (el.lastElementChild!.firstElementChild as HTMLElement).style.width = `${Math.round(Math.min(1, v) * 100)}%`; }
    }
    chips.classList.toggle('is-on', any);
  };

  // ---- Combo -----------------------------------------------------------------
  const comboN = h('span', { class: 'combo__n' });
  const combo = h('div', { class: 'combo', 'aria-live': 'off', 'data-testid': 'combo' }, comboN, h('span', { class: 'combo__label' }, 'HIT COMBO!'));

  // ---- Layer: popups, edge flash, KO banner ---------------------------------
  const popups = h('div', { class: 'popups', 'aria-hidden': 'true' });
  const roundCall = h('div', { class: 'round-call', 'aria-hidden': 'true' });
  const flash = h('div', { class: 'edge-flash', 'aria-hidden': 'true' });
  const koHost = h('div', { class: 'ko-host' });
  const layer = h('div', { class: 'beat-layer' }, flash, popups, roundCall);
  const setKoOpen = (open: boolean) => {
    koOpen = open;
    koHost.closest('.screen')?.classList.toggle('is-ko', open);
  };

  // ---- Controls help ------------------------------------------------------
  const help = h('div', { class: 'controls-help', hidden: true, 'data-testid': 'controls-help', role: 'note' });

  const stats: BeatStats = { hits: 0, bestCombo: 0, firstHitAt: 0, round: 1 };
  let koThisRound = false;
  let koHitAt = 0;
  const roundFns: ((n: number) => void)[] = [];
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
    roundEl.hidden = stats.round < 2;
    roundEl.textContent = `Rd ${stats.round}`;
    roundEl.title = `Round ${stats.round}`;
    meter.classList.toggle('has-round', stats.round >= 2);
    grudgeEl.textContent = e.grudge ? `Crime: ${e.grudge}` : '';
    grudgeEl.hidden = !e.grudge;
  };

  let frameOn = false;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    // while an impact frame is up the room cuts to it: speech, coach rings and pop-ups wait
    const on = engineFrame();
    if (on !== frameOn) { frameOn = on; document.body.classList.toggle('impact-frame-on', on); }
    const target = app.world.damage;
    shown += (target - shown) * 0.25;
    if (target < trailV) trailV = target; // healed
    else if (performance.now() > trailHold) trailV += (shown - trailV) * 0.06; // chip-damage trail catches up
    if (Math.abs(target - shown) < 0.001) shown = target;
    fill.style.width = `${(shown * 100).toFixed(1)}%`;
    trail.style.width = `${(Math.max(trailV, shown) * 100).toFixed(1)}%`;
    fill.style.background = damageColor(shown);
    renderChips(app.world.effects);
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

  /** One growing popup per tick burst (zap / splash / tickle) instead of 10 a second. */
  let burst: { kind: HitResult['kind']; el: HTMLElement; word: HTMLElement; n: number; timer: number; x: number; y: number } | null = null;
  const endBurst = () => {
    if (!burst) return;
    const el = burst.el;
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 400);
    clearTimeout(burst.timer);
    burst = null;
  };
  const tickPopup = (r: HitResult): boolean => {
    if (burst && burst.kind === r.kind) {
      burst.n++;
      const wet = (app.world.effects.wet || 0) > 0.4;
      burst.word.textContent = burstWord(r.kind, burst.n, wet, r.tool);
      const size = Math.min(70, 30 + burst.n * 3.2);
      burst.el.style.setProperty('--size', `${size.toFixed(0)}px`);
      burst.el.classList.toggle('popup--huge', burst.n >= 8);
      burst.el.classList.toggle('popup--wet', wet && r.kind === 'zap');
      restart(burst.el, 'is-tick');
      clearTimeout(burst.timer);
      burst.timer = window.setTimeout(endBurst, 520);
      return false; // coalesced
    }
    endBurst();
    popup(r, true);
    return true;
  };

  /** Manga impact frame at the hit point: white flash + radial speed lines, ~0.25 s. Hard hits only. */
  const impact = (x: number, y: number, s: number, smash: boolean) => {
    const size = (smash ? 340 : 280) + s * 160;
    const el = h('div', {
      class: `impact${smash ? ' impact--smash' : ''}`,
      style: `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--size:${size.toFixed(0)}px;--spin:${(Math.random() * 360).toFixed(0)}deg`,
    }, h('span', { class: 'impact__lines' }), h('span', { class: 'impact__flash' }));
    popups.prepend(el);
    setTimeout(() => el.remove(), 320);
  };

  /** True while the engine holds an impact frame (words wait until it snaps back). */
  const engineFrame = () => {
    const g = app.world.game as { impactFrameActive?: boolean } | null;
    return !!g?.impactFrameActive;
  };

  let lastWord: HTMLElement | null = null;
  const cbox = { x: 0, y: 0 }, cbox2 = { x: 0, y: 0 };
  const creatureRect = () => {
    const a = app.world.avatar, m = app.world.model;
    if (!a || !m) return null;
    const hw = (m.size.x * m.voxelSize) / 2, hh = (m.size.y * m.voxelSize) / 2, p = a.position;
    if (!app.world.screenPos({ x: p.x - hw, y: p.y + hh, z: 0 }, cbox) || !app.world.screenPos({ x: p.x + hw, y: p.y - hh, z: 0 }, cbox2)) return null;
    return { l: Math.min(cbox.x, cbox2.x), r: Math.max(cbox.x, cbox2.x), t: Math.min(cbox.y, cbox2.y), b: Math.max(cbox.y, cbox2.y) };
  };

  const popup = (r: HitResult, hold = false) => {
    const s = Math.max(0, Math.min(1, r.strength || 0));
    const words = wordsFor(r, materialOf(app.world.model));
    const pool = s > 0.55 ? words.hard : words.soft;
    let word = pool[(Math.random() * pool.length) | 0];
    if (r.blocked) word = BLOCK_WORDS[(Math.random() * BLOCK_WORDS.length) | 0];
    if (hold) word = burstWord(r.kind, 1, false, r.tool);
    let x = (app.stageBox.left + app.stageBox.right) / 2, y = (app.stageBox.top + app.stageBox.bottom) / 2;
    if (app.world.screenPos(r.point, pos)) { x = pos.x; y = pos.y; }
    // The DOM burst is for hard hits the engine didn't give a full impact frame (it decides right
    // after this listener runs, hence the microtask).
    if (!hold && !r.blocked && s > 0.55 && !reducedMotion()) queueMicrotask(() => { if (!engineFrame()) impact(x, y, s, r.kind === 'smash'); });
    // v19: hit words sit beside the creature, never on its face, and smaller: the reaction is the show.
    const size = hold ? 30 : r.blocked ? 26 : 20 + s * 22;
    const sb = app.stageBox;
    const room = hold ? 64 : size;
    const halfW = Math.min(room * 1.55, (sb.right - sb.left) / 2), halfH = Math.min(room * 1.1, (sb.bottom - sb.top) / 2);
    const box = creatureRect();
    if (box) {
      const cx = (box.l + box.r) / 2;
      const fits = (side: number) => (side < 0 ? box.l - sb.left : sb.right - box.r) >= halfW * 2 - 12;
      let side = x < cx ? -1 : 1;
      if (!fits(side) && fits(-side)) side = -side;
      if (fits(side)) {
        x = side < 0 ? box.l - halfW + 6 : box.r + halfW - 6;
        y = Math.max(box.t + halfH * 0.6, Math.min(box.b - halfH, y - 20)) + (Math.random() - 0.5) * 16;
      } else {
        x = cx + (x < cx ? -1 : 1) * Math.min(40, halfW * 0.4);
        y = box.t - halfH + 8;
      }
    } else {
      x += (Math.random() - 0.5) * 50;
      y += (Math.random() - 0.5) * 30 - 30;
    }
    x = Math.max(sb.left + halfW, Math.min(sb.right - halfW, x));
    y = Math.max(sb.top + halfH, Math.min(sb.bottom - halfH, y));
    const tilt = (Math.random() - 0.5) * 36;
    const wordEl = h('span', { class: 'popup__word' }, word);
    const el = h('div', {
      class: `popup popup--${r.kind} popup--t-${r.tool || 'hand'}${s > 0.75 && !hold && !r.blocked ? ' popup--huge' : ''}${hold ? ' popup--hold' : ''}${r.blocked ? ' popup--blocked' : ''}`,
      style: `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--size:${size.toFixed(0)}px;--tilt:${tilt.toFixed(1)}deg;--burst:${STARBURST}`,
      'data-word': word,
    }, h('span', { class: 'popup__burst' }), wordEl);
    if (!hold) {
      if (lastWord?.isConnected) { const old = lastWord; old.classList.add('is-out'); setTimeout(() => old.remove(), 160); }
      lastWord = el;
    }
    popups.appendChild(el);
    while (popups.childElementCount > MAX_POPUPS) popups.firstElementChild?.remove();
    if (hold) burst = { kind: r.kind, el, word: wordEl, n: 1, timer: window.setTimeout(endBurst, 520), x, y };
    else {
      setTimeout(() => el.remove(), 1000);
      // never on top of an impact frame: wait for it to snap back, then pop in fresh
      queueMicrotask(() => { if (engineFrame()) afterFrame(el); });
    }
  };

  /** Hide a popup while an impact frame is up, then re-insert it (restarting its pop-in) when it ends. */
  const afterFrame = (el: HTMLElement) => {
    el.style.visibility = 'hidden';
    const started = performance.now();
    const check = () => {
      if (!el.isConnected) return;
      if (engineFrame() && performance.now() - started < 1500) { requestAnimationFrame(check); return; }
      el.style.visibility = '';
      el.remove();
      popups.appendChild(el);
      setTimeout(() => el.remove(), 800);
    };
    requestAnimationFrame(check);
  };

  const tallyFns = new Set<(t: { hit: HitResult | null; combo: number }) => void>();
  const tally = (hit: HitResult | null) => { for (const fn of tallyFns) { try { fn({ hit, combo: comboCount }); } catch (e) { console.error('[beat] tally', e); } } };
  const onHit = (r: HitResult) => {
    // Bounced off its guard: a small grey BLOCKED!, no hit, no combo.
    if (r.blocked) { popup(r); buzz(6); tally(r); return; }
    // Tick tools (taser, spray, feather) count once per burst for combo/hits and share one popup.
    if (TICK_KINDS.has(r.kind)) {
      const fresh = tickPopup(r);
      if (r.ko) { restart(flash, 'is-on'); buzz([40, 60, 80]); finisher(r); setTimeout(() => showKo(), reducedMotion() ? 200 : finishFor(stats.round).cardMs); }
      if (!fresh) { tally(r); return; }
    }
    const now = performance.now();
    if (!stats.firstHitAt) stats.firstHitAt = now;
    stats.hits++;
    comboCount++;
    stats.bestCombo = Math.max(stats.bestCombo, comboCount);
    clearTimeout(comboTimer);
    comboTimer = window.setTimeout(() => {
      combo.classList.remove('is-on');
      comboCount = 0;
      tally(null);
    }, COMBO_WINDOW_MS);
    tally(r);
    if (comboCount >= 2) {
      comboN.textContent = String(comboCount);
      combo.style.setProperty('--grow', String(Math.min(1.9, 1 + comboCount * 0.045)));
      combo.dataset.tier = comboCount >= 20 ? '3' : comboCount >= 10 ? '2' : '1';
      combo.classList.add('is-on');
      restart(combo, 'is-bump');
    }
    trailHold = now + 450;
    restart(meter, 'is-hit');
    if (TICK_KINDS.has(r.kind)) { buzz(8); return; }
    // The Overkill Fist's and the Sky Anvil's sound words come with their impact frames (popped up when they snap back).
    // (and the bubble wand's pop, whose POP! comes with its small frame; the Gravity Switch's slams into the ceiling
    // and back into the floor are smashes whose words, CEILING!! and ...AND BACK!!, come with their frames too)
    const framed = r.kind === 'smash' ? r.tool === 'gravity' : r.tool === 'overkill' || r.tool === 'anvil' || r.tool === 'blackhole' || r.tool === 'bubble' || r.tool === 'express';
    if (!framed) popup(r);
    const s = r.strength || 0;
    if (s > 0.75 || r.ko) {
      // no edge flash on top of a full-screen impact frame (flash budget)
      queueMicrotask(() => { if (r.ko || !engineFrame()) restart(flash, 'is-on'); });
      buzz(r.ko ? [40, 60, 80] : r.tool === 'overkill' ? [30, 20, 60] : 28);
    } else buzz(12);
    if (r.ko) { finisher(r); setTimeout(() => showKo(), reducedMotion() ? 200 : finishFor(stats.round).cardMs); }
  };

  /** The cannon goes off: a big BOOM! at its mouth (a gadget's payoff: its word, when it got no impact frame). */
  const cannonPopup = (wx: number, wy: number, word = 'BOOM!', testid = 'cannon-popup', edgeFlash = true) => {
    let x = (app.stageBox.left + app.stageBox.right) / 2, y = (app.stageBox.top + app.stageBox.bottom) / 2;
    if (app.world.screenPos({ x: wx, y: wy, z: 0 }, pos)) { x = pos.x; y = pos.y; }
    const size = 44, sb = app.stageBox;
    const halfW = Math.min(size * 1.55, (sb.right - sb.left) / 2), halfH = Math.min(size * 1.1, (sb.bottom - sb.top) / 2);
    x = Math.max(sb.left + halfW, Math.min(sb.right - halfW, x));
    y = Math.max(sb.top + halfH, Math.min(sb.bottom - halfH, y - 20));
    const el = h('div', {
      class: 'popup popup--smash popup--huge popup--cannon',
      style: `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--size:${size}px;--tilt:-10deg;--burst:${STARBURST}`,
      'data-word': word, 'data-testid': testid,
    }, h('span', { class: 'popup__burst' }), h('span', { class: 'popup__word' }, word));
    popups.appendChild(el);
    while (popups.childElementCount > MAX_POPUPS) popups.firstElementChild?.remove();
    setTimeout(() => el.remove(), 1000);
    if (edgeFlash) {
      restart(flash, 'is-on');
      buzz([30, 30, 60]);
    }
  };

  /** An impact frame snapped back: its sound word ("TOING!", "HOME RUN!") pops up beside the hit. */
  const onImpactEnd = (e: { word: string | null; point: { x: number; y: number } }) => {
    if (!e.word || koOpen) return;
    cannonPopup(e.point.x, e.point.y + 0.25, e.word, 'impact-word', false);
  };

  /** The tin-can pyramid: "3 CANS!" where they flew, "CLEAN SWEEP!" when every can is down. */
  const onProps = (e: PropEvent) => {
    if (e.type === 'cannon') { if (e.phase === 'fire' && !koOpen) cannonPopup(e.x, e.y); return; }
    if (e.type === 'gadget') {
      if (e.phase === 'payoff' && !koOpen) {
        if (!e.framed && e.word) cannonPopup(e.x, e.y, e.word, 'gadget-popup');
        else buzz([30, 30, 60]);
      }
      return;
    }
    if (e.type !== 'knock' || koOpen) return;
    let x = (app.stageBox.left + app.stageBox.right) / 2, y = (app.stageBox.top + app.stageBox.bottom) / 2;
    if (app.world.screenPos({ x: e.x, y: e.y + 0.35, z: 0 }, pos)) { x = pos.x; y = pos.y; }
    const word = e.sweep ? 'CLEAN SWEEP!' : e.count === 1 ? 'CLONK!' : `${e.count} CANS!`;
    const size = e.sweep ? 40 : 26 + Math.min(5, e.count) * 3;
    const sb = app.stageBox;
    const halfW = Math.min(size * 2.4, (sb.right - sb.left) / 2), halfH = Math.min(size * 1.1, (sb.bottom - sb.top) / 2);
    x = Math.max(sb.left + halfW, Math.min(sb.right - halfW, x));
    y = Math.max(sb.top + halfH, Math.min(sb.bottom - halfH, y));
    const el = h('div', {
      class: `popup popup--cans${e.sweep ? ' popup--huge popup--sweep' : ''}`,
      style: `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--size:${size.toFixed(0)}px;--tilt:${(e.sweep ? -6 : 8).toFixed(1)}deg;--burst:${STARBURST}`,
      'data-word': word, 'data-testid': 'cans-popup',
    }, h('span', { class: 'popup__burst' }), h('span', { class: 'popup__word' }, word));
    popups.appendChild(el);
    while (popups.childElementCount > MAX_POPUPS) popups.firstElementChild?.remove();
    setTimeout(() => el.remove(), e.sweep ? 1400 : 1000);
    buzz(e.sweep ? [20, 40, 60] : 10);
  };

  const finisher = (r: HitResult) => {
    koHitAt = performance.now();
    if (reducedMotion()) return;
    const g = app.world.game;
    try {
      const f = finishFor(stats.round);
      g?.slowMo?.(f.scale, f.slowMs);
      g?.zoomPunch?.(app.world.avatar?.position ?? r.point, f.zoom, f.zoomMs);
      if (f === FINISH_SHORT) { sfx.finisher(); return; }
    } catch { /* cosmetic */ }
    sfx.finisher();
    restart(layer, 'is-finish');
  };

  // ---- KO banner -----------------------------------------------------------
  const showKo = () => {
    if (koOpen || app.current !== 'play') return;
    setKoOpen(true);
    koThisRound = true;
    help.hidden = true;
    // Time to the K.O. blow itself (not to the card: the finisher's length must not count).
    const secs = stats.firstHitAt ? ((koHitAt || performance.now()) - stats.firstHitAt) / 1000 : 0;
    const name = app.creatures.active.name;
    const id = app.creatures.activeId;
    const prevBest = readBestKo(id);
    const isBest = secs > 0 && (prevBest === null || secs < prevBest);
    if (isBest) prefs.set(bestKoKey(id), secs.toFixed(2));
    const close = () => {
      setKoOpen(false);
      card.classList.add('is-out');
      setTimeout(() => clear(koHost), 250);
    };
    const stat = (label: string, value: string, testid: string, cls = '') =>
      h('div', { class: `ko__stat ${cls}`.trim() }, h('span', { class: 'ko__value', 'data-testid': testid }, value), h('span', { class: 'ko__label' }, label));
    const record = prevBest === null
      ? h('p', { class: 'ko__record ko__record--first', 'data-testid': 'ko-record' }, `First K.O. on ${name}! Beat ${secs.toFixed(1)}s next round.`)
      : isBest
        ? h('p', { class: 'ko__record ko__record--best', 'data-testid': 'ko-record' }, icon('star', 18), `NEW BEST! ${(prevBest - secs).toFixed(1)}s faster`)
        : h('p', { class: 'ko__record', 'data-testid': 'ko-record' }, `Best: ${prevBest.toFixed(1)}s · ${(secs - prevBest).toFixed(1)}s off the pace`);
    const next = stats.round + 1;
    // Share: a picture of the pulped critter + this round's numbers (Web Share, or save the PNG).
    const facts = { name, grudge: app.creatures.active.grudge, round: stats.round, secs, hits: stats.hits, bestCombo: stats.bestCombo, best: (prevBest === null ? 'first' : isBest ? 'new' : 'none') as 'first' | 'new' | 'none', prevBest };
    let sharing = false;
    const shareBtn = button({
      icon: 'share', label: 'Share', variant: 'sky', size: 'md', className: 'ko__share', testid: 'ko-share', aria: 'Share this K.O. as a picture',
      onClick: () => {
        if (sharing) return;
        sharing = true;
        shareBtn.setAttribute('aria-busy', 'true');
        void openKoShare(app, koHost, facts, () => { shareBtn.focus({ preventScroll: true }); })
          .finally(() => { sharing = false; shareBtn.removeAttribute('aria-busy'); });
      },
    });
    const card = h('div', { class: 'ko', role: 'dialog', 'aria-label': 'Knock out', 'data-testid': 'ko-banner' },
      h('div', { class: 'ko__title', 'aria-hidden': 'true' }, 'K.O.!'),
      h('div', { class: 'card ko__card' },
        h('p', { class: 'ko__sub' }, h('span', { class: 'ko__round' }, `Round ${stats.round}`), `${name} has been pulped.`),
        record,
        h('div', { class: 'ko__stats' },
          stat('time to K.O.', `${secs.toFixed(1)}s`, 'ko-time', 'ko__stat--time'),
          stat('total hits', String(stats.hits), 'ko-hits'),
          stat('best combo', String(stats.bestCombo), 'ko-combo'),
        ),
        h('div', { class: 'ko__actions' },
          h('div', { class: 'ko__row' },
            button({ label: `Round ${next}`, icon: 'fist', variant: 'primary', size: 'md', className: 'btn--block ko__next', testid: 'ko-fresh', onClick: () => { close(); hud.heal(); } }),
            shareBtn),
          button({ label: 'Keep whacking', variant: 'pink', size: 'md', className: 'btn--block', testid: 'ko-keep', onClick: close }),
          button({ label: 'Snap another', variant: 'secondary', size: 'md', className: 'btn--block', testid: 'ko-snap', onClick: () => { close(); app.go('capture'); } }),
        ),
      ),
    );
    clear(koHost);
    koHost.appendChild(card);
    requestAnimationFrame(() => card.querySelector<HTMLElement>('.ko__next')?.focus({ preventScroll: true }));
  };

  /** Fighting-game call-out over the room: "ROUND 2" then "FIGHT!". */
  const callRound = (n: number) => {
    clear(roundCall);
    const a = h('span', { class: 'round-call__a' }, `ROUND ${n}`);
    const b = h('span', { class: 'round-call__b' }, 'FIGHT!');
    roundCall.append(a, b);
    restart(roundCall, 'is-on');
  };

  // ---- Help ------------------------------------------------------------------
  const renderHelp = () => {
    clear(help);
    const id = app.world.tool;
    const info: ToolInfo | undefined = app.world.tools.find((t) => t.id === id);
    help.appendChild(h('p', { class: 'controls-help__title' }, 'How to vent'));
    if (info && id !== 'hand') {
      help.appendChild(h('div', { class: 'controls-help__tool', 'data-testid': 'help-tool' },
        toolIcon(id, 34),
        h('div', null, h('strong', null, info.name),
          howParts(isMouseDevice() ? info.howTo.mouse : info.howTo.touch).map((line) => h('span', null, line)))));
    }
    help.appendChild(h('ul', null, controlsLines().map((l) => h('li', null, icon(l.icon, 24), h('span', null, l.text)))));
    help.appendChild(h('p', { class: 'controls-help__foot' }, isMouseDevice() ? 'Toolbox: T  ·  tools: 1–9, 0' : 'Open the toolbox for more ways to vent'));
    help.appendChild(calmSwitch());
  };

  /** "Calmer hits": impact frames without flashes (a freeze with glowing lines over the scene). */
  const calmSwitch = () => {
    const on = calmHits();
    const btn = h('button', {
      type: 'button', class: 'calm-switch', role: 'switch', 'aria-checked': String(on), 'data-testid': 'calm-hits',
      title: 'Big hits freeze with lines instead of flashing frames',
      onClick: () => { setCalmHits(!calmHits(), app.world.game); },
    }, h('span', { class: 'calm-switch__track', 'aria-hidden': 'true' }, h('span', { class: 'calm-switch__knob' })),
    h('span', { class: 'calm-switch__text' }, h('strong', null, 'Calmer hits'), h('span', null, 'No flashing impact frames')));
    return btn;
  };
  onCalmHits((on) => help.querySelector('.calm-switch')?.setAttribute('aria-checked', String(on)));

  const hud: BeatHud = {
    meter, combo, layer, ko: koHost, help, stats,
    start() {
      renderMeterText();
      renderHelp();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
      if (!unsubs.length) {
        unsubs.push(app.world.onHit(onHit));
        unsubs.push(app.world.onProps(onProps));
        const g = app.world.game as { onImpactEnd?: (cb: typeof onImpactEnd) => () => void } | null;
        const off = g?.onImpactEnd?.(onImpactEnd);
        if (off) unsubs.push(off);
        unsubs.push(app.creatures.onChange(renderMeterText));
      }
    },
    stop() {
      cancelAnimationFrame(raf);
      frameOn = false;
      document.body.classList.remove('impact-frame-on');
      endBurst();
      unsubs.splice(0).forEach((u) => u());
      clearTimeout(helpTimer);
      help.hidden = true;
      clear(popups);
      clear(koHost);
      setKoOpen(false);
    },
    reset() {
      stats.round = 1;
      koThisRound = false;
      stats.hits = 0; stats.bestCombo = 0; stats.firstHitAt = 0; koHitAt = 0;
      comboCount = 0;
      clearTimeout(comboTimer);
      combo.classList.remove('is-on');
      tally(null);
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
    onRound(fn) { roundFns.push(fn); },
    onTally(fn) { tallyFns.add(fn); return () => tallyFns.delete(fn); },
    toggleHelp() {
      if (help.hidden) hud.showHelp(false); else help.hidden = true;
    },
    heal() {
      const newRound = koThisRound;
      const round = newRound ? stats.round + 1 : stats.round;
      if (app.world.heal()) {
        sfx.heal();
        hud.reset();
        stats.round = round;
        renderMeterText();
        buzz([10, 30, 10]);
        if (newRound) {
          callRound(round);
          for (const fn of roundFns) fn(round);
        }
      }
    },
  };

  app.world.onTool(() => { if (!help.hidden) renderHelp(); });

  // The player's first punch/slap tucks the help away (they've got it).
  app.world.onHit((r) => {
    if (help.hidden || r.kind === 'smash') return;
    clearTimeout(helpTimer);
    helpTimer = window.setTimeout(() => { help.hidden = true; }, 2500);
  });
  return hud;
}
