/**
 * A tool cooldown (pure, no DOM): `trigger()` starts it if it's ready, `tick(dt)` runs it down. The tool
 * ticks it with live time only (frozen frames don't count), so the sweep the player sees is never eaten
 * by an impact frame.
 */
export class Cooldown {
  private left = 0;
  readonly length: number;
  constructor(length: number) { this.length = length; }
  get ready(): boolean { return this.left <= 0; }
  /** Remaining share of the cooldown: 1 just used .. 0 ready. */
  get fraction(): number { return this.length > 0 ? Math.max(0, Math.min(1, this.left / this.length)) : 0; }
  /** Start the cooldown if it's ready; false (and nothing changes) while it's still running. */
  trigger(): boolean {
    if (!this.ready) return false;
    this.left = this.length;
    return true;
  }
  /** Run it down by `dt` seconds; true on the tick it becomes ready. */
  tick(dt: number): boolean {
    if (this.left <= 0 || !(dt > 0)) return false;
    this.left -= dt;
    if (this.left <= 0) { this.left = 0; return true; }
    return false;
  }
  reset(): void { this.left = 0; }
}
