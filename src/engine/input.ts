import * as THREE from 'three';
import type { Entity, GrabCandidate, GrabHandle, TapEvent } from '../core/contracts';
import { FLOOR_Y, ROOM_HALF, ROOM_HEIGHT } from './constants';
import type { OrbitRig } from './camera';

const TAP_MAX_PX = 8;
const TAP_MAX_MS = 300;
/** Holding still on a grabbable entity for this long starts a grab (hold-to-lift). */
const HOLD_TO_GRAB_MS = 260;
const VEL_SAMPLES = 8;
const VEL_WINDOW_MS = 90;
const MAX_FLING_SPEED = 14;

type Mode = 'idle' | 'pending' | 'grab' | 'orbit' | 'pinch';

interface PointerInfo {
  id: number;
  x: number;
  y: number;
}

export interface InputHost {
  readonly canvas: HTMLCanvasElement;
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: OrbitRig;
  readonly entities: readonly Entity[];
  emitTap(e: TapEvent): void;
}

/**
 * Pointer input: tap vs drag, grabbing entities via pick(), orbit + pinch for the camera,
 * finger velocity tracking for flings, and the finger's floor position.
 */
export class InputController {
  /** Finger ray hit on the floor (y = 0), or null when no finger / mouse is over the room. */
  pointerWorld: THREE.Vector3 | null = null;

  private readonly host: InputHost;
  private readonly pointers: PointerInfo[] = [];
  private mode: Mode = 'idle';

  // primary pointer state
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private lastX = 0;
  private lastY = 0;
  private lastMoveTime = 0;
  private lastOrbitTime = 0;
  private screenX = 0;
  private screenY = 0;

  // grab state
  private candidate: GrabCandidate | null = null;
  private handle: GrabHandle | null = null;
  private readonly grabPlane = new THREE.Plane();
  private readonly grabTarget = new THREE.Vector3();
  private readonly sampleT = new Float64Array(VEL_SAMPLES);
  private readonly sampleP = new Float32Array(VEL_SAMPLES * 3);
  private sampleCount = 0;
  private sampleHead = 0;

  // pinch
  private pinchLastDist = 0;

  // scratch
  private readonly ndc = new THREE.Vector2();
  private readonly ray = new THREE.Ray();
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR_Y);
  private readonly floorHit = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private readonly releaseVel = new THREE.Vector3();
  private hasPointerWorld = false;
  private hoverMouse = false;

  private readonly abort = new AbortController();

  constructor(host: InputHost) {
    this.host = host;
    const c = host.canvas;
    const opts: AddEventListenerOptions = { signal: this.abort.signal };
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', this.onDown, opts);
    c.addEventListener('pointermove', this.onMove, opts);
    c.addEventListener('pointerup', this.onUp, opts);
    c.addEventListener('pointercancel', this.onCancel, opts);
    c.addEventListener('lostpointercapture', this.onLostCapture, opts);
    c.addEventListener('pointerleave', this.onLeave, opts);
    c.addEventListener('wheel', this.onWheel, { signal: this.abort.signal, passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
    // iOS Safari: block gesture zoom on the canvas
    c.addEventListener('gesturestart', (e) => e.preventDefault(), opts);
  }

  get isGrabbing() { return this.mode === 'grab'; }

  /** Call once per rendered frame (after camera update). */
  update(_dt: number, now: number) {
    if (this.mode === 'pending' && this.candidate && now - this.downTime >= HOLD_TO_GRAB_MS) {
      this.beginGrab(now);
    }
    if (this.mode === 'grab' && this.handle) {
      // Re-project each frame: the camera may move even if the finger doesn't.
      if (this.projectToGrabPlane(this.screenX, this.screenY)) {
        this.handle.move(this.grabTarget);
        this.pushSample(now);
      }
    }
    if (this.pointers.length > 0 || this.hoverMouse) this.updatePointerWorld(this.screenX, this.screenY);
  }

  // ---------------------------------------------------------------------------
  private setRayFromScreen(x: number, y: number) {
    const rect = this.host.canvas.getBoundingClientRect();
    this.ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.host.camera);
    this.ray.copy(this.raycaster.ray);
  }

  private updatePointerWorld(x: number, y: number) {
    this.setRayFromScreen(x, y);
    const hit = this.ray.intersectPlane(this.floorPlane, this.floorHit);
    if (hit && Math.abs(hit.x) <= ROOM_HALF && Math.abs(hit.z) <= ROOM_HALF) {
      this.hasPointerWorld = true;
      this.pointerWorld = this.floorHit;
    } else {
      this.hasPointerWorld = false;
      this.pointerWorld = null;
    }
  }

  private clearPointerWorld() {
    this.hasPointerWorld = false;
    this.pointerWorld = null;
  }

  private pickAt(x: number, y: number): GrabCandidate | null {
    this.setRayFromScreen(x, y);
    const ray = this.ray.clone(); // entities may keep it
    let best: GrabCandidate | null = null;
    const list = this.host.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.pick) continue;
      let c: GrabCandidate | null = null;
      try {
        c = e.pick(ray);
      } catch (err) {
        console.error('[engine] pick() failed', err);
      }
      if (c && Number.isFinite(c.distance) && c.distance >= 0 && (!best || c.distance < best.distance)) best = c;
    }
    return best;
  }

  private beginGrab(now: number) {
    const cand = this.candidate;
    this.candidate = null;
    if (!cand) return;
    // Grab point at pointer-down, plane faces the camera through it.
    this.setRayFromScreen(this.downX, this.downY);
    const grabPoint = this.ray.at(cand.distance, this.tmp);
    this.host.camera.getWorldDirection(this.camDir);
    this.grabPlane.setFromNormalAndCoplanarPoint(this.camDir, grabPoint);
    let handle: GrabHandle | null = null;
    try {
      handle = cand.begin();
    } catch (err) {
      console.error('[engine] begin() failed', err);
    }
    if (!handle) {
      this.mode = 'orbit';
      this.host.rig.beginDrag();
      return;
    }
    this.handle = handle;
    this.mode = 'grab';
    this.sampleCount = 0;
    if (this.projectToGrabPlane(this.screenX, this.screenY)) {
      handle.move(this.grabTarget);
      this.pushSample(now);
    }
  }

  private projectToGrabPlane(x: number, y: number): boolean {
    this.setRayFromScreen(x, y);
    const hit = this.ray.intersectPlane(this.grabPlane, this.tmp);
    if (!hit) return false;
    // Keep the target inside the room, a little above the floor.
    const m = 0.15;
    this.grabTarget.set(
      THREE.MathUtils.clamp(hit.x, -ROOM_HALF + m, ROOM_HALF - m),
      THREE.MathUtils.clamp(hit.y, FLOOR_Y + 0.05, ROOM_HEIGHT - m),
      THREE.MathUtils.clamp(hit.z, -ROOM_HALF + m, ROOM_HALF - m),
    );
    return true;
  }

  private pushSample(now: number) {
    const h = this.sampleHead;
    this.sampleT[h] = now;
    this.sampleP[h * 3] = this.grabTarget.x;
    this.sampleP[h * 3 + 1] = this.grabTarget.y;
    this.sampleP[h * 3 + 2] = this.grabTarget.z;
    this.sampleHead = (h + 1) % VEL_SAMPLES;
    this.sampleCount = Math.min(VEL_SAMPLES, this.sampleCount + 1);
  }

  /** Finger velocity over the last ~90ms (zero if the finger stopped before lifting). */
  private computeReleaseVelocity(now: number): THREE.Vector3 {
    const v = this.releaseVel.set(0, 0, 0);
    if (this.sampleCount < 2) return v;
    const newest = (this.sampleHead - 1 + VEL_SAMPLES) % VEL_SAMPLES;
    if (now - this.sampleT[newest] > VEL_WINDOW_MS) return v;
    let oldest = newest;
    for (let k = 1; k < this.sampleCount; k++) {
      const idx = (newest - k + VEL_SAMPLES) % VEL_SAMPLES;
      if (this.sampleT[newest] - this.sampleT[idx] > VEL_WINDOW_MS) break;
      oldest = idx;
    }
    const dtMs = this.sampleT[newest] - this.sampleT[oldest];
    if (dtMs < 8) return v;
    const s = 1000 / dtMs;
    v.set(
      (this.sampleP[newest * 3] - this.sampleP[oldest * 3]) * s,
      (this.sampleP[newest * 3 + 1] - this.sampleP[oldest * 3 + 1]) * s,
      (this.sampleP[newest * 3 + 2] - this.sampleP[oldest * 3 + 2]) * s,
    );
    // If the finger has been still since the newest sample, damp the fling.
    if (now - this.lastMoveTime > 60) v.multiplyScalar(0.25);
    const len = v.length();
    if (len > MAX_FLING_SPEED) v.multiplyScalar(MAX_FLING_SPEED / len);
    return v;
  }

  private endGrab(now: number, cancelled: boolean) {
    const h = this.handle;
    this.handle = null;
    if (!h) return;
    const v = cancelled ? this.releaseVel.set(0, 0, 0) : this.computeReleaseVelocity(now);
    try {
      h.release(v.clone());
    } catch (err) {
      console.error('[engine] release() failed', err);
    }
  }

  // ---------------------------------------------------------------------------
  private findPointer(id: number) {
    for (let i = 0; i < this.pointers.length; i++) if (this.pointers[i].id === id) return i;
    return -1;
  }

  private pinchDistance() {
    const a = this.pointers[0], b = this.pointers[1];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private readonly onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { this.host.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (this.findPointer(e.pointerId) >= 0) return;
    if (this.pointers.length >= 2) return;
    this.pointers.push({ id: e.pointerId, x: e.clientX, y: e.clientY });
    const now = performance.now();

    if (this.pointers.length === 1) {
      this.mode = 'pending';
      this.downX = this.lastX = this.screenX = e.clientX;
      this.downY = this.lastY = this.screenY = e.clientY;
      this.downTime = this.lastMoveTime = this.lastOrbitTime = now;
      this.candidate = this.pickAt(e.clientX, e.clientY);
      this.updatePointerWorld(e.clientX, e.clientY);
      return;
    }

    // Second finger: pinch unless we're holding something.
    if (this.mode === 'grab') return;
    if (this.mode === 'orbit') this.host.rig.endDrag(1000);
    this.candidate = null;
    this.mode = 'pinch';
    this.pinchLastDist = Math.max(1, this.pinchDistance());
  };

  private readonly onMove = (e: PointerEvent) => {
    const now = performance.now();
    const idx = this.findPointer(e.pointerId);
    if (idx < 0) {
      // Mouse hover: still report where the cursor is so creatures can look at it.
      if (e.pointerType === 'mouse' && this.pointers.length === 0) {
        this.hoverMouse = true;
        this.screenX = e.clientX;
        this.screenY = e.clientY;
        this.updatePointerWorld(e.clientX, e.clientY);
      }
      return;
    }
    const p = this.pointers[idx];
    p.x = e.clientX;
    p.y = e.clientY;

    if (this.mode === 'pinch') {
      if (this.pointers.length < 2) return;
      const d = Math.max(1, this.pinchDistance());
      this.host.rig.zoomBy(this.pinchLastDist / d);
      this.pinchLastDist = d;
      return;
    }
    if (idx !== 0) return;

    this.screenX = e.clientX;
    this.screenY = e.clientY;
    this.lastMoveTime = now;

    if (this.mode === 'pending') {
      const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
      if (moved > TAP_MAX_PX) {
        if (this.candidate) {
          this.beginGrab(now);
        } else {
          this.mode = 'orbit';
          this.host.rig.beginDrag();
          // Apply the movement accumulated since pointer-down so the start doesn't feel sticky.
          this.lastX = this.downX;
          this.lastY = this.downY;
        }
      }
    }

    if (this.mode === 'orbit') {
      const dtS = Math.max(1e-3, (now - this.lastOrbitTime) / 1000);
      this.host.rig.orbitBy(e.clientX - this.lastX, e.clientY - this.lastY, this.host.canvas.clientHeight, dtS);
      this.lastOrbitTime = now;
    } else if (this.mode === 'grab' && this.handle) {
      if (this.projectToGrabPlane(e.clientX, e.clientY)) {
        this.handle.move(this.grabTarget);
        this.pushSample(now);
      }
    }
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.updatePointerWorld(e.clientX, e.clientY);
  };

  private finishPointer(e: PointerEvent, cancelled: boolean) {
    const idx = this.findPointer(e.pointerId);
    if (idx < 0) return;
    const now = performance.now();
    this.pointers.splice(idx, 1);

    if (this.mode === 'pinch') {
      if (this.pointers.length === 1) {
        // Continue as an orbit with the remaining finger, without a jump.
        const p = this.pointers[0];
        this.mode = 'orbit';
        this.lastX = this.screenX = p.x;
        this.lastY = this.screenY = p.y;
        this.lastOrbitTime = now;
        this.host.rig.beginDrag();
      } else if (this.pointers.length === 0) {
        this.mode = 'idle';
      }
      return;
    }

    if (idx !== 0 && this.pointers.length > 0) return; // a secondary finger lifted

    if (this.mode === 'pending') {
      const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
      if (!cancelled && moved <= TAP_MAX_PX && now - this.downTime <= TAP_MAX_MS) {
        this.setRayFromScreen(e.clientX, e.clientY);
        const rect = this.host.canvas.getBoundingClientRect();
        this.host.emitTap({
          ray: this.ray.clone(),
          screen: { x: e.clientX - rect.left, y: e.clientY - rect.top },
        });
      }
    } else if (this.mode === 'grab') {
      this.endGrab(now, cancelled);
    } else if (this.mode === 'orbit') {
      this.host.rig.endDrag(now - this.lastMoveTime);
    }
    this.candidate = null;
    this.mode = 'idle';
    this.pointers.length = 0;
    if (e.pointerType !== 'mouse') this.clearPointerWorld();
  }

  private readonly onUp = (e: PointerEvent) => this.finishPointer(e, false);
  private readonly onCancel = (e: PointerEvent) => this.finishPointer(e, true);
  private readonly onLostCapture = (e: PointerEvent) => {
    // Capture lost without an up/cancel (e.g. element hidden): treat as a release.
    if (this.findPointer(e.pointerId) >= 0) this.finishPointer(e, false);
  };
  private readonly onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && this.pointers.length === 0) {
      this.hoverMouse = false;
      this.clearPointerWorld();
    }
  };

  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.host.rig.zoomBy(Math.exp(THREE.MathUtils.clamp(delta, -200, 200) * 0.0015));
  };

  /** Force-release anything held (e.g. on pause / visibility change). */
  cancelAll() {
    const now = performance.now();
    if (this.mode === 'grab') this.endGrab(now, true);
    if (this.mode === 'orbit') this.host.rig.endDrag(1000);
    for (const p of this.pointers) {
      try { this.host.canvas.releasePointerCapture(p.id); } catch { /* ignore */ }
    }
    this.pointers.length = 0;
    this.candidate = null;
    this.mode = 'idle';
    this.clearPointerWorld();
  }

  /** True if pointerWorld is currently valid. */
  get hasPointer() { return this.hasPointerWorld; }

  dispose() {
    this.cancelAll();
    this.abort.abort();
  }
}
