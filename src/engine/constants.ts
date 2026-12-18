/**
 * Shared engine/room constants. Other modules may import these (read-only).
 *
 * 2D: the room is fitted to the screen, so its size is NOT constant any more.
 * Use getRoomBounds() / onRoomBoundsChange() from './bounds' (re-exported by the engine).
 * The ROOM_* values below are kept only so 3D-era code still compiles; they describe a
 * typical room, not the current one.
 */

/** @deprecated 2D: use getRoomBounds().left/right. Typical half-width of the room (m). */
export const ROOM_HALF = 1.6;
/** @deprecated 2D: use getRoomBounds().ceiling. Typical inner height (m). */
export const ROOM_HEIGHT = 3.4;
/** @deprecated 2D: there are no cove colliders; the visual corner radius is 0.34 m (top corners only). */
export const ROOM_COVE_RADIUS = 0.34;
/** Floor height (always 0). */
export const FLOOR_Y = 0;

/** Fixed physics step. */
export const FIXED_DT = 1 / 60;
/** Maximum physics sub-steps per rendered frame (beyond that, time is dropped). */
export const MAX_SUBSTEPS = 4;
