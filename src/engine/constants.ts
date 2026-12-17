/**
 * Shared engine/room constants. Other modules may import these (read-only).
 * Room: floor is y = 0, centered on the origin.
 */

/** Inner half-width of the room on X and Z (meters). The room is 6 x 6. */
export const ROOM_HALF = 3;
/** Inner height of the room (meters). */
export const ROOM_HEIGHT = 4;
/** Radius of the rounded cove where floor, walls and ceiling meet (visual + chamfer colliders). */
export const ROOM_COVE_RADIUS = 0.6;
/** Floor height. */
export const FLOOR_Y = 0;

/** Fixed physics step. */
export const FIXED_DT = 1 / 60;
/** Maximum physics sub-steps per rendered frame (beyond that, time is dropped). */
export const MAX_SUBSTEPS = 4;
