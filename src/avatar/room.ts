/**
 * The 2D room's live bounds (left/right walls, floor line, ceiling). They follow the screen aspect,
 * so the avatar reads them every step and re-clamps itself when they change.
 */
export { getRoomBounds, onRoomBoundsChange, type RoomBounds } from '../engine/bounds';
