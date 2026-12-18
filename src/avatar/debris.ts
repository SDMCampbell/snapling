/**
 * Knocked-off pixels: small rigid Jolt squares (Plane2D: XY motion + Z rotation only, LinearCast,
 * LAYER_MOVING) in the pixel's color, with the creature's dark outline, that fly off, bounce around
 * the room, then shrink away. Two InstancedMeshes (outline + fill) draw all of them.
 * Capped (oldest are recycled first) so a frenzy can't flood the physics world.
 */
import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import { LAYER_MOVING, type Game } from '../core/contracts';
import { DAMAGE, LOOK } from './tuning';

interface Chip {
  body: JoltNS.Body;
  id: JoltNS.BodyID;
  age: number;
  color: THREE.Color;
}

const QUAD = new THREE.PlaneGeometry(1, 1);

export class DebrisPool {
  readonly group = new THREE.Group();
  private readonly fill: THREE.InstancedMesh;
  private readonly ink: THREE.InstancedMesh;
  private readonly chips: Chip[] = [];
  private readonly game: Game;
  private readonly size: number;
  private readonly fillMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly inkMat: THREE.MeshBasicMaterial;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0, 0, 1);
  spawned = 0;

  constructor(game: Game, pixelSize: number) {
    this.game = game;
    this.size = pixelSize;
    this.inkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(LOOK.outline, THREE.SRGBColorSpace) });
    this.fill = new THREE.InstancedMesh(QUAD, this.fillMat, DAMAGE.debrisMax);
    this.fill.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(DAMAGE.debrisMax * 3), 3);
    this.ink = new THREE.InstancedMesh(QUAD, this.inkMat, DAMAGE.debrisMax);
    for (const m of [this.fill, this.ink]) { m.count = 0; m.frustumCulled = false; }
    this.group.add(this.ink, this.fill);
  }

  get alive(): number { return this.chips.length; }

  /** Launch a square at `at` (world, z ignored) with velocity `vel`; color is sRGB 0xRRGGBB. */
  spawn(at: THREE.Vector3, vel: THREE.Vector3, colorHex: number, floorY = 0): void {
    if (!Number.isFinite(at.x + at.y + vel.x + vel.y)) return;
    if (this.chips.length >= DAMAGE.debrisMax) this.kill(0);
    const { Jolt, bodyInterface: bi } = this.game.physics;
    const h = this.size * 0.5;
    const half = new Jolt.Vec3(h, h, h);
    const shape = new Jolt.BoxShape(half, Math.min(0.05, h * 0.3)); // handed to the body
    const pos = new Jolt.RVec3(at.x, Math.max(at.y, floorY + h + 0.002), 0);
    this.q.setFromAxisAngle(this.axis, Math.random() * Math.PI * 2);
    const rot = new Jolt.Quat(this.q.x, this.q.y, this.q.z, this.q.w);
    const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Dynamic, LAYER_MOVING);
    bcs.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    bcs.mAllowedDOFs = Jolt.EAllowedDOFs_Plane2D;
    bcs.mFriction = 0.6;
    bcs.mRestitution = 0.4;
    bcs.mLinearDamping = 0.1;
    bcs.mAngularDamping = 0.3;
    const body = bi.CreateBody(bcs);
    Jolt.destroy(bcs); Jolt.destroy(half); Jolt.destroy(pos); Jolt.destroy(rot);
    if (!body) return;
    const id = new Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
    bi.AddBody(id, Jolt.EActivation_Activate);
    const v = new Jolt.Vec3(vel.x, vel.y, 0);
    bi.SetLinearVelocity(id, v);
    v.Set(0, 0, (Math.random() - 0.5) * 30);
    bi.SetAngularVelocity(id, v);
    Jolt.destroy(v);
    this.chips.push({ body, id, age: 0, color: new THREE.Color().setHex(colorHex, THREE.SRGBColorSpace) });
    this.spawned++;
  }

  private kill(i: number): void {
    const { Jolt, bodyInterface: bi } = this.game.physics;
    const c = this.chips[i];
    bi.RemoveBody(c.id);
    bi.DestroyBody(c.id);
    Jolt.destroy(c.id);
    this.chips.splice(i, 1);
  }

  update(dt: number, floorY = 0): void {
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i];
      c.age += dt;
      if (c.age > DAMAGE.debrisLife) { this.kill(i); continue; }
      const bp = c.body.GetPosition();
      if (!Number.isFinite(bp.GetX() + bp.GetY()) || bp.GetY() < floorY - 2) this.kill(i);
    }
    const n = this.chips.length;
    for (let i = 0; i < n; i++) {
      const c = this.chips[i];
      const bp = c.body.GetPosition();
      const br = c.body.GetRotation();
      this.q.set(br.GetX(), br.GetY(), br.GetZ(), br.GetW());
      const left = DAMAGE.debrisLife - c.age;
      const k = left < DAMAGE.debrisFade ? Math.max(0.01, left / DAMAGE.debrisFade) : Math.min(1, 0.4 + c.age * 8);
      const sz = this.size * k;
      this.p.set(bp.GetX(), bp.GetY(), 0.004);
      this.s.set(sz, sz, 1);
      this.m4.compose(this.p, this.q, this.s);
      this.fill.setMatrixAt(i, this.m4);
      this.fill.setColorAt(i, c.color);
      this.p.z = 0.002;
      const o = sz + this.size * 0.6 * k;
      this.s.set(o, o, 1);
      this.m4.compose(this.p, this.q, this.s);
      this.ink.setMatrixAt(i, this.m4);
    }
    this.fill.count = n;
    this.ink.count = n;
    this.fill.instanceMatrix.needsUpdate = true;
    this.ink.instanceMatrix.needsUpdate = true;
    if (this.fill.instanceColor) this.fill.instanceColor.needsUpdate = true;
  }

  clear(): void {
    while (this.chips.length > 0) this.kill(this.chips.length - 1);
    this.fill.count = 0;
    this.ink.count = 0;
  }

  dispose(): void {
    this.clear();
    this.fillMat.dispose();
    this.inkMat.dispose();
    this.group.removeFromParent();
  }
}
