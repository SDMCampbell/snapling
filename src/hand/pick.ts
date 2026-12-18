import * as THREE from 'three';
import type { Entity } from '../core/contracts';

const _ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));

/** Ray-pick an entity, swallowing errors. Returns the distance along the ray or null. */
export function pickDistance(e: Entity, ray: THREE.Ray): number | null {
  if (!e.pick) return null;
  try {
    const c = e.pick(ray);
    return c && Number.isFinite(c.distance) && c.distance >= 0 ? c.distance : null;
  } catch (err) {
    console.error('[hand] pick() failed', err);
    return null;
  }
}

/** Does `e` cover the world point (x, y)? (2D: a ray straight down -Z through the point.) */
export function pickAtPoint(e: Entity, x: number, y: number): boolean {
  _ray.origin.set(x, y, 9);
  _ray.direction.set(0, 0, -1);
  return pickDistance(e, _ray.clone()) !== null;
}

/** The first entity (in list order) that covers (x, y) and can take a hit, or null. */
export function hittableAt(list: readonly Entity[], x: number, y: number): Entity | null {
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.receiveHit && e.pick && pickAtPoint(e, x, y)) return e;
  }
  return null;
}

/** Horizontal middle of `e` at height p.y (scan left / right until the picks miss). */
export function centerXAt(e: Entity, px: number, py: number): number {
  const step = 0.03;
  let l = px, r = px;
  for (let k = 1; k <= 40; k++) {
    const x = px - k * step;
    if (!pickAtPoint(e, x, py)) break;
    l = x;
  }
  for (let k = 1; k <= 40; k++) {
    const x = px + k * step;
    if (!pickAtPoint(e, x, py)) break;
    r = x;
  }
  return (l + r) / 2;
}
