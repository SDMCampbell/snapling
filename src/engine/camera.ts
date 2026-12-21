import * as THREE from 'three';
import type { StageView } from './bounds';

const CAMERA_Z = 10;
/** Max shake offset (m) and roll (rad) at trauma 1. */
const SHAKE_OFFSET = 0.075;
const SHAKE_ROLL = 0.028;
const TRAUMA_DECAY = 1.7;

/**
 * The fixed 2D stage camera: an OrthographicCamera looking down -Z that shows the whole
 * room (the engine re-fits it on resize). Adds trauma-based screen shake (offset + a little
 * roll), toned down for prefers-reduced-motion.
 */
export class StageCamera {
  readonly camera: THREE.OrthographicCamera;
  private trauma = 0;
  private shakeTime = 0;
  private readonly shakeScale: number;
  private readonly base = new THREE.Vector3(0, 0, CAMERA_Z);
  private viewW = 1;
  private viewH = 1;
  /** Zoom punch (K.O. finisher): current zoom and the view centre it pulls toward (no shake). */
  private zoom = 1;
  private readonly center = new THREE.Vector3(0, 0, CAMERA_Z);
  private punchT = -1;
  private punchDur = 0;
  private punchPeak = 1;
  private readonly punchAt = new THREE.Vector2();
  /** Live point to follow while punched in (e.g. the creature's position), if given. */
  private punchFollow: { x: number; y: number } | null = null;
  /** Impact-frame snap: an instant push in on a point plus a Dutch tilt, on top of everything else. */
  private snapZoom = 1;
  private snapRoll = 0;
  private snapPull = 0;
  private readonly snapAt = new THREE.Vector2();
  /** Zoom actually used (punch x snap): what the frustum and the screen conversions use. */
  private effZoom = 1;
  /** While true, shake is held (not applied, not decaying): impact frames stand still, then shake. */
  holdShake = false;

  constructor() {
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
    this.camera.position.copy(this.base);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.shakeScale = reduced ? 0.25 : 1;
  }

  /** Fit the frustum to a view rectangle (world meters). */
  setView(v: StageView) {
    this.viewW = v.right - v.left;
    this.viewH = v.top - v.bottom;
    const c = this.camera;
    c.left = -this.viewW / 2;
    c.right = this.viewW / 2;
    c.top = this.viewH / 2;
    c.bottom = -this.viewH / 2;
    c.updateProjectionMatrix();
    this.base.set((v.left + v.right) / 2, (v.bottom + v.top) / 2, CAMERA_Z);
    this.center.copy(this.base);
    this.apply(0, 0, 0);
  }

  /** Stackable trauma, 0..1. */
  addTrauma(intensity: number) {
    if (!(intensity > 0)) return;
    this.trauma = Math.min(1, this.trauma + intensity);
  }

  /** Punch in on (x, y) to `zoom` over ~0.12 s, hold, ease back out by `dur` seconds. */
  punch(x: number, y: number, zoom: number, dur: number, follow?: { x: number; y: number }) {
    this.punchAt.set(x, y);
    this.punchFollow = follow ?? null;
    this.punchPeak = Math.max(1, Math.min(2, zoom));
    this.punchDur = Math.max(0.3, dur);
    this.punchT = 0;
  }

  /**
   * Impact frame: jump (no easing) to `zoom` around world point (x, y) with a camera roll of `roll`
   * radians. Stays until clearSnap(). Shake still applies on top. `pull` (0..1) also moves the view
   * toward the point, past the stage edges (for frames that don't show the room, so the action sits
   * near the middle even when it happens in a corner).
   */
  snap(x: number, y: number, zoom: number, roll: number, pull = 0) {
    this.snapAt.set(x, y);
    this.snapZoom = Math.max(1, Math.min(2, zoom));
    this.snapRoll = Math.max(-0.3, Math.min(0.3, roll));
    this.snapPull = Math.max(0, Math.min(1, pull));
  }

  clearSnap() {
    this.snapZoom = 1;
    this.snapRoll = 0;
    this.snapPull = 0;
  }

  private updatePunch(dt: number) {
    if (this.punchT < 0) return;
    this.punchT += dt;
    const f = this.punchFollow;
    if (f && Number.isFinite(f.x) && Number.isFinite(f.y)) {
      // follow softly (the subject drifts in slow motion; a hard lock would jitter)
      const a = 1 - Math.exp(-dt * 10);
      this.punchAt.x += (f.x - this.punchAt.x) * a;
      this.punchAt.y += (f.y - this.punchAt.y) * a;
    }
    const t = this.punchT, d = this.punchDur, inT = 0.12, outT = Math.min(0.45, d * 0.5);
    let k: number;
    if (t < inT) { const u = t / inT; k = 1 - (1 - u) * (1 - u); }
    else if (t < d - outT) k = 1;
    else if (t < d) { const u = (t - (d - outT)) / outT; k = 1 - u * u * (3 - 2 * u); }
    else { k = 0; this.punchT = -1; this.punchFollow = null; }
    this.zoom = 1 + (this.punchPeak - 1) * k;
    // pull the view toward the point, but never past the stage edges
    const maxX = (this.viewW / 2) * (1 - 1 / this.zoom), maxY = (this.viewH / 2) * (1 - 1 / this.zoom);
    const ox = THREE.MathUtils.clamp((this.punchAt.x - this.base.x) * k, -maxX, maxX);
    const oy = THREE.MathUtils.clamp((this.punchAt.y - this.base.y) * k, -maxY, maxY);
    this.center.set(this.base.x + ox, this.base.y + oy, CAMERA_Z);
  }

  /** Combine the punch with the impact snap into the camera's zoom + centre. */
  private applyZoom() {
    let z = this.zoom;
    if (this.snapZoom > 1 || this.snapPull > 0) {
      const zs = this.snapZoom;
      // zoom about the snap point (it stays put on screen), then keep inside the stage
      const cx = this.snapAt.x + (this.center.x - this.snapAt.x) / zs;
      const cy = this.snapAt.y + (this.center.y - this.snapAt.y) / zs;
      z = this.zoom * zs;
      const maxX = (this.viewW / 2) * (1 - 1 / z), maxY = (this.viewH / 2) * (1 - 1 / z);
      const k = this.snapPull;
      this.center.set(
        this.base.x + THREE.MathUtils.clamp(cx - this.base.x, -maxX, maxX) * (1 - k) + (this.snapAt.x - this.base.x) * k,
        this.base.y + THREE.MathUtils.clamp(cy - this.base.y, -maxY, maxY) * (1 - k) + (this.snapAt.y - this.base.y) * k,
        CAMERA_Z,
      );
    }
    this.effZoom = z;
    const c = this.camera;
    if (c.zoom !== z) { c.zoom = z; c.updateProjectionMatrix(); }
  }

  update(dt: number) {
    if (this.punchT < 0) this.center.copy(this.base);
    this.updatePunch(dt);
    this.applyZoom();
    this.shakeTime += dt;
    if (this.trauma <= 0 || this.holdShake) {
      this.apply(0, 0, 0);
      return;
    }
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * dt);
    const s = this.trauma * this.trauma * this.shakeScale;
    const t = this.shakeTime;
    const nx = Math.sin(t * 61.3) * 0.6 + Math.sin(t * 97.1 + 1.3) * 0.4;
    const ny = Math.sin(t * 71.7 + 2.1) * 0.6 + Math.sin(t * 89.3 + 0.4) * 0.4;
    const nr = Math.sin(t * 53.9 + 4.2) * 0.7 + Math.sin(t * 83.1) * 0.3;
    this.apply(nx * SHAKE_OFFSET * s, ny * SHAKE_OFFSET * s, nr * SHAKE_ROLL * s);
  }

  private apply(dx: number, dy: number, roll: number) {
    const c = this.camera;
    c.position.set(this.center.x + dx, this.center.y + dy, CAMERA_Z);
    c.rotation.set(0, 0, roll + this.snapRoll);
    c.updateMatrixWorld();
  }

  /** CSS-pixel point (relative to the canvas) -> world point on z = 0, ignoring shake. */
  screenToWorld(x: number, y: number, w: number, h: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      this.center.x + (x / w - 0.5) * this.viewW / this.effZoom,
      this.center.y + (0.5 - y / h) * this.viewH / this.effZoom,
      0,
    );
  }

  /** World point -> CSS-pixel point (relative to the canvas), including shake (= what is drawn). */
  worldToScreen(x: number, y: number, w: number, h: number, out: THREE.Vector2): THREE.Vector2 {
    const c = this.camera;
    const dx = x - c.position.x, dy = y - c.position.y;
    const r = -c.rotation.z;
    const cs = Math.cos(r), sn = Math.sin(r);
    const lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
    return out.set((lx * this.effZoom / this.viewW + 0.5) * w, (0.5 - ly * this.effZoom / this.viewH) * h);
  }

  /** Current camera roll (rad), so screen-space overlays can tilt with the world. */
  get roll() {
    return this.camera.rotation.z;
  }
}
