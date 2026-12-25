/**
 * The Gravity Switch: a big lever that decides which way is down. Press and hold anywhere to charge it
 * (the lever strains upward, the room trembles, loose bits start to float), then let go: gravity flips.
 * Everything loose in the room falls up, the creature slams into the ceiling (CEILING!!) and hangs there
 * upside down; then the lever snaps back and it is thrown at the floor (...AND BACK!!). The longer the
 * charge, the harder gravity pulls each way and the longer it stays flipped. A press too short to charge
 * only rattles the lever. One flip at a time; the cursor and the belt icon show a sweep until it's over.
 */
import * as THREE from 'three';
import type { Entity, HitResult, ToolId } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { OUTLINE, SpriteCache, artFlags, clamp01, crease, ellipse, hex, iconFit, inkCapsule, inkFill, lerp, linear, outlineW, rrect, shine, type Box } from './art';
import { gravityImpact } from './impact-tuning';
import type { ToolController, ToolDef, ToolHost } from './types';

/** Tuning (seconds; gravity in multiples of normal). */
export const GRAVITY = {
  /** Held shorter than this it doesn't flip; fully charged after `fullCharge`. */
  minCharge: 0.3,
  fullCharge: 1.1,
  /** How hard gravity pulls up while flipped, and down while it snaps back: [at the smallest charge, fully charged]. */
  up: [1.3, 2.4] as const,
  down: [1.6, 2.6] as const,
  /** How long it stays flipped: [smallest charge, full]; then the snap back lasts `snap` before all is normal. */
  hang: [0.65, 0.95] as const,
  snap: 0.5,
  /** The line is busy this long after things are back to normal. */
  after: 0.25,
  /** The nudge off the floor (and off the ceiling) that starts each fall (m/s), with a slow tumble (rad/s). */
  kick: 1.6,
  tumble: 3.2,
};

/** Charge 0..1 for a press held `held` seconds: 0 below the minimum, 1 from `fullCharge` on. */
export function chargeOf(held: number, G = GRAVITY): number {
  if (!(held >= G.minCharge)) return 0;
  // the smallest charge that flips is already worth something
  return clamp01(0.15 + 0.85 * (held - G.minCharge) / (G.fullCharge - G.minCharge));
}

/** What a flip of charge `c` does: gravity up and down (x normal) and how long it stays flipped. */
export function flipPlan(c: number, G = GRAVITY): { up: number; down: number; hang: number } {
  const k = clamp01(c);
  return { up: lerp(G.up[0], G.up[1], k), down: lerp(G.down[0], G.down[1], k), hang: lerp(G.hang[0], G.hang[1], k) };
}

const C = {
  plate: 0x4b3f78, plateLight: 0x6a5ca6, plateShade: 0x2f2750,
  slot: 0x1b1426,
  steel: 0xc9d3ea, steelShade: 0x8d95ab,
  knob: 0xff5148, knobLight: 0xff9a8c, knobShade: 0xb5243a,
  lit: 0xffe14d, dim: 0x6f6596,
  bits: ['#ffffff', '#c9d3ea', '#b79cff', '#ffd23f', '#7fd0ff', '#ff9fe0'],
};

/**
 * The switch in its own units (1 = half the plate's height), centred on the origin, y down: a plate with an
 * up arrow and a down arrow, a slot, and the lever. `k` = where the lever is: 0 down (normal) .. 1 up (flipped).
 */
const ART_BOX: Box = { x0: -0.92, y0: -1.12, x1: 1.3, y1: 1.12 };
export function drawSwitch(g: CanvasRenderingContext2D, unitPx: number, k = 0) {
  const ow = outlineW(unitPx) * 1.1;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  rrect(g, -0.78, -1, 0.5, 1, 0.2);
  inkFill(g, linear(g, -0.78, -1, 0.5, 1, [[0, C.plateLight], [0.5, C.plate], [1, C.plateShade]]), ow);
  // screws
  for (const [x, y] of [[-0.6, -0.82], [0.32, -0.82], [-0.6, 0.82], [0.32, 0.82]] as const) {
    ellipse(g, x, y, 0.055, 0.055);
    g.fillStyle = hex(C.steelShade); g.fill();
  }
  // the arrows: the one gravity points along is lit
  const arrow = (dir: number, on: boolean) => {
    const y = dir * 0.56;
    g.beginPath();
    g.moveTo(-0.42, y - dir * 0.02); g.lineTo(-0.14, y + dir * 0.26); g.lineTo(0.14, y - dir * 0.02);
    g.lineWidth = 0.17 + ow * 2; g.strokeStyle = OUTLINE; g.stroke();
    g.lineWidth = 0.17; g.strokeStyle = hex(on ? C.lit : C.dim); g.stroke();
  };
  arrow(-1, k > 0.5);
  arrow(1, k <= 0.5);
  // the slot the lever moves in
  rrect(g, -0.24, -0.2, -0.04, 0.2, 0.08);
  g.fillStyle = hex(C.slot); g.fill();
  // the lever: pivots at the slot, swings from down-right to up-right
  const a = lerp(0.62, -0.62, clamp01(k));
  const px = -0.14, py = 0, L = 1.12;
  const tx = px + Math.cos(a) * L, ty = py + Math.sin(a) * L;
  inkCapsule(g, px, py, tx, ty, 0.085, linear(g, px, py - 0.1, px, py + 0.1, [[0, C.steel], [1, C.steelShade]]), ow);
  ellipse(g, tx, ty, 0.24, 0.24);
  inkFill(g, linear(g, tx - 0.2, ty - 0.2, tx + 0.2, ty + 0.2, [[0, C.knobLight], [0.45, C.knob], [1, C.knobShade]]), ow);
  shine(g, 0.06, 0.85, () => { g.arc(tx, ty, 0.14, Math.PI * 1.05, Math.PI * 1.5); });
  ellipse(g, px, py, 0.12, 0.12);
  inkFill(g, hex(C.steelShade), ow * 0.8);
  crease(g, C.plateShade, 0.04, 0.7, () => { g.moveTo(-0.7, 0); g.lineTo(-0.4, 0); });
}

type Phase = 'idle' | 'charge' | 'up' | 'down' | 'cool';

/** A loose bit of the room that falls whichever way is down (x, y in 0..1 of the room; y = 0 the floor). */
interface Bit { x: number; y: number; v: number; size: number; col: string; rot: number; lag: number }

type Launchable = { launch?: (vx: number, vy: number, spin?: number, opts?: { shot?: boolean; tool?: ToolId }) => void; stowed?: boolean; onHit?: (cb: (r: HitResult) => void) => () => void };

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class GravityTool implements ToolController {
  readonly id: ToolId = 'gravity';
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(16);
  private readonly cursor = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();
  private phase: Phase = 'idle';
  private t = 0;
  /** Seconds held so far (charging), and the charge the running flip was let go with. */
  private held = 0;
  private charge = 0;
  private plan = flipPlan(0);
  /** The lever as drawn (0 down .. 1 up), eased toward where it should be. */
  private lever = 0;
  private readonly bits: Bit[] = [];
  private bitsOn = 0;
  private flow = 0;
  private readyPing = 0;
  /** Listening to the creatures' hits while a flip runs (their slams are ours). */
  private readonly subs: Array<() => void> = [];
  private slammedUp = false;
  private slammedDown = false;
  private lastKind: 'mouse' | 'touch' = 'mouse';

  constructor(host: ToolHost) {
    this.h = host;
    for (let i = 0; i < 30; i++) {
      this.bits.push({
        x: 0.04 + 0.92 * ((i * 0.618034) % 1), y: 0, v: 0, size: 3 + (i % 4), col: C.bits[i % C.bits.length],
        rot: i * 1.7, lag: ((i * 0.37) % 1) * 0.25,
      });
    }
  }

  get busy() { return this.phase === 'charge' || this.phase === 'up' || this.phase === 'down'; }
  get effects() { return this.phase !== 'idle' || this.bitsOn > 0.01; }
  get anchor() { return this.cursor; }
  get cooldown() {
    if (this.phase === 'up' || this.phase === 'down' || this.phase === 'cool') {
      const total = this.plan.hang + GRAVITY.snap + GRAVITY.after;
      const done = this.phase === 'up' ? this.t : this.phase === 'down' ? this.plan.hang + this.t : this.plan.hang + GRAVITY.snap + this.t;
      return clamp01(1 - done / total);
    }
    return 0;
  }
  /** Which way is down right now, in multiples of normal gravity (tests): 1, or negative while flipped. */
  get pull(): number { return this.phase === 'up' ? -this.plan.up : this.phase === 'down' ? this.plan.down : 1; }

  equip() { this.cursor.copy(this.h.ptr); }
  /** Switching away / pause: gravity goes back to normal at once. */
  reset() {
    if (this.phase === 'up' || this.phase === 'down') this.h.setGravity?.(1);
    if (this.phase === 'charge') this.h.emit('tool-stop', this.h.ptr, 0);
    this.unlisten();
    this.phase = 'idle';
    this.t = 0;
    this.held = 0;
  }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  tap() { /* holdUse: taps come as useStart + useEnd */ }
  swipeHit(): boolean { return false; }

  useStart(point: THREE.Vector3) {
    if (this.phase !== 'idle') return; // one flip at a time
    this.lastKind = this.h.kind;
    this.phase = 'charge';
    this.held = 0;
    this.h.emit('tool-start', point, 0);
  }

  useEnd() {
    if (this.phase !== 'charge') return;
    const h = this.h;
    h.emit('tool-stop', h.ptr, 0);
    const c = chargeOf(this.held);
    if (c <= 0 || !h.setGravity) {
      // not charged: the lever only rattles
      this.phase = 'idle';
      h.emit('whiff', h.ptr, 0);
      return;
    }
    this.charge = c;
    this.plan = flipPlan(c);
    this.phase = 'up';
    this.t = 0;
    this.slammedUp = this.slammedDown = false;
    h.setGravity(-this.plan.up);
    this.listen();
    this.kickAll(1);
    // 'swing' = the flip (speed carries how long it stays flipped, for the sound)
    h.emit('swing', h.ptr, this.plan.hang);
    h.shake(0.45 + 0.35 * c);
  }

  private creatures(): Entity[] {
    return this.h.entities.filter((e) => e.receiveHit && e.pick && !(e as Launchable).stowed);
  }

  /** Nudge every creature off the surface it's on, toward the new down, and make its next slam ours. */
  private kickAll(dir: number) {
    for (const e of this.creatures()) {
      const launch = (e as Launchable).launch;
      if (!launch) continue;
      const c = (e as unknown as { position?: THREE.Vector3 }).position;
      const side = c && c.x > 0 ? -1 : 1;
      try { launch.call(e, 0, dir * GRAVITY.kick, side * GRAVITY.tumble, { shot: false, tool: 'gravity' }); } catch { /* gone */ }
    }
  }

  private listen() {
    this.unlisten();
    for (const e of this.creatures()) {
      const on = (e as Launchable).onHit;
      if (!on) continue;
      try { this.subs.push(on.call(e, (r: HitResult) => this.onSlam(e, r))); } catch { /* */ }
    }
  }

  private unlisten() {
    for (const off of this.subs.splice(0)) { try { off(); } catch { /* */ } }
  }

  /** It hit the room while gravity was ours: the first slam each way gets the show. */
  private onSlam(e: Entity, r: HitResult) {
    if (r.kind !== 'smash' || r.tool !== 'gravity') return;
    const up = this.phase === 'up';
    if (!up && this.phase !== 'down' && this.phase !== 'cool') return;
    if (up ? this.slammedUp : this.slammedDown) return;
    if (up) this.slammedUp = true; else this.slammedDown = true;
    const h = this.h;
    const b = getRoomBounds();
    const p = new THREE.Vector3(r.point.x, up ? b.ceiling - 0.03 : b.floor + 0.03, 0);
    h.impactFrame({ ...gravityImpact(up, this.charge, r.ko), point: p, direction: new THREE.Vector3(0, up ? 1 : -1, 0) }, e);
    h.burst('dust', this.at.set(p.x - 0.25, p.y, 0));
    h.burst('dust', this.at.set(p.x + 0.25, p.y, 0));
    h.burst('stars', p);
    h.shake(0.5 + 0.5 * this.charge);
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    const live = frozen ? 0 : dt;
    this.cursor.lerp(h.ptr, damp(40, dt));
    if (this.readyPing > 0) this.readyPing = Math.max(0, this.readyPing - dt * 3.5);
    if (this.phase === 'charge') {
      if (!h.down) { this.useEnd(); } else {
        this.held += dt;
        const c = clamp01(this.held / GRAVITY.fullCharge);
        // the room trembles more the fuller the charge
        if (c > 0.25) h.shake(0.035 * c);
      }
    }
    // the lever: strains upward while charging, up while flipped, slammed down after
    const want = this.phase === 'charge' ? 0.62 * clamp01(this.held / GRAVITY.fullCharge) : this.phase === 'up' ? 1 : 0;
    this.lever += (want - this.lever) * damp(this.phase === 'charge' ? 14 : 30, dt);
    const flipped = this.phase === 'up';
    const showBits = this.phase === 'charge' ? clamp01(this.held / GRAVITY.minCharge) : this.phase === 'idle' ? 0 : 1;
    this.bitsOn += (showBits - this.bitsOn) * damp(this.phase === 'idle' ? 3 : 10, dt);
    if (live > 0) {
      this.flow += live;
      // the loose bits fall whichever way is down (floating a little while the lever strains)
      const g = flipped ? this.plan.up * 3.2 : this.phase === 'down' ? -this.plan.down * 3.2 : this.phase === 'charge' ? 0.5 * clamp01(this.held / GRAVITY.fullCharge) : -3;
      for (const bit of this.bits) {
        if ((flipped || this.phase === 'down') && this.t < bit.lag) continue;
        bit.v += g * live;
        if (this.phase === 'charge') bit.v = Math.min(bit.v, 0.12);
        bit.y += bit.v * live;
        bit.rot += live * (2 + bit.v * 3);
        if (bit.y >= 1) { bit.y = 1; bit.v = flipped ? -Math.abs(bit.v) * 0.3 : 0; if (Math.abs(bit.v) < 0.25) bit.v = 0; }
        if (bit.y <= 0) { bit.y = 0; bit.v = !flipped ? Math.abs(bit.v) * 0.3 : 0; if (Math.abs(bit.v) < 0.25) bit.v = 0; }
        if (this.phase === 'charge' && bit.y > 0.05 + bit.lag * 0.3) { bit.y = 0.05 + bit.lag * 0.3; bit.v = 0; }
      }
    }
    if (live <= 0) return;
    if (this.phase === 'up') {
      this.t += live;
      if (this.t >= this.plan.hang) {
        this.phase = 'down';
        this.t = 0;
        h.setGravity?.(this.plan.down);
        this.kickAll(-1);
        h.emit('whiff', h.ptr, 1);
        h.shake(0.4 + 0.3 * this.charge);
      }
    } else if (this.phase === 'down') {
      this.t += live;
      if (this.t >= GRAVITY.snap) {
        this.phase = 'cool';
        this.t = 0;
        h.setGravity?.(1);
      }
    } else if (this.phase === 'cool') {
      this.t += live;
      if (this.t >= GRAVITY.after) {
        this.phase = 'idle';
        this.t = 0;
        this.readyPing = 1;
        this.unlisten();
      }
    }
  }

  // ---------------------------------------------------------------------------------- drawing

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const b = getRoomBounds();
    h.toScreen(b.left, b.ceiling, this.scr);
    h.toScreen(b.right, b.floor, this.scr2);
    const x0 = this.scr.x, y0 = this.scr.y, x1 = this.scr2.x, y1 = this.scr2.y;
    const W = x1 - x0, H = y1 - y0;
    const flipped = this.phase === 'up';
    const active = flipped || this.phase === 'down';
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (active && W > 10 && H > 10) {
      // the room's light goes strange toward whichever way is down, and arrows stream that way
      const env = flipped ? Math.min(1, this.t / 0.12) : clamp01(1 - (this.t - (GRAVITY.snap - 0.2)) / 0.2);
      // (not while an impact frame traces this canvas: the wash would be traced as one big slab)
      if (artFlags.shadows) {
        const gr = g.createLinearGradient(0, flipped ? y0 : y1, 0, flipped ? y0 + H * 0.7 : y1 - H * 0.7);
        gr.addColorStop(0, `rgba(124,92,255,${(0.3 * env).toFixed(3)})`);
        gr.addColorStop(1, 'rgba(124,92,255,0)');
        g.fillStyle = gr;
        g.fillRect(x0, y0, W, H);
      }
      const cols = Math.max(4, Math.round(W / 62)), gap = Math.max(54, H / 7);
      const size = Math.min(15, W / cols * 0.2);
      const dir = flipped ? -1 : 1;
      const speed = (flipped ? this.plan.up : this.plan.down) * 260;
      g.save();
      g.beginPath(); g.rect(x0, y0, W, H); g.clip();
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (const [w, style] of [[size * 0.5 + 3, `rgba(42,33,64,${(0.3 * env).toFixed(3)})`], [size * 0.5, `rgba(255,255,255,${(0.55 * env).toFixed(3)})`]] as const) {
        g.beginPath();
        for (let i = 0; i < cols; i++) {
          const cx = x0 + (i + 0.5) * W / cols;
          const off = ((this.flow * speed * (0.8 + 0.4 * ((i * 0.618) % 1)) + i * 37) % gap);
          for (let y = -gap; y < H + gap; y += gap) {
            const cy = dir < 0 ? y1 - y - off : y0 + y + off;
            g.moveTo(cx - size, cy - dir * size * 0.55);
            g.lineTo(cx, cy + dir * size * 0.55);
            g.lineTo(cx + size, cy - dir * size * 0.55);
          }
        }
        g.lineWidth = w; g.strokeStyle = style; g.stroke();
      }
      g.restore();
    }
    if (this.bitsOn > 0.01 && W > 10) {
      for (const bit of this.bits) {
        const x = x0 + bit.x * W, y = y1 - 3 - bit.y * (H - 6);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.translate(x, y);
        g.rotate(bit.rot);
        g.globalAlpha = this.bitsOn;
        g.fillStyle = OUTLINE;
        g.fillRect(-bit.size / 2 - 1.5, -bit.size / 2 - 1.5, bit.size + 3, bit.size + 3);
        g.fillStyle = bit.col;
        g.fillRect(-bit.size / 2, -bit.size / 2, bit.size, bit.size);
      }
      g.globalAlpha = 1;
    }
    if (h.appear > 0.01 && !(active && this.lastKind === 'touch')) this.drawCursor(g, dpr);
  }

  /** The cursor: the switch in the glove's grip; a ring fills as it charges, a sweep runs while a flip is on. */
  private drawCursor(g: CanvasRenderingContext2D, dpr: number) {
    const h = this.h;
    const unit = h.unitCss() * h.appear;
    h.toScreen(this.cursor.x, this.cursor.y, this.scr);
    let x = this.scr.x, y = this.scr.y;
    const charging = this.phase === 'charge';
    const c = charging ? clamp01(this.held / GRAVITY.fullCharge) : 0;
    if (charging) { x += Math.sin(h.time * 61) * 2.2 * c; y += Math.cos(h.time * 53) * 2.2 * c; }
    const su = unit * 0.46;
    const key = `s${Math.round(this.lever * 10)}`;
    const k = Math.round(this.lever * 10) / 10;
    const sprite = this.cache.get(key, su * dpr, ART_BOX, (gg, u) => drawSwitch(gg, u, k));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.drawImage(sprite.canvas, x - sprite.ox / dpr, y - sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    h.drawFist(g, x - su * 0.2, y + su * 1.2, -Math.PI / 2, 1, h.appear * 0.8);
    const r = Math.max(16, unit * 0.62);
    const w = Math.max(3, unit * 0.075);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.save();
    g.lineCap = 'round';
    const ring = (frac: number, col: string) => {
      const a0 = -Math.PI / 2;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      g.lineWidth = w + 3; g.strokeStyle = OUTLINE; g.globalAlpha = 0.5; g.stroke();
      g.globalAlpha = 1;
      g.beginPath(); g.arc(x, y, r, a0, a0 + clamp01(frac) * Math.PI * 2);
      g.lineWidth = w; g.strokeStyle = col; g.stroke();
    };
    if (charging) {
      // not yet enough to flip: grey; then purple, gold when full
      const enough = this.held >= GRAVITY.minCharge;
      ring(c, !enough ? '#c9d3ea' : c >= 1 ? '#ffe14d' : '#b79cff');
    } else if (this.cooldown > 0) {
      ring(1 - this.cooldown, '#ffe14d');
    } else if (this.readyPing > 0) {
      const kk = 1 - this.readyPing;
      g.beginPath(); g.arc(x, y, r * (1 + 0.35 * kk), 0, Math.PI * 2);
      g.lineWidth = w * (1 - 0.6 * kk); g.strokeStyle = '#ffe14d'; g.globalAlpha = this.readyPing; g.stroke();
    }
    g.restore();
  }
}

export const gravityTool: ToolDef = {
  info: {
    id: 'gravity',
    group: 'over',
    name: 'Gravity Switch',
    blurb: 'Hold to charge, let go: down is now up. Then it isn\'t.',
    howTo: {
      mouse: 'Press and hold anywhere to charge · let go to flip gravity: it falls up, then back · hold longer for a harder flip',
      touch: 'Press and hold anywhere to charge · let go to flip gravity: it falls up, then back · hold longer for a harder flip',
    },
  },
  create: (host) => new GravityTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ART_BOX, 0.1, (gg, u) => drawSwitch(gg, u, 1));
  },
};
