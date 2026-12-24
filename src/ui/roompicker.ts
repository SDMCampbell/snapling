/**
 * The room picker: a sheet of room cards (a pixel-art picture of the room and its attraction).
 * Opened from the door button in the play screen's top bar (or the R key on desktop). The choice
 * is remembered on this device (World.setRoom saves it). Keyboard: Tab / arrow keys move between
 * cards, Enter or Space picks, Escape closes.
 */
import { drawRoomPreview, makeCanvas, PREVIEW } from '../room/art';
import { ROOMS, type RoomId } from '../room/rooms';
import type { App } from './app';
import { sheet } from './components';
import { h } from './dom';

const previews = new Map<RoomId, string>();
/** The room's picture as a data URL (drawn once). */
export function roomPreviewUrl(id: RoomId): string {
  let url = previews.get(id);
  if (!url) {
    const def = ROOMS.find((r) => r.id === id) ?? ROOMS[0];
    const [c, g] = makeCanvas(PREVIEW.w, PREVIEW.h);
    try { drawRoomPreview(g, def); } catch (e) { console.warn('[ui] room preview:', e); }
    url = c.toDataURL();
    previews.set(id, url);
  }
  return url;
}

export function openRoomPicker(app: App, onPicked?: (id: RoomId) => void): () => void {
  const current = app.world.room;
  let close: () => void = () => {};
  const cards = ROOMS.map((r) => {
    const here = r.id === current;
    return h('button', {
      type: 'button',
      class: `room-card${here ? ' is-here' : ''}`,
      'aria-pressed': here ? 'true' : 'false',
      'aria-label': `${r.name}: ${r.attraction}${here ? ' (you are here)' : ''}`,
      'data-room': r.id,
      'data-testid': `room-${r.id}`,
      autofocus: here || undefined,
      onClick: () => {
        close();
        if (r.id !== app.world.room) {
          void app.world.setRoom(r.id).then((ok) => { if (ok) onPicked?.(r.id); });
        }
      },
    },
    h('img', { class: 'room-card__img', src: roomPreviewUrl(r.id), alt: '', width: PREVIEW.w, height: PREVIEW.h, draggable: 'false' }),
    h('span', { class: 'room-card__name' }, r.name),
    h('span', { class: 'room-card__what' }, r.attraction),
    here ? h('span', { class: 'room-card__here', 'aria-hidden': 'true' }, 'Here now') : null,
    );
  });
  const grid = h('div', { class: 'room-grid', role: 'group', 'aria-label': 'Rooms', 'data-testid': 'room-grid' }, cards);
  // arrow keys move between cards (a 2-column grid on phones, one row on wide screens)
  grid.addEventListener('keydown', (e) => {
    const i = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const cols = Math.max(1, Math.round(grid.clientWidth / Math.max(1, cards[0].offsetWidth)));
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : e.key === 'ArrowUp' ? -cols : 0;
    if (!step) return;
    e.preventDefault();
    cards[Math.max(0, Math.min(cards.length - 1, i + step))].focus();
  });
  const body = h('div', { class: 'rooms', 'data-testid': 'room-picker' },
    h('p', { class: 'rooms__lead' }, 'Most rooms have something to stuff it into. Carry it there and let go.'),
    grid,
  );
  close = sheet('Pick a room', body);
  // the current room's card gets the focus (openModal focuses the first button after a frame)
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const here = cards.find((c) => c.classList.contains('is-here'));
    if (here && body.isConnected) here.focus({ preventScroll: true });
  }));
  return close;
}
