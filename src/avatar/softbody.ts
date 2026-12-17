/**
 * Jolt soft body for a lattice, with allocation-free access to vertex state through the WASM heap.
 *
 * Jolt keeps soft-body vertices relative to the body position (identity rotation). We read them
 * into world-space Float32Arrays each step (`read`) and write velocities back (`writeVelocities`).
 * Vertex layout (Jolt SoftBodyVertex, 80 bytes): mPreviousPosition@0, mPosition@16, mVelocity@32,
 * mCollisionPlane@48, mCollidingShapeIndex@64, mHasContact@68, mLargestPenetration@72, mInvMass@76.
 * Position/velocity offsets and the stride are measured at runtime; Jolt's collision plane is only used when the measured layout matches.
 */
import type JoltNS from 'jolt-physics';
import { LAYER_MOVING, type JoltApi, type PhysicsWorld } from '../core/contracts';
import { EDGE_BEND, EDGE_SHEAR, EDGE_STRUCTURAL, type Lattice } from './lattice';
import { SIM, type BodyTuning } from './tuning';

/** Floor height (contract: the room floor is the plane y = 0). */
const FLOOR_Y = 0;

export interface SoftBody {
  readonly n: number;
  readonly id: JoltNS.BodyID;
  /** World positions / velocities (stride 3), valid after read(). */
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  /** 1 if the vertex rests on the floor or another upward-facing surface. */
  readonly contact: Uint8Array;
  readonly hasContactInfo: boolean;
  /** Per-vertex mass (kg). */
  readonly mass: Float32Array;
  read(): void;
  writeVelocities(): void;
  /** Write world positions from `pos` back to Jolt (uses the body position of the last read()). */
  writePositions(): void;
  /** Teleport: vertices = com + offsets (stride 3), velocities zero. */
  teleport(com: { x: number; y: number; z: number }, offsets: Float32Array): void;
  /** Raw bytes of vertex i (debugging the Jolt layout). */
  debugVertexBytes(i: number): number[];
  dispose(): void;
}

/**
 * @param restLocal rest positions in meters relative to the rest center of mass (stride 3)
 */
export function createSoftBody(
  physics: PhysicsWorld, lat: Lattice, restLocal: Float32Array, tuning: BodyTuning,
  spawn: { x: number; y: number; z: number },
): SoftBody {
  const Jolt: JoltApi = physics.Jolt;
  const n = lat.vertexGrid.length;

  // Per-vertex mass from the lattice's relative masses.
  let mSum = 0;
  for (let i = 0; i < n; i++) mSum += lat.vertexMass[i];
  const mass = new Float32Array(n);
  for (let i = 0; i < n; i++) mass[i] = (tuning.mass * lat.vertexMass[i]) / mSum;

  const shared = new Jolt.SoftBodySharedSettings();
  const v = new Jolt.SoftBodySharedSettingsVertex();
  const f3 = new Jolt.Float3(0, 0, 0);
  for (let i = 0; i < n; i++) {
    f3.x = restLocal[i * 3]; f3.y = restLocal[i * 3 + 1]; f3.z = restLocal[i * 3 + 2];
    v.mPosition = f3;
    v.mInvMass = 1 / mass[i];
    shared.mVertices.push_back(v);
  }
  Jolt.destroy(v);
  Jolt.destroy(f3);

  const compliance = [tuning.structuralCompliance, tuning.shearCompliance, tuning.bendCompliance];
  const ne = lat.edgeKind.length;
  for (let e = 0; e < ne; e++) {
    const kind = lat.edgeKind[e];
    const c = kind === EDGE_STRUCTURAL ? compliance[0] : kind === EDGE_SHEAR ? compliance[1] : kind === EDGE_BEND ? compliance[2] : compliance[0];
    const edge = new Jolt.SoftBodySharedSettingsEdge(lat.edges[e * 2], lat.edges[e * 2 + 1], c);
    shared.mEdgeConstraints.push_back(edge);
    Jolt.destroy(edge);
  }
  shared.CalculateEdgeLengths();

  for (let t = 0; t < lat.tets.length; t += 4) {
    const vol = new Jolt.SoftBodySharedSettingsVolume(lat.tets[t], lat.tets[t + 1], lat.tets[t + 2], lat.tets[t + 3], tuning.volumeCompliance);
    shared.mVolumeConstraints.push_back(vol);
    Jolt.destroy(vol);
  }
  shared.CalculateVolumeConstraintVolumes();

  for (let t = 0; t < lat.faces.length; t += 3) {
    const face = new Jolt.SoftBodySharedSettingsFace(lat.faces[t], lat.faces[t + 1], lat.faces[t + 2], 0);
    shared.AddFace(face);
    Jolt.destroy(face);
  }
  shared.Optimize(); // reorders constraints only; vertex indices are unchanged

  const pos0 = new Jolt.RVec3(spawn.x, spawn.y, spawn.z);
  const rot0 = new Jolt.Quat(0, 0, 0, 1);
  const cs = new Jolt.SoftBodyCreationSettings(shared, pos0, rot0, LAYER_MOVING);
  cs.mNumIterations = SIM.iterations;
  cs.mLinearDamping = SIM.linearDamping;
  cs.mFriction = SIM.friction;
  cs.mRestitution = SIM.restitution;
  cs.mPressure = tuning.pressure;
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

  // Measure the vertex layout.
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
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const a = (p + posOff) >> 2, b = (p + velOff) >> 2;
        pos[i * 3] = H[a] + bx; pos[i * 3 + 1] = H[a + 1] + by; pos[i * 3 + 2] = H[a + 2] + bz;
        vel[i * 3] = H[b]; vel[i * 3 + 1] = H[b + 1]; vel[i * 3 + 2] = H[b + 2];
        // Ground contact. Jolt resets mHasContact at the end of each update and keeps stale
        // collision planes for vertices out of range, so: touching the floor plane in world space,
        // or (cove / other surfaces) resting on an upward-facing Jolt plane while nearly still.
        const wy = pos[i * 3 + 1];
        let touch = wy < FLOOR_Y + SIM.vertexRadius + 0.012;
        if (!touch && hasContactInfo) {
          const c = (p + 48) >> 2;
          const ny = H[c + 1];
          const dist = H[c] * H[a] + ny * H[a + 1] + H[c + 2] * H[a + 2] + H[c + 3];
          touch = ny > 0.45 && dist < SIM.vertexRadius + 0.01 && dist > -0.05 && Math.hypot(H[b], H[b + 1], H[b + 2]) < 0.25;
        }
        contact[i] = touch ? 1 : 0;
      }
    },
    writeVelocities() {
      const H = Jolt.HEAPF32;
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const b = (p + velOff) >> 2;
        H[b] = vel[i * 3]; H[b + 1] = vel[i * 3 + 1]; H[b + 2] = vel[i * 3 + 2];
      }
    },
    writePositions() {
      const H = Jolt.HEAPF32;
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const a = (p + posOff) >> 2;
        H[a] = pos[i * 3] - lastB[0]; H[a + 1] = pos[i * 3 + 1] - lastB[1]; H[a + 2] = pos[i * 3 + 2] - lastB[2];
      }
    },
    teleport(com, offsets) {
      scratch.Set(com.x, com.y, com.z);
      bi.SetPosition(id, scratch, Jolt.EActivation_Activate);
      const H = Jolt.HEAPF32;
      let p = base();
      for (let i = 0; i < n; i++, p += stride) {
        const a = (p + posOff) >> 2, b = (p + velOff) >> 2, c = p >> 2; // c: previous position
        H[a] = offsets[i * 3]; H[a + 1] = offsets[i * 3 + 1]; H[a + 2] = offsets[i * 3 + 2];
        H[c] = offsets[i * 3]; H[c + 1] = offsets[i * 3 + 1]; H[c + 2] = offsets[i * 3 + 2];
        H[b] = 0; H[b + 1] = 0; H[b + 2] = 0;
      }
    },
    debugVertexBytes(i) {
      const p = base() + i * stride;
      return Array.from(Jolt.HEAPU8.subarray(p, p + stride));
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
