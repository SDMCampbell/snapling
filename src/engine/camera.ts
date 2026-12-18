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
    this.apply(0, 0, 0);
  }

  /** Stackable trauma, 0..1. */
  addTrauma(intensity: number) {
    if (!(intensity > 0)) return;
    this.trauma = Math.min(1, this.trauma + intensity);
  }

  update(dt: number) {
    this.shakeTime += dt;
    if (this.trauma <= 0) {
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
    c.position.set(this.base.x + dx, this.base.y + dy, CAMERA_Z);
    c.rotation.set(0, 0, roll);
    c.updateMatrixWorld();
  }

  /** CSS-pixel point (relative to the canvas) -> world point on z = 0, ignoring shake. */
  screenToWorld(x: number, y: number, w: number, h: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      this.base.x + (x / w - 0.5) * this.viewW,
      this.base.y + (0.5 - y / h) * this.viewH,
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
    return out.set((lx / this.viewW + 0.5) * w, (0.5 - ly / this.viewH) * h);
  }

  /** Current camera roll (rad), so screen-space overlays can tilt with the world. */
  get roll() {
    return this.camera.rotation.z;
  }
}
