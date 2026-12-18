/**
 * Jolt soft body for the 2D lattice (a flat sheet of vertices on z = 0: structural, shear and bend
 * edges; no tetrahedra or faces), with allocation-free access to vertex state through the WASM heap.
 *
 * Jolt keeps soft-body vertices relative to the body position (identity rotation). We read them
 * into world-space Float32Arrays each step (`read`) and write velocities back (`writeVelocities`),
 * which also pins every vertex to z = 0 with zero z velocity (the creature lives in the XY plane).
 * Vertex layout (Jolt SoftBodyVertex, 80 bytes): mPreviousPosition@0, mPosition@16, mVelocity@32,
 * mCollisionPlane@48, mCollidingShapeIndex@64, mHasContact@68, mLargestPenetration@72, mInvMass@76.
 * Offsets and stride are measured at runtime; the collision plane is only used if the layout matches.
 */
import type JoltNS from 'jolt-physics';
import { LAYER_MOVING, type JoltApi, type PhysicsWorld } from '../core/contracts';
import { EDGE_BEND, EDGE_SHEAR, type Lattice } from './lattice';
import { SIM, type BodyTuning } from './tuning';

export interface SoftBody {
  readonly n: number;
  readonly id: JoltNS.BodyID;
  /** World positions / velocities (stride 3, z = 0), valid after read(). */
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  /** 1 if the vertex rests on the floor or another upward-facing surface. */
  readonly contact: Uint8Array;
  readonly hasContactInfo: boolean;
  /** Per-vertex mass (kg). */
  readonly mass: Float32Array;
  read(): void;
  /** Write `vel` (xy) back, pinning every vertex to z = 0. */
  writeVelocities(): void;
  /** Write world positions from `pos` back to Jolt (uses the body position of the last read()). */
  writePositions(): void;
  /** Teleport: vertices = com + offsets (stride 3), velocities zero. */
  teleport(com: { x: number; y: number }, offsets: Float32Array): void;
  /**
   * Scale the rest shape (sx, sy in the body frame): rewrites every edge's rest length
   * so the sheet itself wants the new shape (the mallet pancake). (1, 1) restores it exactly.
   */
  setRestScale(sx: number, sy: number): void;
  dispose(): void;
}

/**
 * @param rest rest positions in meters relative to the rest center of mass (stride 3, z = 0)
 * @param floorY current floor height (the room may change with the screen)
 */
export function createSoftBody(
  physics: PhysicsWorld, lat: Lattice, rest: Float32Array, tuning: BodyTuning,
  spawn: { x: number; y: number }, floorY: () => number,
): SoftBody {
  const Jolt: JoltApi = physics.Jolt;
  const n = lat.vertexGrid.length;

  let mSum = 0;
  for (let i = 0; i < n; i++) mSum += lat.vertexMass[i];
  const mass = new Float32Array(n);
  for (let i = 0; i < n; i++) mass[i] = (tuning.mass * lat.vertexMass[i]) / mSum;

  const shared = new Jolt.SoftBodySharedSettings();
  const v = new Jolt.SoftBodySharedSettingsVertex();
  const f3 = new Jolt.Float3(0, 0, 0);
  for (let i = 0; i < n; i++) {
    f3.x = rest[i * 3]; f3.y = rest[i * 3 + 1]; f3.z = 0;
    v.mPosition = f3;
    v.mInvMass = 1 / mass[i];
    shared.mVertices.push_back(v);
  }
  Jolt.destroy(v);
  Jolt.destroy(f3);

  const ne = lat.edgeKind.length;
  for (let e = 0; e < ne; e++) {
    const kind = lat.edgeKind[e];
    const c = kind === EDGE_SHEAR ? tuning.shearCompliance : kind === EDGE_BEND ? tuning.bendCompliance : tuning.structuralCompliance;
    const edge = new Jolt.SoftBodySharedSettingsEdge(lat.edges[e * 2], lat.edges[e * 2 + 1], c);
    shared.mEdgeConstraints.push_back(edge);
    Jolt.destroy(edge);
  }
  shared.CalculateEdgeLengths();
  shared.Optimize(); // reorders constraints only; vertex indices are unchanged

  // Edge constraints live in the shared settings (Jolt Edge: uint32 mVertex[2], float mRestLength,
  // float mCompliance = 16 bytes); keep their rest vectors to rescale them (verified at runtime).
  const edgeArr = shared.mEdgeConstraints;
  const nEdge = edgeArr.size();
  let edgePtr = 0;
  const edgeRest = new Float32Array(nEdge * 2);
  if (nEdge > 1) {
    const e0 = edgeArr.at(0), e1 = edgeArr.at(1);
    const p0 = Jolt.getPointer(e0), p1 = Jolt.getPointer(e1);
    const U = Jolt.HEAPU32, F = Jolt.HEAPF32;
    if (p1 - p0 === 16 && U[p0 >> 2] === e0.get_mVertex(0) && U[(p0 >> 2) + 1] === e0.get_mVertex(1)
      && Math.abs(F[(p0 >> 2) + 2] - e0.get_mRestLength()) < 1e-6) {
      edgePtr = p0;
      for (let e = 0; e < nEdge; e++) {
        const a = U[(p0 >> 2) + e * 4], b = U[(p0 >> 2) + e * 4 + 1];
        edgeRest[e * 2] = rest[b * 3] - rest[a * 3];
        edgeRest[e * 2 + 1] = rest[b * 3 + 1] - rest[a * 3 + 1];
      }
    } else console.warn('[avatar] unexpected Jolt edge layout; flattening is visual only');
  }
  let scaleX = 1, scaleY = 1;

  const pos0 = new Jolt.RVec3(spawn.x, spawn.y, 0);
  const rot0 = new Jolt.Quat(0, 0, 0, 1);
  const cs = new Jolt.SoftBodyCreationSettings(shared, pos0, rot0, LAYER_MOVING);
  cs.mNumIterations = SIM.iterations;
  cs.mLinearDamping = SIM.linearDamping;
  cs.mFriction = SIM.friction;
  cs.mRestitution = SIM.restitution;
  cs.mPressure = 0;
  cs.mAllowSleeping = false; // a living thing never sleeps (physically)
  cs.mVertexRadius = SIM.vertexRadius;
  cs.mMaxLinearVelocity = SIM.maxLinearVelocity;
  cs.mUpdatePosition = true;
  const bi = physics.bodyInterface;
  const body = bi.CreateSoftBody(cs);
  Jolt.destroy(cs); // the body holds its own reference to `shared`
  Jolt.destroy(pos0);
  Jolt.destroy(rot0);
  // Copy the ID (Jolt hands out shared temporaries / references).
  const id = new Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
  bi.AddBody(id, Jolt.EActivation_Activate);

  const motion = Jolt.castObject(body.GetMotionProperties(), Jolt.SoftBodyMotionProperties);
  const v0 = motion.GetVertex(0);
  const p0 = Jolt.getPointer(v0);
  const stride = n > 1 ? Jolt.getPointer(motion.GetVertex(1)) - p0 : 80;
  const posOff = Jolt.getPointer(v0.mPosition) - p0;
  const velOff = Jolt.getPointer(v0.mVelocity) - p0;
  let hasContactInfo = false;
  if (stride === 80 && posOff === 16 && velOff === 32) {
    const im = Jolt.HEAPF32[(p0 + 76) >> 2];
    hasContactInfo = Math.abs(im - 1 / mass[0]) < 1e-3 * (1 / mass[0]);
  }
  if (!hasContactInfo) console.warn('[avatar] unexpected Jolt SoftBodyVertex layout; contact flags disabled', { stride, posOff, velOff });

  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const contact = new Uint8Array(n);
  const lastB = new Float64Array(3);
  const scratch = new Jolt.RVec3(0, 0, 0);
  let disposed = false;
  const base = () => Jolt.getPointer(motion.GetVertex(0));

  return {
    n, id, pos, vel, contact, hasContactInfo, mass,
    read() {
      const bp = body.GetPosition();
      const bx = bp.GetX(), by = bp.GetY(), bz = bp.GetZ();
      lastB[0] = bx; lastB[1] = by; lastB[2] = bz;
      const H = Jolt.HEAPF32;
      const fy = floorY();
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const a = (p + posOff) >> 2, b = (p + velOff) >> 2;
        pos[i * 3] = H[a] + bx; pos[i * 3 + 1] = H[a + 1] + by; pos[i * 3 + 2] = 0;
        vel[i * 3] = H[b]; vel[i * 3 + 1] = H[b + 1]; vel[i * 3 + 2] = 0;
        // Ground contact: Jolt resets mHasContact every update and keeps stale planes, so: on the
        // floor line in world space, or resting on an upward-facing Jolt plane while nearly still.
        let touch = pos[i * 3 + 1] < fy + SIM.vertexRadius + 0.012;
        if (!touch && hasContactInfo) {
          const c = (p + 48) >> 2;
          const ny = H[c + 1];
          const dist = H[c] * H[a] + ny * H[a + 1] + H[c + 2] * H[a + 2] + H[c + 3];
          touch = ny > 0.45 && dist < SIM.vertexRadius + 0.01 && dist > -0.05 && Math.hypot(H[b], H[b + 1]) < 0.25;
        }
        contact[i] = touch ? 1 : 0;
      }
    },
    writeVelocities() {
      const H = Jolt.HEAPF32;
      const zRel = -lastB[2];
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const b = (p + velOff) >> 2;
        H[b] = vel[i * 3]; H[b + 1] = vel[i * 3 + 1]; H[b + 2] = 0;
        H[((p + posOff) >> 2) + 2] = zRel;
      }
    },
    writePositions() {
      const H = Jolt.HEAPF32;
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const a = (p + posOff) >> 2;
        H[a] = pos[i * 3] - lastB[0]; H[a + 1] = pos[i * 3 + 1] - lastB[1]; H[a + 2] = -lastB[2];
      }
    },
    teleport(com, offsets) {
      scratch.Set(com.x, com.y, 0);
      bi.SetPosition(id, scratch, Jolt.EActivation_Activate);
      lastB[0] = com.x; lastB[1] = com.y; lastB[2] = 0;
      const H = Jolt.HEAPF32;
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const a = (p + posOff) >> 2, b = (p + velOff) >> 2, c = p >> 2; // c: previous position
        H[a] = offsets[i * 3]; H[a + 1] = offsets[i * 3 + 1]; H[a + 2] = 0;
        H[c] = offsets[i * 3]; H[c + 1] = offsets[i * 3 + 1]; H[c + 2] = 0;
        H[b] = 0; H[b + 1] = 0; H[b + 2] = 0;
      }
    },
    setRestScale(sx, sy) {
      if (!edgePtr || disposed) return;
      if (Math.abs(sx - scaleX) < 0.002 && Math.abs(sy - scaleY) < 0.002 && !(sx === 1 && sy === 1 && (scaleX !== 1 || scaleY !== 1))) return;
      scaleX = sx; scaleY = sy;
      const F = Jolt.HEAPF32;
      const b0 = edgePtr >> 2;
      for (let e = 0; e < nEdge; e++) {
        F[b0 + e * 4 + 2] = Math.hypot(edgeRest[e * 2] * sx, edgeRest[e * 2 + 1] * sy);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bi.RemoveBody(id);
      bi.DestroyBody(id);
      Jolt.destroy(id);
      Jolt.destroy(scratch);
    },
  };
}
