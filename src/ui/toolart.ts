/**
 * Tool icons. Uses the hand module's `drawToolIcon(id, ctx, sizePx)` (same art as the cursor) once
 * it's available; until then (or if it throws) a colourful inline-SVG stand-in is shown.
 */
import type { ToolId } from '../core/contracts';
import { h } from './dom';

const INK = '#2a2140';
const SVG: Record<ToolId, string> = {
  hand: `<path d="M14 26v-7a3 3 0 0 1 6 0v-2a3 3 0 0 1 6 0v1a3 3 0 0 1 6 0v2a3 3 0 0 1 6 0v10a12 12 0 0 1-12 12h-2a10 10 0 0 1-10-10z" fill="#fff"/><path d="M14 28h9a3 3 0 0 1 0 6h-4" fill="none"/>`,
  boxing: `<path d="M12 22a12 12 0 0 1 12-12h4a10 10 0 0 1 10 10v8a8 8 0 0 1-8 8H18a6 6 0 0 1-6-6z" fill="#ff5a4e"/><path d="M14 26a6 6 0 0 1 8-6" fill="none"/><rect x="16" y="36" width="16" height="7" rx="2.5" fill="#fff"/>`,
  mallet: `<rect x="21.5" y="20" width="5" height="24" rx="2.5" fill="#d9a066"/><rect x="8" y="7" width="32" height="15" rx="5" fill="#ff9f43"/><path d="M14 7v15M34 7v15" fill="none"/>`,
  bat: `<path d="M35 6.5a4.5 4.5 0 0 1 6.5 6.4L19 35.5l-6.4-6.4z" fill="#e3b277"/><path d="M12.6 29.1l6.4 6.4-6.5 6.5a2.3 2.3 0 0 1-3.2 0l-3.2-3.2a2.3 2.3 0 0 1 0-3.2z" fill="#5b4a80"/>`,
  pan: `<circle cx="20" cy="20" r="13" fill="#6f7686"/><circle cx="20" cy="20" r="8.5" fill="#8d95a6" stroke-width="2"/><path d="M29.5 29.5l11 11" stroke-width="6.5"/><path d="M29.5 29.5l11 11" stroke="#d9a066" stroke-width="2.5"/>`,
  taser: `<rect x="9" y="14" width="27" height="15" rx="4" fill="#ffd23f"/><path d="M18 29v10a3 3 0 0 0 3 3h3a3 3 0 0 0 3-3V29" fill="#3d3357"/><path d="M36 17h4M36 26h4" fill="none"/><path d="M41.5 13l-2 4.5 3 2-2 5" fill="none" stroke="#3fa9f5" stroke-width="2.4"/>`,
  water: `<rect x="14" y="17" width="18" height="25" rx="5" fill="#7fd0ff"/><path d="M14 27h18" fill="none" stroke-width="2"/><path d="M17 17v-5h12v5" fill="#fff"/><path d="M29 12h7l2 4h-9z" fill="#ff7aa8"/><path d="M41 10l3-2M42 15h3.5M41 20l3 2" fill="none" stroke="#3fa9f5" stroke-width="2.4"/>`,
  rag: `<path d="M9 12c6-3 10 3 16 0s9-2 14 1l-3 22c-5-3-8-3-13 0s-9 2-14-1z" fill="#59d8a5"/><path d="M14 18c4 2 8 2 12 0M13 26c4 2 8 2 12 0" fill="none" stroke-width="2"/><path d="M18 40l-1 4M27 39l1 4" fill="none" stroke="#3fa9f5" stroke-width="2.2"/>`,
  feather: `<path d="M38 7C24 8 13 19 12 34l4 2c13-3 23-13 22-29z" fill="#c9a6ff"/><path d="M8 42 30 16" fill="none"/><path d="M19 30l7 1M22 25l8 0M26 20l7-1" fill="none" stroke-width="2"/>`,
  slingshot: `<path d="M22 44V27L12 9M26 44V27l10-18" stroke-width="7"/><path d="M22 44V27L12 9M26 44V27l10-18" stroke="#d9a066" stroke-width="3.5"/><path d="M12 9c4 10 20 10 24 0" stroke="#ff5a4e" stroke-width="2.5"/><circle cx="24" cy="15" r="4.5" fill="#ff4f6d"/>`,
  plunger: `<path d="M18 30l16-16" stroke-width="8"/><path d="M18 30l16-16" stroke="#d9a066" stroke-width="4"/><path d="M8 30c0-6 6-12 12-12l6 6-8 14c-6 0-10-3-10-8z" fill="#ff4f5e"/><path d="M34 14c4-2 8 2 6 6" stroke="#ffd23f" stroke-width="3"/>`,
  anvil: `<path d="M5 15c5-3 9-3 13-3h26v7l-10 1c-3 3-3 6-2 9l5 2 2 8H11l2-8 5-2c1-3 1-6-2-8C12 19 8 18 5 15z" fill="#5d6478"/><path d="M18 12h26v4H18z" fill="#d7ddea"/><path d="M17 24h16" stroke="#ff5148" stroke-width="3"/>`,
  bubble: `<path d="M24 30l14 14" stroke-width="7"/><path d="M24 30l14 14" stroke="#7fd0ff" stroke-width="3.5"/><circle cx="17" cy="23" r="9" stroke-width="7"/><circle cx="17" cy="23" r="9" stroke="#ff7ab8" stroke-width="3.5"/><circle cx="34" cy="10" r="6" stroke="#7fe8ff" stroke-width="2"/><circle cx="10" cy="7" r="3.5" stroke="#ff9fe0" stroke-width="2"/>`,
  peel: `<path d="M24 14c-9-2-17 6-19 19 5 1 7-1 8-3 2-5 6-7 11-7z" fill="#ffd23f"/><path d="M24 14c9-2 17 6 19 19-5 1-7-1-8-3-2-5-6-7-11-7z" fill="#ffd23f"/><path d="M18 18c-2 10 1 18 6 18s8-8 6-18z" fill="#fff6c9"/><path d="M22 14v-5h4v5" fill="#8a5a2b"/>`,
  express: `<rect x="6" y="12" width="13" height="20" rx="2" fill="#ff5a4e"/><rect x="19" y="19" width="19" height="13" rx="5" fill="#3ec9b6"/><path d="M29 19v-8h6v8" fill="#4b3f78"/><path d="M38 30l6 6h-6z" fill="#ffd23f"/><circle cx="13" cy="36" r="4.5" fill="#4b3f78"/><circle cx="30" cy="36" r="4.5" fill="#4b3f78"/><path d="M3 42h42" stroke-width="2.5"/>`,
  gravity: `<rect x="9" y="5" width="24" height="38" rx="5" fill="#4b3f78"/><path d="M15 15l6-6 6 6" stroke="#ffe14d" stroke-width="3.5"/><path d="M15 33l6 6 6-6" stroke="#6f6596" stroke-width="3.5"/><path d="M21 24l17-10" stroke-width="7"/><path d="M21 24l17-10" stroke="#c9d3ea" stroke-width="3.5"/><circle cx="39" cy="13" r="5" fill="#ff5148"/>`,
  blackhole: `<ellipse cx="24" cy="26" rx="20" ry="7" transform="rotate(-14 24 26)" stroke="#ff7a3a" stroke-width="4"/><circle cx="24" cy="25" r="9" fill="#0b0614"/><path d="M6 30c8 6 28 4 36-8" stroke="#ffb347" stroke-width="3"/><rect x="8" y="8" width="5" height="5" fill="#ffd23f"/>`,
  overkill: `<path d="M15 31h18l3 13H12z" fill="#4b3f78"/><rect x="11" y="16" width="26" height="17" rx="5" fill="#ff5148"/><rect x="11" y="7" width="26" height="12" rx="4" fill="#f1eeff"/><path d="M17.5 7v12M24 7v12M30.5 7v12" fill="none" stroke-width="2"/><circle cx="24" cy="38" r="2.5" fill="#3df0ff"/>`,
};

export function toolSvg(id: ToolId, size = 40): string {
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SVG[id] ?? SVG.hand}</svg>`;
}

type DrawFn = (id: ToolId, ctx: CanvasRenderingContext2D, sizePx: number) => void;
let drawFn: DrawFn | null = null;
let loading: Promise<void> | null = null;
const pending = new Set<{ el: HTMLElement; id: ToolId; size: number }>();

/** Load the hand module's icon painter (lazy; the hand module also loads with the engine). */
function loadPainter(): Promise<void> {
  return (loading ??= import('../hand')
    .then((m) => {
      const fn = (m as Record<string, unknown>).drawToolIcon;
      if (typeof fn === 'function') drawFn = fn as DrawFn;
    })
    .catch((e) => { console.warn('[ui] tool icons: hand module unavailable, using stand-ins', e); })
    .then(() => {
      for (const p of pending) paint(p.el, p.id, p.size);
      pending.clear();
    }));
}

function paint(el: HTMLElement, id: ToolId, size: number): void {
  if (!drawFn) return;
  try {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const c = document.createElement('canvas');
    c.width = c.height = Math.round(size * dpr);
    c.style.width = c.style.height = `${size}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    drawFn(id, ctx, size);
    el.replaceChildren(c);
    el.dataset.art = 'hand';
  } catch (e) {
    console.warn('[ui] drawToolIcon failed, keeping stand-in:', e);
  }
}

/** A tool icon element (SVG stand-in now, swapped to the cursor art when it loads). */
export function toolIcon(id: ToolId, size = 40, cls = ''): HTMLElement {
  const el = h('span', { class: `tool-ico ${cls}`.trim(), 'data-tool': id, 'aria-hidden': 'true', html: toolSvg(id, size) });
  el.style.width = el.style.height = `${size}px`;
  if (drawFn) paint(el, id, size);
  else { pending.add({ el, id, size }); loadPainter(); }
  return el;
}

/** Repaint an existing icon element for another tool. */
export function setToolIcon(el: HTMLElement, id: ToolId, size: number): void {
  el.dataset.tool = id;
  el.innerHTML = toolSvg(id, size);
  if (drawFn) paint(el, id, size);
  else { pending.add({ el, id, size }); loadPainter(); }
}
