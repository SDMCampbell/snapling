/**
 * Where the room goes. In 2D the whole room is always visible and the engine fits it to the stage element,
 * so each screen tells the shell which part of the viewport the room may use (clear of its HUD).
 */
export interface StageLayout {
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** Draw the room as a framed "diorama" card instead of full-bleed. */
  framed: boolean;
}

export const FULL_BLEED: StageLayout = { top: 0, right: 0, bottom: 0, left: 0, framed: false };

/** Layout box in viewport px, ignoring CSS transforms (so intro slide-ins don't skew the stage). */
export function layoutBox(el: HTMLElement): { left: number; top: number; right: number; bottom: number; visible: boolean } {
  let x = 0, y = 0;
  let e: HTMLElement | null = el;
  while (e) {
    x += e.offsetLeft; y += e.offsetTop;
    e = e.offsetParent as HTMLElement | null;
  }
  const visible = el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
  return { left: x, top: y, right: x + el.offsetWidth, bottom: y + el.offsetHeight, visible };
}
