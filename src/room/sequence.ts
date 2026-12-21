/**
 * Pure logic shared by the room gadgets (no three.js; unit tested in tests/room.sequence.test.ts):
 *   - CarryWatch: only a carry loads a gadget. The creature must be let go (dropped or flung) after a
 *     grab, and reach the gadget within a short window; taps, punches and bounces never count.
 *   - Sequence: a gadget's run after loading, as named phases with durations (shut -> spin -> spit ...).
 *   - inZone: is the creature's centre in a gadget's load zone (a circle or a box)?
 */

export class CarryWatch {
  /** Seconds after a release during which reaching the gadget still counts. */
  readonly window: number;
  constructor(window = 0.9) { this.window = window; }
  private grabbed = false;
  private since = -1;
  noteGrab(): void { this.grabbed = true; this.since = -1; }
  /** Let go (dropped or thrown). Only counts if it was being carried. */
  noteRelease(): void { if (this.grabbed) this.since = 0; this.grabbed = false; }
  tick(dt: number): void { if (this.since >= 0) { this.since += dt; if (this.since > this.window) this.since = -1; } }
  /** Is the player carrying it right now? */
  get carrying(): boolean { return this.grabbed; }
  /** A carry just ended and the window is still open. */
  get ready(): boolean { return !this.grabbed && this.since >= 0; }
  /** The gadget took it: close the window. */
  consume(): void { this.since = -1; }
  reset(): void { this.grabbed = false; this.since = -1; }
}

export interface PhaseSpec<N extends string = string> { name: N; dur: number }

/** A run of named phases. update() returns the phases entered this step (in order), so none is skipped. */
export class Sequence<N extends string = string> {
  private i = -1;
  private t = 0;
  readonly phases: readonly PhaseSpec<N>[];
  constructor(phases: readonly PhaseSpec<N>[]) { this.phases = phases; }
  get running(): boolean { return this.i >= 0; }
  /** The current phase, or null when idle. */
  get phase(): N | null { return this.i >= 0 ? this.phases[this.i].name : null; }
  /** Seconds into the current phase. */
  get elapsed(): number { return this.i >= 0 ? this.t : 0; }
  /** 0..1 through the current phase. */
  get k(): number { if (this.i < 0) return 0; const d = this.phases[this.i].dur; return d > 0 ? Math.min(1, this.t / d) : 1; }
  /** Start from the first phase; returns its name. */
  start(): N { this.i = 0; this.t = 0; return this.phases[0].name; }
  stop(): void { this.i = -1; this.t = 0; }
  /** Jump to a phase by name (e.g. 'cooldown' after a cancel). Returns false if there is no such phase. */
  jump(name: N): boolean {
    const j = this.phases.findIndex((p) => p.name === name);
    if (j < 0) return false;
    this.i = j; this.t = 0;
    return true;
  }
  update(dt: number): N[] {
    const entered: N[] = [];
    if (this.i < 0 || !(dt > 0)) return entered;
    this.t += dt;
    while (this.i >= 0 && this.t >= this.phases[this.i].dur) {
      this.t -= this.phases[this.i].dur;
      this.i++;
      if (this.i >= this.phases.length) { this.i = -1; this.t = 0; break; }
      entered.push(this.phases[this.i].name);
    }
    return entered;
  }
}

export type Zone = { x: number; y: number; r: number } | { x0: number; x1: number; y0: number; y1: number };
export function inZone(z: Zone, x: number, y: number): boolean {
  if (!Number.isFinite(x + y)) return false;
  if ('r' in z) return Math.hypot(x - z.x, y - z.y) < z.r;
  return x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1;
}

/** Horizontal placement for gadgets: a slot along the floor, kept inside the room's walls. */
export function slotX(left: number, right: number, width: number, side: 'left' | 'right', inset: number): number {
  const roomW = right - left;
  const pad = Math.max(0.06, Math.min(inset, roomW * 0.06));
  return side === 'left' ? left + pad + width / 2 : right - pad - width / 2;
}
