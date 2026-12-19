/**
 * Shareable K.O. card: a 1080x1350 picture of the pulped creature ("evidence photo" from the live
 * room, pixel-sharp), stamped CAUGHT, with the round's numbers. Shared with the Web Share API where
 * the device can share files, otherwise downloaded. Drawn entirely on this device; nothing is uploaded.
 */
import type { App } from './app';
import { button, toast } from './components';
import { h } from './dom';

export interface KoFacts {
  name: string;
  grudge?: string;
  round: number;
  secs: number;
  hits: number;
  bestCombo: number;
  best: 'first' | 'new' | 'none';
  prevBest: number | null;
}

const W = 1080, H = 1350;
const INK = '#2b2238', CORAL = '#ff6b57', CREAM = '#fff6ee', SUN = '#ffd23f', RED = '#e8364f';
const FONT = "'Fredoka', ui-rounded, 'Segoe UI', system-ui, sans-serif";

/** Grab the creature from the live room right now (a square around its body), or null. */
export function captureCreature(app: App): HTMLCanvasElement | null {
  const g = app.world.game;
  if (!g) return null;
  try {
    g.renderer.render(g.scene, g.camera); // the drawing buffer is only readable right after a render
    const src = g.renderer.domElement;
    const rect = src.getBoundingClientRect();
    const sx = src.width / Math.max(1, rect.width), sy = src.height / Math.max(1, rect.height);
    const p = { x: 0, y: 0 };
    if (!app.world.bodyScreenPos(p)) return null;
    const sb = app.stageBox;
    // frame the creature at about half the photo's height (it stays the star, with some room around it)
    const m = app.world.model;
    let side = 300;
    if (m) {
      const a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
      if (app.world.screenPos({ x: 0, y: 0, z: 0 }, a) && app.world.screenPos({ x: 0, y: m.size.y * m.voxelSize, z: 0 }, b)) side = Math.abs(a.y - b.y) * 2.1;
    }
    side = Math.max(150, Math.min(side, sb.right - sb.left, sb.bottom - sb.top, 360));
    // body center (CSS px, viewport) -> canvas px; nudge up so the floor shows under it
    let cx = (p.x - rect.left) * sx, cy = (p.y - rect.top - side * 0.08) * sy;
    const s = side * sx;
    cx = Math.max(s / 2, Math.min(src.width - s / 2, cx));
    cy = Math.max(s / 2, Math.min(src.height - s / 2, cy));
    const out = document.createElement('canvas');
    out.width = out.height = Math.round(s);
    out.getContext('2d')!.drawImage(src, cx - s / 2, cy - s / 2, s, s, 0, 0, s, s);
    return out;
  } catch (e) {
    console.warn('[share] capture failed', e);
    return null;
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, hh: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r);
  g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function outlinedText(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, stroke = INK, weight = 700) {
  g.font = `${weight} ${size}px ${FONT}`;
  g.lineJoin = 'round';
  g.lineWidth = Math.max(4, size * 0.12);
  g.strokeStyle = stroke;
  g.fillStyle = stroke;
  g.fillText(text, x, y + size * 0.07); // drop shadow
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
}

/** Shrink a font size until the text fits the width. */
function fit(g: CanvasRenderingContext2D, text: string, size: number, maxW: number, weight = 700): number {
  for (let s = size; s > 18; s -= 2) { g.font = `${weight} ${s}px ${FONT}`; if (g.measureText(text).width <= maxW) return s; }
  return 18;
}

export async function drawKoCard(facts: KoFacts, photo: HTMLCanvasElement | null): Promise<HTMLCanvasElement> {
  try { await (document as Document & { fonts?: FontFaceSet }).fonts?.load(`700 40px Fredoka`); } catch { /* offline: fallback font */ }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  // wallpaper: cream with the room's polka dots
  g.fillStyle = CREAM; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(232, 170, 160, 0.22)';
  for (let y = 40; y < H; y += 90) for (let x = (y / 90) % 2 ? 85 : 40; x < W; x += 90) { g.beginPath(); g.arc(x, y, 13, 0, Math.PI * 2); g.fill(); }

  // title
  g.save(); g.translate(W / 2, 196); g.rotate(-0.05);
  outlinedText(g, 'K.O.!', 0, 0, 200, CORAL);
  g.restore();

  // evidence photo (tilted polaroid) with a CAUGHT stamp
  const PW = 590, PY = 248;
  const frameBottom = PY + 30 + PW / 2 + PW / 2 + 86;
  g.save(); g.translate(W / 2, PY + PW / 2 + 30); g.rotate(-0.035);
  g.fillStyle = 'rgba(43,34,56,0.18)'; roundRect(g, -PW / 2 - 24 + 10, -PW / 2 - 24 + 14, PW + 48, PW + 110, 18); g.fill();
  g.fillStyle = '#fffdf8'; g.strokeStyle = INK; g.lineWidth = 8;
  roundRect(g, -PW / 2 - 24, -PW / 2 - 24, PW + 48, PW + 110, 18); g.fill(); g.stroke();
  if (photo) {
    g.imageSmoothingEnabled = false; // the creature is pixel art: keep it crisp
    g.drawImage(photo, -PW / 2, -PW / 2, PW, PW);
    g.imageSmoothingEnabled = true;
  } else {
    g.fillStyle = '#f3d9cf'; g.fillRect(-PW / 2, -PW / 2, PW, PW);
    outlinedText(g, '?', 0, 80, 260, '#fff');
  }
  g.lineWidth = 6; g.strokeRect(-PW / 2, -PW / 2, PW, PW);
  g.font = `600 44px ${FONT}`; g.fillStyle = INK;
  const nameSize = fit(g, facts.name, 48, PW - 40, 700);
  g.font = `700 ${nameSize}px ${FONT}`;
  g.fillText(facts.name, 0, PW / 2 + 62);
  // stamp
  g.save(); g.translate(PW / 2 - 150, PW / 2 - 110); g.rotate(-0.22);
  g.globalAlpha = 0.9;
  g.strokeStyle = RED; g.lineWidth = 12; roundRect(g, -170, -62, 340, 124, 14); g.stroke();
  g.lineWidth = 4; roundRect(g, -154, -46, 308, 92, 8); g.stroke();
  g.fillStyle = RED; g.font = `700 78px ${FONT}`; g.textBaseline = 'middle'; g.fillText('CAUGHT', 0, 4);
  g.restore();
  g.restore();
  g.textBaseline = 'alphabetic';

  // the crime
  let y = frameBottom + 70;
  if (facts.grudge) {
    const line = `Crime: ${facts.grudge.length > 60 ? facts.grudge.slice(0, 58).trimEnd() + '…' : facts.grudge}`;
    g.fillStyle = INK; g.font = `600 ${fit(g, line, 40, W - 160, 600)}px ${FONT}`;
    g.fillText(line, W / 2, y);
  } else {
    g.fillStyle = INK; g.font = `600 40px ${FONT}`;
    g.fillText(`Round ${facts.round}: pulped.`, W / 2, y);
  }

  // stat chips
  y += 40;
  const chips: [string, string, string][] = [
    [`${facts.secs.toFixed(1)}s`, 'to K.O.', '#fff3c4'],
    [String(facts.hits), 'hits', '#fffdf8'],
    [String(facts.bestCombo), 'best combo', '#fffdf8'],
  ];
  const CW = 280, gap = 30, cx0 = (W - (CW * 3 + gap * 2)) / 2;
  chips.forEach(([v, label, bg], i) => {
    const x = cx0 + i * (CW + gap);
    g.fillStyle = INK; roundRect(g, x, y + 8, CW, 150, 26); g.fill();
    g.fillStyle = bg; g.strokeStyle = INK; g.lineWidth = 6; roundRect(g, x, y, CW, 150, 26); g.fill(); g.stroke();
    g.fillStyle = INK; g.font = `700 ${fit(g, v, 72, CW - 30)}px ${FONT}`; g.fillText(v, x + CW / 2, y + 85);
    g.font = `500 32px ${FONT}`; g.fillStyle = '#5b4e6b'; g.fillText(label, x + CW / 2, y + 128);
  });
  // record ribbon
  if (facts.best !== 'none') {
    const text = facts.best === 'new' && facts.prevBest !== null ? `NEW BEST! ${(facts.prevBest - facts.secs).toFixed(1)}s faster` : 'FIRST K.O.!';
    g.save(); g.translate(cx0 + CW / 2 - 20, y - 6); g.rotate(-0.12);
    g.font = `700 34px ${FONT}`;
    const tw = g.measureText(text).width + 44;
    g.fillStyle = INK; roundRect(g, -tw / 2 + 4, -30, tw, 56, 28); g.fill();
    g.fillStyle = SUN; roundRect(g, -tw / 2, -34, tw, 56, 28); g.fill();
    g.strokeStyle = INK; g.lineWidth = 5; g.stroke();
    g.fillStyle = INK; g.textBaseline = 'middle'; g.fillText(text, 0, -5);
    g.restore();
    g.textBaseline = 'alphabetic';
  }

  // footer
  g.fillStyle = INK; g.fillRect(0, H - 86, W, 86);
  g.fillStyle = '#fff'; g.font = `700 40px ${FONT}`; g.textAlign = 'left';
  g.fillText('Snapling', 48, H - 30);
  g.font = `500 30px ${FONT}`; g.textAlign = 'right'; g.fillStyle = '#e9dff5';
  g.fillText('snap the thing that wronged you', W - 48, H - 32);
  return c;
}

const fileName = (name: string) => `snapling-ko-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'critter'}.png`;

/**
 * The share sheet over the K.O. card: a preview of the picture, Share (when the device can share
 * files) and Save image. Returns the element to mount; `onClose` runs when it closes.
 */
export async function openKoShare(app: App, host: HTMLElement, facts: KoFacts, onClose: () => void): Promise<void> {
  const photo = captureCreature(app);
  const canvas = await drawKoCard(facts, photo);
  const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) { toast("Couldn't make the picture on this device.", 'error'); return; }
  const name = fileName(facts.name);
  const file = new File([blob], name, { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  const text = `I pulped ${facts.name} in ${facts.secs.toFixed(1)}s on Snapling.`;
  const canShareFile = typeof navigator.canShare === 'function' && (() => { try { return navigator.canShare({ files: [file] }); } catch { return false; } })();

  const close = () => {
    sheet.classList.add('is-out');
    document.removeEventListener('keydown', onKey, true);
    setTimeout(() => { sheet.remove(); URL.revokeObjectURL(url); }, 200);
    onClose();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') { // keep focus inside the sheet (it is modal)
      const btns = [...sheet.querySelectorAll<HTMLElement>('.share-sheet__actions .btn')];
      const i = btns.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      btns[(i + (e.shiftKey ? -1 : 1) + btns.length) % btns.length]?.focus();
    }
  };
  const save = () => {
    const a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    toast(`Saved ${name}`, 'success');
  };
  const share = async () => {
    try { await navigator.share({ files: [file], title: 'Snapling K.O.', text }); }
    catch (e) { if ((e as Error)?.name !== 'AbortError') save(); }
  };
  const actions = [
    canShareFile ? button({ label: 'Share', icon: 'share', variant: 'primary', size: 'md', className: 'btn--block', testid: 'share-go', onClick: () => void share() }) : null,
    button({ label: 'Save', icon: 'download', variant: canShareFile ? 'secondary' : 'primary', size: 'md', className: 'btn--block', testid: 'share-save', onClick: save }),
    button({ label: 'Back', variant: 'ghost', size: 'md', className: 'btn--block', testid: 'share-close', onClick: close }),
  ];
  const sheet = h('div', { class: 'share-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Share your K.O.', 'data-testid': 'share-sheet' },
    h('div', { class: 'share-sheet__scrim', onClick: close }),
    h('div', { class: 'card share-sheet__card' },
      h('img', { class: 'share-sheet__img', src: url, alt: `K.O. card: ${text}`, 'data-testid': 'share-img' }),
      h('div', { class: 'share-sheet__actions' }, actions),
    ),
  );
  host.appendChild(sheet);
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => sheet.querySelector<HTMLElement>('.share-sheet__actions .btn')?.focus({ preventScroll: true }));
}
