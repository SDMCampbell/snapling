/**
 * Inline SVG icon set, drawn for Snapling: chunky 24px grid, 2.6px round strokes.
 * Use with `icon('camera')` -> an <span class="ico"> holding the SVG.
 */
import { h } from './dom';

const P: Record<string, string> = {
  camera:
    '<path d="M3.5 9A2.5 2.5 0 0 1 6 6.5h1.6L9.2 4h5.6l1.6 2.5H18A2.5 2.5 0 0 1 20.5 9v8.5A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z"/><circle cx="12" cy="13" r="3.6"/>',
  image:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><circle cx="9" cy="10" r="1.9"/><path d="M20.3 15.6 15.4 11 7 19.3"/>',
  play: '<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5A.8.8 0 0 0 8 5.2z" fill="currentColor"/>',
  back: '<path d="M14.5 5 7.5 12l7 7"/>',
  home: '<path d="M4 11 12 4l8 7"/><path d="M6.5 9.5V19a1 1 0 0 0 1 1h3v-5h3v5h3a1 1 0 0 0 1-1V9.5"/>',
  grid:
    '<rect x="4" y="4" width="7" height="7" rx="2.2"/><rect x="13" y="4" width="7" height="7" rx="2.2"/><rect x="4" y="13" width="7" height="7" rx="2.2"/><rect x="13" y="13" width="7" height="7" rx="2.2"/>',
  flip:
    '<path d="M4.5 11A7.5 7.5 0 0 1 17.6 6.4L19.5 8.3"/><path d="M19.5 4v4.3h-4.3"/><path d="M19.5 13A7.5 7.5 0 0 1 6.4 17.6L4.5 15.7"/><path d="M4.5 20v-4.3h4.3"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  jump: '<rect x="8.5" y="3.5" width="7" height="7" rx="1.6"/><path d="M4 20.5h16"/><path d="M6.5 16.5c1.2-1.6 2.6-2.4 4-2.6M17.5 16.5c-1.2-1.6-2.6-2.4-4-2.6" stroke-dasharray="1.6 2.2"/>',
  wave:
    '<path d="M8.2 12.5V6.6a1.6 1.6 0 0 1 3.2 0v4.9"/><path d="M11.4 11V5.2a1.6 1.6 0 0 1 3.2 0V11"/><path d="M14.6 11V7a1.6 1.6 0 0 1 3.2 0v6.6A6.4 6.4 0 0 1 11.4 20h-.3a6.3 6.3 0 0 1-5-2.5l-2.4-3.2a1.6 1.6 0 0 1 2.5-2l2 2.1"/><path d="M19.6 3.6c.9.6 1.5 1.5 1.7 2.6"/>',
  spin: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"/><path d="M19.5 3.5v4.8h-4.8"/>',
  sleep: '<path d="M19.8 14.6A8 8 0 1 1 9.4 4.2a6.4 6.4 0 0 0 10.4 10.4z"/>',
  sun:
    '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2.1M12 19.1v2.1M4.9 4.9l1.5 1.5M17.6 17.6l1.5 1.5M2.8 12h2.1M19.1 12h2.1M4.9 19.1l1.5-1.5M17.6 6.4l1.5-1.5"/>',
  pencil: '<path d="M4.5 19.5l1-4.4L15.6 5a2.1 2.1 0 0 1 3 0l.4.4a2.1 2.1 0 0 1 0 3L8.9 18.5z"/><path d="M13.6 7l3.4 3.4"/>',
  trash:
    '<path d="M4.5 7h15"/><path d="M9.5 7V4.6h5V7"/><path d="M6.6 7l.9 12a1.6 1.6 0 0 0 1.6 1.5h5.8a1.6 1.6 0 0 0 1.6-1.5l.9-12"/><path d="M10.2 11v5.5M13.8 11v5.5"/>',
  more: '<circle cx="5.5" cy="12" r="1.9" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.9" fill="currentColor" stroke="none"/>',
  eyes: '<circle cx="7.2" cy="12.4" r="4.4"/><circle cx="16.8" cy="11.6" r="4.4"/><circle cx="8" cy="13.6" r="1.5" fill="currentColor"/><circle cx="17.6" cy="12.8" r="1.5" fill="currentColor"/>',
  check: '<path d="M5 12.6 9.6 17 19 7.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  alert: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.8v5"/><circle cx="12" cy="16.3" r=".5" fill="currentColor"/>',
  sparkle:
    '<path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5z" fill="currentColor"/><path d="M18.5 15.5c.2 1.6 1 2.4 2.5 2.5-1.5.2-2.3 1-2.5 2.5-.2-1.5-1-2.3-2.5-2.5 1.5-.1 2.3-.9 2.5-2.5z" fill="currentColor"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"/><path d="M19.5 3.5v4.8h-4.8"/>',
  finger:
    '<path d="M9.5 13.5V5.2a1.7 1.7 0 0 1 3.4 0v6.3l4.4.9a2.4 2.4 0 0 1 1.9 2.7l-.6 4a3.4 3.4 0 0 1-3.3 2.9h-3.6a3.4 3.4 0 0 1-2.8-1.5l-3-4.4a1.6 1.6 0 0 1 2.6-1.8z"/>',
  bolt: '<path d="M13 3 5.5 13.2h5.6L10 21l8.5-10.6h-5.7z" fill="currentColor"/>',
  volume: '<path d="M4 9.5h3.5L12 5.6v12.8l-4.5-3.9H4z"/><path d="M15.6 9.2a4 4 0 0 1 0 5.6"/><path d="M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/>',
  mute: '<path d="M4 9.5h3.5L12 5.6v12.8l-4.5-3.9H4z"/><path d="M16 9.6l4.8 4.8M20.8 9.6 16 14.4"/>',
  help: '<circle cx="12" cy="12" r="8.6"/><path d="M9.6 9.7a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.8-1.1 1.5v.4"/><circle cx="12" cy="16.7" r=".5" fill="currentColor"/>',
  fist: '<path d="M6.5 11V8.4a1.6 1.6 0 0 1 3.2 0V10M9.7 9.6V7.6a1.6 1.6 0 0 1 3.2 0v2.2M12.9 9.8V8a1.6 1.6 0 0 1 3.2 0v2M16.1 10.2V9.4a1.6 1.6 0 0 1 3.2 0V14a6 6 0 0 1-6 6h-1.6a5.2 5.2 0 0 1-5.2-5.2V11"/><path d="M6.5 12.6h4.6a1.6 1.6 0 0 1 0 3.2H9"/>',
  toss: '<path d="M4.5 19.5C7 12 12 7.2 19 5.5"/><path d="M13.6 4.6l5.4.9-1 5.3"/><circle cx="6" cy="8" r="2.2"/>',
  swipe: '<path d="M3.5 12h12.5"/><path d="M12.5 7.8 16.8 12l-4.3 4.2"/><path d="M20 6.5v11"/><path d="M3.5 8h4M3.5 16h4"/>',
  orbit: '<ellipse cx="12" cy="12" rx="9" ry="4.6"/><circle cx="12" cy="12" r="2.3" fill="currentColor"/><path d="M17.6 5.9l2.7.6-.7 2.6"/>',
  undo: '<path d="M9 5.5 4.5 10 9 14.5"/><path d="M5 10h9a5 5 0 0 1 0 10h-3"/>',
  toolbox: '<path d="M3.5 10.5h17v8a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M3.5 10.5 5 7h14l1.5 3.5"/><path d="M9 7V5.2A1.2 1.2 0 0 1 10.2 4h3.6A1.2 1.2 0 0 1 15 5.2V7"/><path d="M10 13.5h4"/>',
  drop: '<path d="M12 3.8s-6 6.6-6 10.6a6 6 0 0 0 12 0c0-4-6-10.6-6-10.6z"/><path d="M9.2 14.6a2.8 2.8 0 0 0 2.4 2.7"/>',
  flat: '<path d="M3.5 17.5h17"/><path d="M5 17.5c0-2.6 3.1-4 7-4s7 1.4 7 4"/><path d="M8.5 6.5 12 10l3.5-3.5M12 4v6"/>',
  swap: '<path d="M7 4 3.5 7.5 7 11"/><path d="M3.5 7.5h13"/><path d="M17 13l3.5 3.5L17 20"/><path d="M20.5 16.5h-13"/>',
  heart: '<path d="M12 20s-7.6-4.5-7.6-10A4.3 4.3 0 0 1 12 7.5 4.3 4.3 0 0 1 19.6 10c0 5.5-7.6 10-7.6 10z"/><path d="M12 10.6v4.6M9.7 12.9h4.6"/>',
  fwd: '<path d="M9.5 5 16.5 12l-7 7"/>',
  star: '<path d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.5l-5.1 2.8 1.1-5.7-4.3-4 5.8-.7z"/>',
  history: '<path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4"/><path d="M4.5 4v4.2h4.2"/><path d="M12 8v4.4l3 1.8"/>',
  share: '<path d="M12 14.5V4"/><path d="M8 7.6 12 3.6l4 4"/><path d="M8.5 10.5H7A2.5 2.5 0 0 0 4.5 13v4.5A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5V13a2.5 2.5 0 0 0-2.5-2.5h-1.5"/>',
  download: '<path d="M12 4v10.5"/><path d="M8 10.6l4 4 4-4"/><path d="M5 19.5h14"/>',
  door: '<path d="M6.5 20.5V5A1.5 1.5 0 0 1 8 3.5h8A1.5 1.5 0 0 1 17.5 5v15.5"/><path d="M3.5 20.5h17"/><circle cx="14.4" cy="12.6" r="1.1" fill="currentColor" stroke="none"/>',
  open: '<path d="M13.5 4.5h6v6"/><path d="M19.5 4.5 11 13"/><path d="M17.5 14v4a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V8A1.5 1.5 0 0 1 6 6.5h4"/>',
};

export type IconName = keyof typeof P;

export function iconSvg(name: IconName, size = 24): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[name]}</svg>`;
}

export function icon(name: IconName, size = 24, extraClass = ''): HTMLSpanElement {
  return h('span', { class: ('ico ' + extraClass).trim(), html: iconSvg(name, size) });
}
