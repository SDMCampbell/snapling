/**
 * Knocked-off voxels: small rigid Jolt cubes (LinearCast, LAYER_MOVING) in the voxel's color that
 * fly off, bounce around the room, then shrink away. One InstancedMesh draws all of them.
 * Capped (oldest are recycled first) so a frenzy can't flood the physics world.
 */
import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import { LAYER_MOVING, type Game } from '../core/contracts';
import { DAMAGE } from './tuning';

interface Chip {
  body: JoltNS.Body;
  id: JoltNS.BodyID;
  age: number;
  color: THREE.Color;
}

const BOX = new THREE.BoxGeometry(1, 1, 1);

export class DebrisPool {
  readonly mesh: THREE.InstancedMesh;
  private readonly chips: Chip[] = [];
  private readonly game: Game;
  private readonly size: number;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  spawned = 0;

  constructor(game: Game, voxelSize: number) {
    this.game = game;
    this.size = voxelSize;
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(BOX, this.material, DAMAGE.debrisMax);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(DAMAGE.debrisMax * 3), 3);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  get alive(): number { return this.chips.length; }

  /** Launch a cube at `at` (world) with velocity `vel`; color is sRGB 0xRRGGBB. */
  spawn(at: THREE.Vector3, vel: THREE.Vector3, colorHex: number): void {
    if (!Number.isFinite(at.x + at.y + at.z + vel.x + vel.y + vel.z)) return;
    if (this.chips.length >= DAMAGE.debrisMax) this.kill(0);
    const { Jolt, bodyInterface: bi } = this.game.physics;
    const h = this.size * 0.5;
    const half = new Jolt.Vec3(h, h, h);
    const shape = new Jolt.BoxShape(half, Math.min(0.05, h * 0.3)); // handed to the body
    const pos = new Jolt.RVec3(at.x, Math.max(at.y, h + 0.002), at.z);
    this.q.setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3));
    const rot = new Jolt.Quat(this.q.x, this.q.y, this.q.z, this.q.w);
    const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Dynamic, LAYER_MOVING);
    bcs.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    bcs.mFriction = 0.6;
    bcs.mRestitution = 0.4;
    bcs.mLinearDamping = 0.1;
    bcs.mAngularDamping = 0.3;
    const body = bi.CreateBody(bcs);
    Jolt.destroy(bcs); Jolt.destroy(half); Jolt.destroy(pos); Jolt.destroy(rot);
    if (!body) return;
    const id = new Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
    bi.AddBody(id, Jolt.EActivation_Activate);
    const v = new Jolt.Vec3(vel.x, vel.y, vel.z);
    bi.SetLinearVelocity(id, v);
    v.Set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30);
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

  update(dt: number): void {
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i];
      c.age += dt;
      if (c.age > DAMAGE.debrisLife) { this.kill(i); continue; }
      const bp = c.body.GetPosition();
      if (!Number.isFinite(bp.GetX() + bp.GetY() + bp.GetZ()) || bp.GetY() < -2) this.kill(i);
    }
    const n = this.chips.length;
    for (let i = 0; i < n; i++) {
      const c = this.chips[i];
      const bp = c.body.GetPosition();
      this.p.set(bp.GetX(), bp.GetY(), bp.GetZ());
      const br = c.body.GetRotation();
      this.q.set(br.GetX(), br.GetY(), br.GetZ(), br.GetW());
      const left = DAMAGE.debrisLife - c.age;
      const k = left < DAMAGE.debrisFade ? Math.max(0.01, left / DAMAGE.debrisFade) : Math.min(1, 0.4 + c.age * 8);
      this.s.setScalar(this.size * 1.05 * k);
      this.m4.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m4);
      this.mesh.setColorAt(i, c.color);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    while (this.chips.length > 0) this.kill(this.chips.length - 1);
    this.mesh.count = 0;
  }

  dispose(): void {
    this.clear();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
