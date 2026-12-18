/**
 * The 2D room's current bounds (meters, world space, z = 0 plane).
 *
 * The room is fitted to the screen: its aspect follows the canvas (tall on phones in
 * portrait, wide on landscape / desktop), so the bounds change on resize / rotation.
 * Read them with getRoomBounds() and subscribe with onRoomBoundsChange(); both are also
 * re-exported from src/engine/index.ts (and EngineGame has .roomBounds / .onRoomBounds).
 *
 *   floor   = 0 (always)       ceiling = top inner face
 *   left / right = inner faces of the side walls (left < 0 < right, centred on x = 0)
 *
 * Colliders (src/room) sit exactly on these lines. Bodies found outside after a shrink are
 * moved back inside by the engine; entities that keep their own state (the avatar) should
 * also listen and re-clamp themselves.
 */
export interface RoomBounds {
  readonly left: number;
  readonly right: number;
  readonly floor: number;
  readonly ceiling: number;
  /** right - left */
  readonly width: number;
  /** ceiling - floor */
  readonly height: number;
  /** CSS pixels per meter at the current fit (for sizing screen-space things). */
  readonly pxPerMeter: number;
  /** Bumps on every change (cheap "did it change?" check). */
  readonly version: number;
}

/** Visible margins around the inner room (meters): wall bands, floor band, ceiling band. */
export interface StageFrame {
  readonly wall: number;
  readonly floorBand: number;
  readonly ceilingBand: number;
}

/** Camera frustum (world meters) covering the whole canvas. */
export interface StageView {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

/** Screen-space insets (CSS px) the HUD covers; the room is fitted inside the rest. */
export interface ViewInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** How many meters the shorter side of the fit area spans (portrait / landscape). */
const SHORT_SIDE_PORTRAIT = 2.3;
const SHORT_SIDE_LANDSCAPE = 2.85;

let current: RoomBounds = {
  left: -1.6, right: 1.6, floor: 0, ceiling: 3.4, width: 3.2, height: 3.4, pxPerMeter: 150, version: 0,
};
let frame: StageFrame = { wall: 0.14, floorBand: 0.42, ceilingBand: 0.12 };
let view: StageView = { left: -1.74, right: 1.74, bottom: -0.42, top: 3.52 };
const listeners: Array<(b: RoomBounds) => void> = [];

export function getRoomBounds(): RoomBounds {
  return current;
}
export function getStageFrame(): StageFrame {
  return frame;
}
export function getStageView(): StageView {
  return view;
}

/** Subscribe to bounds changes (resize / rotation). Returns an unsubscribe function. */
export function onRoomBoundsChange(cb: (b: RoomBounds) => void): () => void {
  listeners.push(cb);
  return () => {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  };
}

/** Is p inside the room, `margin` meters away from every face? */
export function insideRoom(x: number, y: number, margin = 0): boolean {
  const b = current;
  return x >= b.left + margin && x <= b.right - margin && y >= b.floor + margin && y <= b.ceiling - margin;
}

/**
 * Engine-internal: fit the stage to a canvas of w x h CSS px with HUD insets.
 * Returns true if the bounds changed (listeners have been notified).
 */
export function fitStage(w: number, h: number, insets: ViewInsets): boolean {
  const fitW = Math.max(80, w - insets.left - insets.right);
  const fitH = Math.max(80, h - insets.top - insets.bottom);
  const portrait = fitH >= fitW;
  const shortPx = Math.min(fitW, fitH);
  const ppm = shortPx / (portrait ? SHORT_SIDE_PORTRAIT : SHORT_SIDE_LANDSCAPE);
  const vw = fitW / ppm;
  const vh = fitH / ppm;

  // Frame bands: side walls ~0.14 m (at least 9 px), floor band scales a bit with height.
  const wall = Math.max(0.14, 9 / ppm);
  const floorBand = Math.min(0.85, Math.max(0.36, vh * 0.1));
  const ceilingBand = Math.max(0.12, 8 / ppm);

  const left = -vw / 2 + wall;
  const right = vw / 2 - wall;
  const ceiling = vh - floorBand - ceilingBand;

  view = {
    left: -vw / 2 - insets.left / ppm,
    right: vw / 2 + insets.right / ppm,
    bottom: -floorBand - insets.bottom / ppm,
    top: vh - floorBand + insets.top / ppm,
  };
  frame = { wall, floorBand, ceilingBand };

  const c = current;
  const same = Math.abs(c.left - left) < 1e-4 && Math.abs(c.right - right) < 1e-4
    && Math.abs(c.ceiling - ceiling) < 1e-4 && Math.abs(c.pxPerMeter - ppm) < 1e-3;
  if (same && c.version > 0) return false;
  current = {
    left, right, floor: 0, ceiling,
    width: right - left, height: ceiling,
    pxPerMeter: ppm,
    version: c.version + 1,
  };
  for (const cb of listeners.slice()) {
    try { cb(current); } catch (err) { console.error('[engine] room bounds listener failed', err); }
  }
  return true;
}
