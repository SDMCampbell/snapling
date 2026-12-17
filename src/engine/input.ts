import * as THREE from 'three';
import type { Entity, GrabCandidate, GrabHandle, TapEvent } from '../core/contracts';
import { FLOOR_Y, ROOM_HALF, ROOM_HEIGHT } from './constants';
import type { OrbitRig } from './camera';
import { HAND, pickDistance, type Hand, type PointerKind } from '../hand';

const VEL_SAMPLES = 8;
const VEL_WINDOW_MS = 90;
const MAX_FLING_SPEED = 14;
const HOVER_PICK_MS = 45;

/**
 * Gesture map
 *  mouse left / one finger, starting ON a grabbable entity:
 *    quick click/tap          -> punch (hand jabs; entity.receiveHit)
 *    hold 260 ms or drag      -> grab; release with velocity = throw
 *  mouse left / one finger, starting OFF entities:
 *    quick click/tap          -> whiff jab (+ onTap)
 *    drag                     -> swipe: slap whatever the hand passes over
 *  mouse right/middle drag    -> orbit camera; wheel -> zoom
 *  two fingers                -> orbit (centroid drag) + pinch zoom
 */
type Mode = 'idle' | 'pending' | 'grab' | 'swipe' | 'orbit' | 'two' | 'ignore';

interface PointerInfo {
  id: number;
  x: number;
  y: number;
}

interface SlapState {
  inside: boolean;
  lastInside: number;
  lastSlap: number;
}

export interface InputHost {
  readonly canvas: HTMLCanvasElement;
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: OrbitRig;
  readonly entities: readonly Entity[];
  readonly hand: Hand;
  emitTap(e: TapEvent): void;
}

export class InputController {
  /** Finger ray hit on the floor (y = 0), or null when no finger / mouse is over the room. */
  pointerWorld: THREE.Vector3 | null = null;

  private readonly host: InputHost;
  private readonly pointers: PointerInfo[] = [];
  private mode: Mode = 'idle';
  private kind: PointerKind = 'mouse';

  // primary pointer state
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private lastX = 0;
  private lastY = 0;
  private lastMoveTime = 0;
  private screenX = 0;
  private screenY = 0;
  private orbitPointerId = -1;
  private lastOrbitTime = 0;

  // entity under the press
  private candidate: GrabCandidate | null = null;
  private candidateEntity: Entity | null = null;

  // grab state
  private handle: GrabHandle | null = null;
  private readonly grabPlane = new THREE.Plane();
  private readonly grabTarget = new THREE.Vector3();
  private readonly sampleT = new Float64Array(VEL_SAMPLES);
  private readonly sampleP = new Float32Array(VEL_SAMPLES * 3);
  private sampleCount = 0;
  private sampleHead = 0;

  // swipe / slap
  private readonly slapStates = new Map<Entity, SlapState>();

  // two-finger
  private twoLastDist = 0;
  private twoLastCx = 0;
  private twoLastCy = 0;

  // hover
  private hoverMouse = false;
  private lastHoverPick = 0;

  // scratch
  private readonly ndc = new THREE.Vector2();
  private readonly ray = new THREE.Ray();
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR_Y);
  private readonly floorHit = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private readonly releaseVel = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private rect: DOMRect | null = null;
  private rectTime = 0;

  private readonly abort = new AbortController();

  constructor(host: InputHost) {
    this.host = host;
    const c = host.canvas;
    const opts: AddEventListenerOptions = { signal: this.abort.signal };
    c.style.touchAction = 'none';
    c.style.cursor = 'none'; // the hand is the cursor
    c.addEventListener('pointerdown', this.onDown, opts);
    c.addEventListener('pointermove', this.onMove, opts);
    c.addEventListener('pointerup', this.onUp, opts);
    c.addEventListener('pointercancel', this.onCancel, opts);
    c.addEventListener('lostpointercapture', this.onLostCapture, opts);
    c.addEventListener('pointerenter', this.onEnter, opts);
    c.addEventListener('pointerleave', this.onLeave, opts);
    c.addEventListener('wheel', this.onWheel, { signal: this.abort.signal, passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
    c.addEventListener('gesturestart', (e) => e.preventDefault(), opts); // iOS Safari
  }

  get isGrabbing() { return this.mode === 'grab'; }

  /** Call once per rendered frame (before physics). */
  update(_dt: number, now: number) {
    if (this.mode === 'pending' && now - this.downTime >= HAND.holdToGrabMs) {
      if (this.candidate) this.beginGrab(now);
      else this.enterSwipe();
    }
    if (this.mode === 'grab' && this.handle) {
      // Re-project each frame: the camera may move even if the finger doesn't.
      if (this.projectToGrabPlane(this.screenX, this.screenY)) {
        this.handle.move(this.grabTarget);
        this.host.hand.grabTo(this.grabTarget);
        this.pushSample(now);
      }
    }
    // Mouse resting over a creature that moves: refresh hover now and then.
    if (this.hoverMouse && this.mode === 'idle' && now - this.lastHoverPick > 150) this.updateHover(now);
    if (this.pointers.length > 0 || this.hoverMouse) this.updatePointerWorld(this.screenX, this.screenY);
  }

  // ---------------------------------------------------------------------------
  private getRect(): DOMRect {
    const now = performance.now();
    if (!this.rect || now - this.rectTime > 500) {
      this.rect = this.host.canvas.getBoundingClientRect();
      this.rectTime = now;
    }
    return this.rect;
  }

  private toNdc(x: number, y: number, out: THREE.Vector2) {
    const r = this.getRect();
    return out.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  }

  private setRayFromScreen(x: number, y: number) {
    this.toNdc(x, y, this.ndc);
    this.raycaster.setFromCamera(this.ndc, this.host.camera);
    this.ray.copy(this.raycaster.ray);
  }

  /** Tell the hand where to draw (touch: lifted above the finger so it stays visible). */
  private feedHand(x: number, y: number) {
    const oy = this.kind === 'touch' && this.mode !== 'grab' ? HAND.touchOffsetPx : 0;
    this.toNdc(x, y - oy, this.ndc);
    this.host.hand.setPointer(this.ndc.x, this.ndc.y, this.kind);
  }

  private updatePointerWorld(x: number, y: number) {
    this.setRayFromScreen(x, y);
    const hit = this.ray.intersectPlane(this.floorPlane, this.floorHit);
    this.pointerWorld = hit && Math.abs(hit.x) <= ROOM_HALF && Math.abs(hit.z) <= ROOM_HALF ? this.floorHit : null;
  }

  /** Closest entity under the screen point that accepts a grab. */
  private pickAt(x: number, y: number): boolean {
    this.setRayFromScreen(x, y);
    const ray = this.ray.clone(); // entities may keep it
    let best: GrabCandidate | null = null;
    let bestEntity: Entity | null = null;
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
      if (c && Number.isFinite(c.distance) && c.distance >= 0 && (!best || c.distance < best.distance)) {
        best = c;
        bestEntity = e;
      }
    }
    this.candidate = best;
    this.candidateEntity = bestEntity;
    return best !== null;
  }

  private updateHover(now: number) {
    this.lastHoverPick = now;
    this.setRayFromScreen(this.screenX, this.screenY);
    let over = false;
    const list = this.host.entities;
    for (let i = 0; i < list.length && !over; i++) {
      if (pickDistance(list[i], this.ray) !== null) over = true;
    }
    this.host.hand.setHover(over);
  }

  // --- grab ---------------------------------------------------------------------
  private beginGrab(now: number) {
    const cand = this.candidate;
    this.candidate = null;
    if (!cand) return;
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
      this.enterSwipe();
      return;
    }
    this.handle = handle;
    this.mode = 'grab';
    this.sampleCount = 0;
    this.host.hand.setPressed(false);
    this.host.hand.beginGrab(grabPoint);
    if (this.projectToGrabPlane(this.screenX, this.screenY)) {
      handle.move(this.grabTarget);
      this.host.hand.grabTo(this.grabTarget);
      this.pushSample(now);
    }
    this.feedHand(this.screenX, this.screenY);
  }

  private projectToGrabPlane(x: number, y: number): boolean {
    this.setRayFromScreen(x, y);
    const hit = this.ray.intersectPlane(this.grabPlane, this.tmp);
    if (!hit) return false;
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

  /** Finger velocity over the last ~90ms (damped if the finger stopped before lifting). */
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
    if (now - this.lastMoveTime > 100) v.multiplyScalar(0.25);
    const len = v.length();
    if (len > MAX_FLING_SPEED) v.multiplyScalar(MAX_FLING_SPEED / len);
    return v;
  }

  private endGrab(now: number, cancelled: boolean) {
    const h = this.handle;
    this.handle = null;
    if (!h) return;
    const v = cancelled ? this.releaseVel.set(0, 0, 0) : this.computeReleaseVelocity(now);
    const out = v.clone();
    try {
      h.release(out);
    } catch (err) {
      console.error('[engine] release() failed', err);
    }
    this.host.hand.endGrab(out);
  }

  // --- swipe / slap -------------------------------------------------------------
  private enterSwipe() {
    this.mode = 'swipe';
    this.candidate = null;
    this.candidateEntity = null;
    this.host.hand.setPressed(false);
    this.host.hand.setSwipe(true);
  }

  /** Screen-space sweep from (x0,y0) to (x1,y1): slap entities the hand passes over. */
  private sweep(x0: number, y0: number, x1: number, y1: number, now: number) {
    const list = this.host.entities;
    if (list.length === 0) return;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.min(48, Math.ceil(len / HAND.sweepStepPx)));
    const tSec = now / 1000;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.pick) continue;
      let st = this.slapStates.get(e);
      if (!st) {
        st = { inside: false, lastInside: -1, lastSlap: -1 };
        this.slapStates.set(e, st);
      }
      let hitAny = false;
      let lastHit = false;
      for (let k = 1; k <= n; k++) {
        const f = k / n;
        this.setRayFromScreen(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f);
        const d = pickDistance(e, this.ray);
        lastHit = d !== null;
        if (d === null) continue;
        hitAny = true;
        if (!st.inside && tSec - st.lastSlap > HAND.slapMinInterval) {
          this.ray.at(d, this.hitPoint);
          if (this.host.hand.slap(e, this.hitPoint, this.ray.direction)) {
            st.inside = true;
            st.lastSlap = tSec;
          }
        }
      }
      if (hitAny) st.lastInside = tSec;
      if (!lastHit && st.inside && tSec - st.lastInside > HAND.slapExitTime) st.inside = false;
    }
  }

  // ---------------------------------------------------------------------------
  private findPointer(id: number) {
    for (let i = 0; i < this.pointers.length; i++) if (this.pointers[i].id === id) return i;
    return -1;
  }

  private twoMetrics() {
    const a = this.pointers[0], b = this.pointers[1];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  private readonly onEnter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.kind = 'mouse';
    this.hoverMouse = true;
    this.screenX = e.clientX;
    this.screenY = e.clientY;
    this.feedHand(e.clientX, e.clientY);
    this.host.hand.setInside(true);
  };

  private readonly onDown = (e: PointerEvent) => {
    e.preventDefault();
    const now = performance.now();
    this.rect = null; // refresh layout on interaction
    const isMouse = e.pointerType === 'mouse';

    // Right / middle mouse: orbit the camera.
    if (isMouse && (e.button === 2 || e.button === 1)) {
      if (this.mode !== 'idle') return;
      try { this.host.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.mode = 'orbit';
      this.orbitPointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.lastOrbitTime = now;
      this.host.rig.beginDrag();
      return;
    }
    if (isMouse && e.button !== 0) return;
    if (this.findPointer(e.pointerId) >= 0) return;
    try { this.host.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    if (this.pointers.length >= 2 || this.mode === 'orbit') return;
    this.pointers.push({ id: e.pointerId, x: e.clientX, y: e.clientY });

    if (this.pointers.length === 1) {
      if (this.mode === 'ignore') this.mode = 'idle';
      this.kind = isMouse || e.pointerType === 'pen' ? 'mouse' : 'touch';
      this.mode = 'pending';
      this.downX = this.lastX = this.screenX = e.clientX;
      this.downY = this.lastY = this.screenY = e.clientY;
      this.downTime = this.lastMoveTime = now;
      const onEntity = this.pickAt(e.clientX, e.clientY);
      this.feedHand(e.clientX, e.clientY);
      this.host.hand.setInside(true);
      this.host.hand.setPressed(onEntity);
      this.host.hand.setHover(onEntity);
      this.updatePointerWorld(e.clientX, e.clientY);
      return;
    }

    // Second finger: two-finger camera (unless we're holding something).
    if (this.mode === 'grab') return;
    if (this.mode === 'swipe') this.host.hand.setSwipe(false);
    this.host.hand.setPressed(false);
    this.candidate = null;
    this.candidateEntity = null;
    this.mode = 'two';
    const m = this.twoMetrics();
    this.twoLastCx = m.cx;
    this.twoLastCy = m.cy;
    this.twoLastDist = m.d;
    this.lastOrbitTime = now;
    this.host.rig.beginDrag();
    this.host.hand.touchLifted();
  };

  private readonly onMove = (e: PointerEvent) => {
    const now = performance.now();

    if (this.mode === 'orbit' && e.pointerId === this.orbitPointerId) {
      const dtS = Math.max(1e-3, (now - this.lastOrbitTime) / 1000);
      this.host.rig.orbitBy(e.clientX - this.lastX, e.clientY - this.lastY, this.host.canvas.clientHeight, dtS);
      this.lastOrbitTime = now;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.lastMoveTime = now;
      // keep the hand under the mouse while orbiting
      this.screenX = e.clientX;
      this.screenY = e.clientY;
      this.feedHand(e.clientX, e.clientY);
      return;
    }

    const idx = this.findPointer(e.pointerId);
    if (idx < 0) {
      // Mouse hover: the hand follows; creatures can look at it.
      if (e.pointerType === 'mouse' && this.pointers.length === 0) {
        this.kind = 'mouse';
        this.hoverMouse = true;
        this.screenX = e.clientX;
        this.screenY = e.clientY;
        this.feedHand(e.clientX, e.clientY);
        this.host.hand.setInside(true);
        if (now - this.lastHoverPick > HOVER_PICK_MS) this.updateHover(now);
        this.updatePointerWorld(e.clientX, e.clientY);
      }
      return;
    }
    const p = this.pointers[idx];
    p.x = e.clientX;
    p.y = e.clientY;

    if (this.mode === 'two') {
      if (this.pointers.length < 2) return;
      const m = this.twoMetrics();
      const dtS = Math.max(1e-3, (now - this.lastOrbitTime) / 1000);
      this.host.rig.orbitBy(m.cx - this.twoLastCx, m.cy - this.twoLastCy, this.host.canvas.clientHeight, dtS);
      this.host.rig.zoomBy(this.twoLastDist / m.d);
      this.twoLastCx = m.cx;
      this.twoLastCy = m.cy;
      this.twoLastDist = m.d;
      this.lastOrbitTime = now;
      return;
    }
    if (idx !== 0 || this.mode === 'ignore') return;

    const px = this.screenX, py = this.screenY;
    this.screenX = e.clientX;
    this.screenY = e.clientY;
    this.lastMoveTime = now;
    this.feedHand(e.clientX, e.clientY);

    if (this.mode === 'pending') {
      const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
      if (moved > HAND.tapMaxPx) {
        if (this.candidate) {
          this.beginGrab(now);
        } else {
          this.enterSwipe();
          this.sweep(this.downX, this.downY, e.clientX, e.clientY, now);
        }
      }
    } else if (this.mode === 'swipe') {
      this.sweep(px, py, e.clientX, e.clientY, now);
    } else if (this.mode === 'grab' && this.handle) {
      if (this.projectToGrabPlane(e.clientX, e.clientY)) {
        this.handle.move(this.grabTarget);
        this.host.hand.grabTo(this.grabTarget);
        this.pushSample(now);
      }
    }
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.updatePointerWorld(e.clientX, e.clientY);
  };

  private finishPointer(e: PointerEvent, cancelled: boolean) {
    const now = performance.now();
    if (this.mode === 'orbit' && e.pointerId === this.orbitPointerId) {
      this.host.rig.endDrag(now - this.lastMoveTime);
      this.mode = 'idle';
      this.orbitPointerId = -1;
      return;
    }
    const idx = this.findPointer(e.pointerId);
    if (idx < 0) return;
    this.pointers.splice(idx, 1);

    if (this.mode === 'two') {
      this.host.rig.endDrag(now - this.lastOrbitTime);
      // Wait for every finger to lift before starting a new gesture.
      this.mode = this.pointers.length > 0 ? 'ignore' : 'idle';
      return;
    }
    if (this.mode === 'ignore') {
      if (this.pointers.length === 0) this.mode = 'idle';
      return;
    }
    if (idx !== 0 && this.pointers.length > 0) return; // a secondary finger lifted

    const hand = this.host.hand;
    if (this.mode === 'pending') {
      const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
      if (!cancelled && moved <= HAND.tapMaxPx && now - this.downTime <= HAND.tapMaxMs) {
        this.setRayFromScreen(e.clientX, e.clientY);
        const ray = this.ray.clone();
        const target = this.candidateEntity;
        hand.punch(ray, target);
        // Entities that can't take a hit still get the classic tap (poke).
        if (!target || !target.receiveHit) {
          const rect = this.getRect();
          this.host.emitTap({ ray: ray.clone(), screen: { x: e.clientX - rect.left, y: e.clientY - rect.top } });
        }
      }
    } else if (this.mode === 'grab') {
      this.endGrab(now, cancelled);
    } else if (this.mode === 'swipe') {
      hand.setSwipe(false);
    }
    hand.setPressed(false);
    this.candidate = null;
    this.candidateEntity = null;
    this.mode = 'idle';
    this.pointers.length = 0;
    this.slapStates.clear();
    if (e.pointerType !== 'mouse') {
      hand.touchLifted();
      hand.setHover(false);
      this.pointerWorld = null;
    }
  }

  private readonly onUp = (e: PointerEvent) => this.finishPointer(e, false);
  private readonly onCancel = (e: PointerEvent) => this.finishPointer(e, true);
  private readonly onLostCapture = (e: PointerEvent) => {
    if (this.findPointer(e.pointerId) >= 0 || e.pointerId === this.orbitPointerId) this.finishPointer(e, false);
  };
  private readonly onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && this.pointers.length === 0 && this.mode !== 'orbit') {
      this.hoverMouse = false;
      this.pointerWorld = null;
      this.host.hand.setInside(false);
      this.host.hand.setHover(false);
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
    if (this.mode === 'orbit' || this.mode === 'two') this.host.rig.endDrag(1000);
    for (const p of this.pointers) {
      try { this.host.canvas.releasePointerCapture(p.id); } catch { /* ignore */ }
    }
    this.pointers.length = 0;
    this.orbitPointerId = -1;
    this.candidate = null;
    this.candidateEntity = null;
    this.mode = 'idle';
    this.slapStates.clear();
    this.pointerWorld = null;
    this.host.hand.reset();
    this.host.hand.setInside(false);
  }

  dispose() {
    this.cancelAll();
    this.abort.abort();
  }
}
