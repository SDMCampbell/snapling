/**
 * "Check the cut-out": the step between the photo and the creature. Shows the cut-out big over a
 * checkerboard (photo faintly behind, toggleable), the alternative cut-outs to pick from, a touch-up
 * brush (add / erase, size, undo, reset) drawn straight onto the image with finger or mouse, and a
 * live pixel preview of the creature it will become. "Bring it to life!" hands back the model.
 *
 * Rendering is ours (photo pixels + session.mask -> ImageData, ~2 ms at 512 px), so strokes stay
 * smooth; the true pixel preview comes from session.toModel(), debounced.
 */
import type { CutoutSession } from '../capture';
import type { VoxelModel } from '../core/contracts';
import { button } from './components';
import { clear, h } from './dom';
import { icon } from './icons';
import { buzz } from './platform';
import { portraitDataUrl } from './portrait';

type Mode = 'add' | 'erase';
const SIZES = [
  { id: 's', label: 'Small brush', r: 0.018, dot: 8 },
  { id: 'm', label: 'Medium brush', r: 0.036, dot: 14 },
  { id: 'l', label: 'Big brush', r: 0.065, dot: 20 },
] as const;

export function confidenceHint(c: number): { text: string; tone: 'good' | 'ok' | 'bad' } {
  if (c >= 0.55) return { text: 'Looks good', tone: 'good' };
  if (c >= 0.25) return { text: 'Might be missing bits', tone: 'ok' };
  return { text: 'Needs a touch-up', tone: 'bad' };
}

const ISSUE_TEXT: Record<string, string> = {
  'touches-3-borders': 'it may have grabbed some background',
  'full-frame': 'it may have grabbed the whole photo',
  tiny: 'it only found something small',
  fragmented: 'it came out a bit patchy',
  'weak-edges': 'the edges are fuzzy',
  'low-contrast': 'the background is a similar colour',
  empty: "it couldn't find anything",
};

export interface CutoutEditor {
  readonly el: HTMLElement;
  /** Focus the main button (keyboard users can press Enter straight away). */
  focus(): void;
  destroy(): void;
}

export function createCutoutEditor(opts: {
  session: CutoutSession;
  photo: Blob;
  onConfirm: (model: VoxelModel | null) => void;
  onRetake: () => void;
}): CutoutEditor {
  const s = opts.session;
  const W = s.width, H = s.height;
  let mode: Mode = 'erase';
  let size: (typeof SIZES)[number] = SIZES[1];
  let touching = false;
  let ghostOn = true;
  let destroyed = false;

  // ---- The board: ghost photo + cut-out + brush ring -------------------------
  const ghost = h('canvas', { class: 'cutout__ghost', width: W, height: H, 'aria-hidden': 'true' });
  const cut = h('canvas', { class: 'cutout__cut', width: W, height: H, 'data-testid': 'cutout-canvas', role: 'img', 'aria-label': 'Your cut-out' });
  const ring = h('div', { class: 'cutout__ring', hidden: true, 'aria-hidden': 'true' });
  const view = h('div', { class: 'cutout__view', style: `--ar: ${(W / H).toFixed(4)}`, 'data-testid': 'cutout-view' }, ghost, cut, ring);
  const board = h('div', { class: 'cutout__board checker' }, view);

  const cctx = cut.getContext('2d', { willReadFrequently: false })!;
  const frame = cctx.createImageData(W, H);
  let photoPx: Uint8ClampedArray | null = null;
  let dirty = true;

  (async () => {
    try {
      const bmp = await createImageBitmap(opts.photo, { imageOrientation: 'from-image' });
      if (destroyed) return;
      const g = ghost.getContext('2d')!;
      g.drawImage(bmp, 0, 0, W, H);
      photoPx = g.getImageData(0, 0, W, H).data;
      bmp.close?.();
    } catch (e) {
      console.warn('[ui] cut-out photo decode failed, showing a silhouette:', e);
    }
    dirty = true;
  })();

  let lastDraw = 0;
  let raf = 0;
  const render = () => {
    const m = s.mask, d = frame.data;
    if (photoPx) {
      for (let i = 0, j = 0; i < m.length; i++, j += 4) {
        d[j] = photoPx[j]; d[j + 1] = photoPx[j + 1]; d[j + 2] = photoPx[j + 2];
        d[j + 3] = m[i] * 255;
      }
    } else {
      for (let i = 0, j = 0; i < m.length; i++, j += 4) { d[j] = 110; d[j + 1] = 198; d[j + 2] = 255; d[j + 3] = m[i] * 255; }
    }
    cctx.putImageData(frame, 0, 0);
  };
  const loop = (t: number) => {
    raf = requestAnimationFrame(loop);
    if (!dirty || t - lastDraw < 30) return; // ~30 fps is plenty for brush feedback
    dirty = false;
    lastDraw = t;
    render();
  };
  raf = requestAnimationFrame(loop);

  // ---- Pointer painting ---------------------------------------------------
  let painting = 0; // pointerId + 1
  const toImage = (e: PointerEvent) => {
    const r = cut.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, r };
  };
  const placeRing = (e: PointerEvent) => {
    const { r } = toImage(e);
    const d = size.r * Math.max(r.width, r.height) * 2;
    ring.style.width = ring.style.height = `${d}px`;
    ring.style.transform = `translate(${e.clientX - r.left - d / 2}px, ${e.clientY - r.top - d / 2}px)`;
    ring.dataset.mode = mode;
  };
  const paint = (e: PointerEvent) => {
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      const p = toImage(ev);
      s.brush(Math.max(0, Math.min(1, p.x)), Math.max(0, Math.min(1, p.y)), size.r, mode);
    }
    dirty = true;
  };
  view.addEventListener('pointerdown', (e) => {
    if (!touching) { hintPulse(); return; }
    if (painting) return;
    e.preventDefault();
    painting = e.pointerId + 1;
    try { view.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    placeRing(e);
    ring.hidden = false;
    paint(e);
  });
  view.addEventListener('pointermove', (e) => {
    if (!touching) return;
    if (e.pointerType === 'mouse' || painting) { placeRing(e); ring.hidden = false; }
    if (painting === e.pointerId + 1) paint(e);
  });
  const endPaint = (e: PointerEvent) => {
    if (painting !== e.pointerId + 1) return;
    painting = 0;
    s.endStroke();
    if (e.pointerType !== 'mouse') ring.hidden = true;
    changed();
  };
  view.addEventListener('pointerup', endPaint);
  view.addEventListener('pointercancel', endPaint);
  view.addEventListener('pointerleave', (e) => { if (!painting && e.pointerType === 'mouse') ring.hidden = true; });

  // ---- Header ---------------------------------------------------------------
  const ghostBtn = h('button', {
    type: 'button', class: 'btn btn--secondary btn--round cutout__ghostbtn', 'aria-pressed': 'true',
    'aria-label': 'Show the photo behind', title: 'Show the photo behind', 'data-testid': 'cutout-ghost',
    onClick: () => {
      ghostOn = !ghostOn;
      ghostBtn.setAttribute('aria-pressed', String(ghostOn));
      view.classList.toggle('no-ghost', !ghostOn);
    },
  }, icon('image', 24));
  const head = h('header', { class: 'cutout__head' },
    button({ label: 'Retake', icon: 'back', variant: 'secondary', size: 'md', onClick: () => opts.onRetake(), testid: 'cutout-retake', className: 'cutout__retake' }),
    h('h2', { class: 'cutout__title' }, 'Is this your thing?'),
    ghostBtn,
  );

  // ---- Hint + preview -------------------------------------------------------
  const badge = h('span', { class: 'cutout__badge' });
  const hintText = h('span', { class: 'cutout__hinttext' });
  const hint = h('p', { class: 'cutout__hint', 'data-testid': 'cutout-hint', 'aria-live': 'polite' }, badge, hintText);
  const previewImg = h('img', { class: 'cutout__previewimg', alt: 'Pixel preview of your creature', 'data-testid': 'cutout-preview' });
  const previewSpin = h('span', { class: 'spinner', 'aria-hidden': 'true' });
  const preview = h('figure', { class: 'cutout__preview' },
    h('div', { class: 'cutout__previewbox' }, previewImg, previewSpin),
    h('figcaption', null, 'Your critter'));

  const hintPulse = () => {
    hint.classList.remove('is-nudge');
    void hint.offsetWidth;
    hint.classList.add('is-nudge');
    hintText.textContent = 'Tap "Touch up" to paint fixes on the picture.';
  };
  const renderHint = () => {
    const c = s.candidates[s.selected];
    const ch = confidenceHint(c?.confidence ?? 0);
    badge.textContent = s.edited ? 'Touched up' : ch.text;
    badge.dataset.tone = s.edited ? 'good' : ch.tone;
    if (touching) hintText.textContent = mode === 'add' ? 'Paint over bits that should be part of it.' : 'Paint over bits that should go.';
    else if (s.edited || ch.tone === 'good') hintText.textContent = 'Happy? Bring it to life!';
    else {
      const why = (c?.issues ?? []).map((i) => ISSUE_TEXT[i]).find(Boolean);
      hintText.textContent = why ? `Heads up: ${why}. Try another cut or touch it up.` : 'Try another cut, or touch it up.';
    }
  };

  // ---- Candidates (pick mode) ----------------------------------------------
  const candRow = h('div', { class: 'cutout__cands', role: 'radiogroup', 'aria-label': 'Pick the best cut-out' });
  const renderCands = () => {
    clear(candRow);
    if (s.candidates.length < 2) { candRow.hidden = true; return; }
    candRow.hidden = false;
    s.candidates.forEach((c, i) => {
      const ch = confidenceHint(c.confidence);
      const b = h('button', {
        type: 'button', class: `cand${i === s.selected ? ' is-selected' : ''}`, role: 'radio', 'aria-checked': String(i === s.selected),
        'data-testid': 'cutout-candidate', 'data-index': String(i),
        onClick: () => { if (i !== s.selected) { s.select(i); buzz(10); changed(); } },
      },
      h('span', { class: 'cand__img checker' }, h('img', { src: c.preview, alt: '' })),
      h('span', { class: 'cand__label' }, c.label),
      h('span', { class: 'cand__hint', 'data-tone': ch.tone }, ch.text));
      candRow.appendChild(b);
    });
  };
  const touchBtn = button({ label: 'Touch up', icon: 'pencil', variant: 'secondary', size: 'md', onClick: () => setTouching(true), testid: 'cutout-touchup', className: 'cutout__touchbtn' });
  const pickPanel = h('div', { class: 'cutout__pick' }, candRow, touchBtn);

  // ---- Tools (touch-up mode) -------------------------------------------------
  const modeBtn = (m: Mode, label: string, ico: 'plus' | 'close') => h('button', {
    type: 'button', class: `seg__btn seg__btn--${m}`, 'aria-pressed': String(mode === m), 'data-testid': `brush-${m}`,
    onClick: () => { mode = m; renderTools(); renderHint(); },
  }, icon(ico, 20), h('span', null, label));
  const addBtn = modeBtn('add', 'Add', 'plus');
  const eraseBtn = modeBtn('erase', 'Erase', 'close');
  const sizeBtns = SIZES.map((sz) => h('button', {
    type: 'button', class: 'size__btn', 'aria-label': sz.label, title: sz.label, 'aria-pressed': String(sz === size), 'data-testid': `brush-size-${sz.id}`,
    onClick: () => { size = sz; renderTools(); },
  }, h('span', { class: 'size__dot', style: `width:${sz.dot}px;height:${sz.dot}px` })));
  const undoBtn = button({ icon: 'undo', variant: 'secondary', size: 'icon', aria: 'Undo', onClick: () => { if (s.undo()) { changed(); buzz(8); } }, testid: 'cutout-undo', className: 'btn--round' });
  const resetBtn = button({ icon: 'refresh', variant: 'secondary', size: 'icon', aria: 'Start over', onClick: () => { s.reset(); changed(); }, testid: 'cutout-reset', className: 'btn--round' });
  const doneBtn = button({ label: 'Done', icon: 'check', variant: 'mint', size: 'md', onClick: () => setTouching(false), testid: 'cutout-touchdone' });
  const tools = h('div', { class: 'cutout__tools', hidden: true },
    h('div', { class: 'cutout__tools-row' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Brush' }, addBtn, eraseBtn), doneBtn),
    h('div', { class: 'cutout__tools-row' }, h('div', { class: 'size', role: 'group', 'aria-label': 'Brush size' }, sizeBtns), undoBtn, resetBtn),
  );
  const renderTools = () => {
    addBtn.setAttribute('aria-pressed', String(mode === 'add'));
    eraseBtn.setAttribute('aria-pressed', String(mode === 'erase'));
    sizeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SIZES[i] === size)));
    ring.dataset.mode = mode;
  };
  const setTouching = (on: boolean) => {
    // Keep the panel height steady so the picture doesn't jump when the tools swap in.
    if (on && !touching) controls.style.minHeight = `${controls.offsetHeight}px`;
    touching = on;
    tools.hidden = !on;
    pickPanel.hidden = on;
    view.classList.toggle('is-painting', on);
    root.classList.toggle('is-touching', on);
    if (!on) ring.hidden = true;
    renderTools();
    renderHint();
  };

  // ---- CTA ------------------------------------------------------------------
  const goBtn = button({ label: 'Bring it to life!', icon: 'sparkle', variant: 'primary', size: 'lg', className: 'btn--block cutout__go', onClick: () => confirm(), testid: 'cutout-go' });

  const controls = h('div', { class: 'cutout__controls' }, pickPanel, tools);
  const side = h('div', { class: 'cutout__side' },
    hint,
    controls,
    h('div', { class: 'cutout__footer' }, preview, goBtn));
  const root = h('div', { class: 'cutout', 'data-testid': 'cutout' }, head, board, side);

  // ---- Live pixel preview (true result, debounced) ---------------------------
  let version = 0;
  let previewTimer = 0;
  let latest: { v: number; model: VoxelModel } | null = null;
  const refreshPreview = () => {
    const v = ++version;
    preview.classList.add('is-busy');
    clearTimeout(previewTimer);
    previewTimer = window.setTimeout(async () => {
      try {
        const model = await s.toModel({ resolution: 32 });
        if (destroyed || v !== version) return;
        latest = { v, model };
        const url = portraitDataUrl(model, 192);
        if (url) previewImg.src = url;
        preview.classList.remove('is-busy');
        root.dataset.previewVersion = String(v);
      } catch (e) {
        console.warn('[ui] pixel preview failed:', e);
        preview.classList.remove('is-busy');
      }
    }, 220);
  };

  function changed() {
    dirty = true;
    // How much of the frame is "thing" (tests and a11y hooks read this; cheap, only on change).
    let sum = 0;
    const m = s.mask;
    for (let i = 0; i < m.length; i += 4) sum += m[i];
    root.dataset.coverage = (sum / (m.length / 4)).toFixed(4);
    root.dataset.selected = String(s.selected);
    renderCands();
    renderHint();
    refreshPreview();
  }

  let confirming = false;
  async function confirm() {
    if (confirming) return;
    confirming = true;
    goBtn.setAttribute('aria-busy', 'true');
    clearTimeout(previewTimer);
    let model: VoxelModel | null = latest && latest.v === version ? latest.model : null;
    if (!model) {
      try { model = await s.toModel({ resolution: 32 }); } catch (e) { console.warn('[ui] toModel failed:', e); model = null; }
    }
    opts.onConfirm(model);
  }

  const onKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (s.undo()) changed(); }
  };
  window.addEventListener('keydown', onKey);

  changed();
  setTouching(false);
  root.dataset.confidence = confidenceHint(s.confidence).tone;

  return {
    el: root,
    focus() { goBtn.focus({ preventScroll: true }); },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      clearTimeout(previewTimer);
      window.removeEventListener('keydown', onKey);
      root.remove();
    },
  };
}
