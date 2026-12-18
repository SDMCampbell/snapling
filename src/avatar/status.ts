/**
 * Lingering tool effects (pure; unit tested). Each value is 0..1:
 *   wet        water / rag; dries linearly over ~20 s
 *   charged    taser; decays quickly once the zapping stops
 *   flattened  mallet; holds briefly, then springs back exponentially (~3.5 s total)
 *   scorched   long zaps; the status decays very slowly, the soot pixels stay until heal()
 */
import type { AvatarStatus } from '../core/contracts';
import { TOOLS } from './tuning';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class StatusFx implements AvatarStatus {
  wet = 0;
  charged = 0;
  flattened = 0;
  scorched = 0;
  private flatHold = 0;
  /** The pancake squashes in over a few frames (an instant rest-length jump folds the lattice). */
  private flatTarget = 0;
  /** True for the one update() in which a held pancake starts springing back (cartoon boing). */
  popped = false;

  addWet(v: number): void { this.wet = clamp01(this.wet + v); }
  addCharge(v: number): void { this.charged = clamp01(this.charged + v); }
  addScorch(v: number): void { this.scorched = clamp01(this.scorched + v); }
  /** A mallet blow: flatten by `v` (max with the current), and hold before springing back. */
  flatten(v: number): void {
    this.flatTarget = clamp01(Math.max(this.flattened, this.flatTarget, v));
    this.flatHold = TOOLS.flatHold;
  }

  update(dt: number): void {
    this.wet = clamp01(this.wet - TOOLS.dryRate * dt);
    this.charged = clamp01(this.charged - TOOLS.chargeDecay * dt);
    this.scorched = clamp01(this.scorched - TOOLS.scorchDecay * dt);
    this.popped = false;
    if (this.flatTarget > this.flattened) {
      this.flattened = Math.min(this.flatTarget, this.flattened + TOOLS.flatRise * dt);
      if (this.flattened >= this.flatTarget) this.flatTarget = 0;
    }
    if (this.flatHold > 0) {
      this.flatHold -= dt;
      if (this.flatHold <= 0 && this.flattened > 0.2) this.popped = true;
    } else {
      this.flattened *= Math.exp(-dt / TOOLS.flatTau);
      if (this.flattened < 0.01) this.flattened = 0;
    }
  }

  reset(): void {
    this.wet = this.charged = this.flattened = this.scorched = 0;
    this.flatHold = 0;
    this.flatTarget = 0;
    this.popped = false;
  }

  /** A plain snapshot (the contract's Readonly<AvatarStatus>). */
  snapshot(): AvatarStatus {
    return { wet: this.wet, charged: this.charged, flattened: this.flattened, scorched: this.scorched };
  }
}

/** Rest-shape scale (x, y) for a flattened amount: squashed down, widened (capped). */
export function flatScale(flattened: number): [number, number] {
  const sy = 1 - TOOLS.flatDepth * clamp01(flattened);
  const sx = Math.min(TOOLS.flatMaxWide, 1 / Math.pow(sy, 0.7));
  return [sx, sy];
}
