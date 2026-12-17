import * as THREE from 'three';
import { ROOM_HALF, ROOM_HEIGHT } from './constants';

const DEG = Math.PI / 180;

/** Frame-rate independent exponential smoothing factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/**
 * Orbit camera around a smoothed focus target. Yaw is free, pitch is clamped,
 * the camera never leaves the room's inner volume (spring-arm style shortening)
 * and never dips below the floor.
 */
export class OrbitRig {
  readonly camera: THREE.PerspectiveCamera;

  /** Where the camera looks (smoothed). */
  readonly target = new THREE.Vector3(0, 0.35, 0);
  /** Where focus() asked the camera to look. */
  readonly desiredTarget = new THREE.Vector3(0, 0.35, 0);

  yaw = 0; // radians, 0 = camera on +Z looking toward -Z (sees the creature's front)
  pitch = 28 * DEG;
  distance = 2.7;

  desiredYaw = 0;
  desiredPitch = 28 * DEG;
  desiredDistance = 2.7;

  readonly minPitch = 2 * DEG;
  readonly maxPitch = 72 * DEG;
  readonly minDistance = 1.1;
  readonly maxDistance = 4.6;

  /** Angular velocity for orbit inertia after the finger lifts (rad/s). */
  private yawVel = 0;
  private pitchVel = 0;
  private dragging = false;

  // --- trauma-based camera shake ---
  private trauma = 0;
  private shakeTime = 0;
  private readonly shakeScale: number;

  private readonly offset = new THREE.Vector3();
  private readonly lookAt = new THREE.Vector3();
  private readonly margin = 0.25;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.shakeScale = reduced ? 0.25 : 1;
    this.desiredYaw = this.yaw;
    this.desiredPitch = this.pitch;
    this.desiredDistance = this.distance;
  }

  focus(p: THREE.Vector3) {
    const m = 0.4;
    this.desiredTarget.set(
      THREE.MathUtils.clamp(p.x, -ROOM_HALF + m, ROOM_HALF - m),
      THREE.MathUtils.clamp(p.y, 0.15, ROOM_HEIGHT - 1),
      THREE.MathUtils.clamp(p.z, -ROOM_HALF + m, ROOM_HALF - m),
    );
  }

  /** Orbit by a screen-space drag delta (pixels), given the viewport height. */
  orbitBy(dxPx: number, dyPx: number, viewportH: number, dt: number) {
    const k = 3.2 / Math.max(320, viewportH); // full screen height drag ~ 3.2 rad
    const dYaw = -dxPx * k;
    const dPitch = dyPx * k * 0.75;
    this.desiredYaw += dYaw;
    this.desiredPitch = THREE.MathUtils.clamp(this.desiredPitch + dPitch, this.minPitch, this.maxPitch);
    if (dt > 0) {
      // low-passed velocity for inertia
      const a = 0.35;
      this.yawVel = this.yawVel * (1 - a) + (dYaw / dt) * a;
      this.pitchVel = this.pitchVel * (1 - a) + (dPitch / dt) * a;
    }
  }

  beginDrag() {
    this.dragging = true;
    this.yawVel = 0;
    this.pitchVel = 0;
  }

  endDrag(stillMs: number) {
    this.dragging = false;
    if (stillMs > 90) {
      this.yawVel = 0;
      this.pitchVel = 0;
    }
    const maxV = 9;
    this.yawVel = THREE.MathUtils.clamp(this.yawVel, -maxV, maxV);
    this.pitchVel = THREE.MathUtils.clamp(this.pitchVel, -maxV, maxV);
  }

  /** Add camera shake (0..1). Stacks, capped at 1, decays over ~0.6 s. */
  addTrauma(intensity: number) {
    if (!(intensity > 0)) return;
    this.trauma = Math.min(1, this.trauma + Math.min(1, intensity));
  }

  zoomBy(factor: number) {
    this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance * factor, this.minDistance, this.maxDistance);
  }

  /** Adapt the vertical FOV so narrow (portrait) screens keep a usable horizontal view. */
  setAspect(aspect: number) {
    const minHFov = 38 * DEG;
    const baseVFov = 46 * DEG;
    const vFovForH = 2 * Math.atan(Math.tan(minHFov / 2) / Math.max(0.1, aspect));
    const vfov = THREE.MathUtils.clamp(Math.max(baseVFov, vFovForH), baseVFov, 74 * DEG);
    this.camera.aspect = aspect;
    this.camera.fov = vfov / DEG;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number) {
    // Inertia
    if (!this.dragging && (this.yawVel !== 0 || this.pitchVel !== 0)) {
      this.desiredYaw += this.yawVel * dt;
      this.desiredPitch = THREE.MathUtils.clamp(this.desiredPitch + this.pitchVel * dt, this.minPitch, this.maxPitch);
      const decay = Math.exp(-4.5 * dt);
      this.yawVel *= decay;
      this.pitchVel *= decay;
      if (Math.abs(this.yawVel) < 0.01) this.yawVel = 0;
      if (Math.abs(this.pitchVel) < 0.01) this.pitchVel = 0;
    }

    const kAng = damp(this.dragging ? 22 : 12, dt);
    this.yaw += (this.desiredYaw - this.yaw) * kAng;
    this.pitch += (this.desiredPitch - this.pitch) * kAng;
    this.distance += (this.desiredDistance - this.distance) * damp(10, dt);
    this.target.lerp(this.desiredTarget, damp(5, dt));

    // Keep yaw numbers bounded without visible jumps.
    if (Math.abs(this.yaw) > 1000) {
      const wrap = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI;
      this.yaw -= wrap;
      this.desiredYaw -= wrap;
    }

    const cp = Math.cos(this.pitch);
    this.offset.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);

    // Spring arm: shorten the boom so the camera stays inside the room.
    let dist = this.distance;
    const t = this.target;
    const o = this.offset;
    const lim = ROOM_HALF - this.margin;
    if (o.x > 1e-5) dist = Math.min(dist, (lim - t.x) / o.x);
    else if (o.x < -1e-5) dist = Math.min(dist, (-lim - t.x) / o.x);
    if (o.z > 1e-5) dist = Math.min(dist, (lim - t.z) / o.z);
    else if (o.z < -1e-5) dist = Math.min(dist, (-lim - t.z) / o.z);
    if (o.y > 1e-5) dist = Math.min(dist, (ROOM_HEIGHT - this.margin - t.y) / o.y);
    dist = Math.max(0.3, dist);

    const cam = this.camera;
    cam.position.copy(t).addScaledVector(o, dist);
    if (cam.position.y < 0.12) cam.position.y = 0.12;
    this.lookAt.copy(t);
    cam.lookAt(this.lookAt);

    // Shake: rotation + a little translation driven by trauma^2 and smooth pseudo-noise.
    if (this.trauma > 0) {
      this.shakeTime += dt;
      const s = this.trauma * this.trauma * this.shakeScale;
      const T = this.shakeTime * 38;
      const n1 = Math.sin(T * 1.0) * 0.6 + Math.sin(T * 2.31 + 1.3) * 0.4;
      const n2 = Math.sin(T * 1.17 + 2.1) * 0.6 + Math.sin(T * 2.73 + 0.4) * 0.4;
      const n3 = Math.sin(T * 0.93 + 4.2) * 0.6 + Math.sin(T * 2.05 + 3.1) * 0.4;
      const maxAng = 0.045; // ~2.6 degrees
      cam.rotateX(n1 * maxAng * s);
      cam.rotateY(n2 * maxAng * s);
      cam.rotateZ(n3 * maxAng * 0.8 * s);
      cam.translateX(n2 * 0.05 * s);
      cam.translateY(n1 * 0.05 * s);
      this.trauma = Math.max(0, this.trauma - dt * 1.7);
    }
  }
}
