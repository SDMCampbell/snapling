/**
 * "Move the eyes": the creature's pixel art drawn big and crisp with its two googly eyes on top. Drag an
 * eye (finger or mouse) anywhere on the body, or tap the body to bring the nearest eye there; arrow keys
 * nudge the focused eye (Shift = bigger steps). A size slider, "Auto" (back to the automatic placement),
 * Done / Cancel (Esc). Resolves the chosen placement, null for "automatic", or undefined when nothing changed.
 */
import type { EyeHint, VoxelModel } from '../core/contracts';
import { autoPlaceEyes, EYE_R_MAX, EYE_R_MIN, hintFromPlace, placeEyes, snapToBody, type Pt } from '../avatar/eyeplace';
import { pixelBounds, toPixels } from '../avatar/lattice';
import { button, openModal, type ModalHandle } from './components';
import { h } from './dom';
import { canvasToPixel, fitView, pixelToCanvas, type EyeView } from './eyeview';
import { buzz } from './platform';

const INK = '#2a2140';
const EYE_INK = '#2b1e33'; // the in-game rim
/** Empty pixels around the creature in the editor (room for big eyes at the edge). */
const PAD = 6;
const STEP = 0.5, BIG_STEP = 2;

/** The editor's answer: a placement, null = automatic, undefined = cancelled or unchanged. */
export type EyeEdit = { eyes: EyeHint | null } | undefined;

export function openEyeEditor(opts: { model: VoxelModel; name: string }): Promise<EyeEdit> {
  return new Promise((resolve) => {
    const model = opts.model;
    const pixels = toPixels(model);
    const bounds = pixelBounds(pixels);
    if (!bounds) { resolve(undefined); return; }
    const auto = autoPlaceEyes(model, pixels);
    const start = placeEyes(model, pixels);
    // [creature's left, creature's right]; which is which is settled again on save (+X = left).
    const eyes: [Pt, Pt] = [{ ...start.left }, { ...start.right }];
    let radius = start.radiusPx;
    let isAuto = model.meta.eyeHintAuto === undefined;
    let dirty = false;
    let view: EyeView = fitView(bounds, PAD, 300, 300);
    let dpr = 1;

    // --- the body sprite (1 canvas px per creature pixel; canvas rows run top-down, pixel y runs up) ---
    const sprite = document.createElement('canvas');
    sprite.width = pixels.w; sprite.height = pixels.h;
    const inkSprite = document.createElement('canvas');
    inkSprite.width = pixels.w; inkSprite.height = pixels.h;
    {
      const sc = sprite.getContext('2d')!;
      const img = sc.createImageData(pixels.w, pixels.h);
      for (let y = 0; y < pixels.h; y++) for (let x = 0; x < pixels.w; x++) {
        const v = pixels.data[x + y * pixels.w];
        if (!v) continue;
        const c = model.palette[v - 1] ?? 0xcccccc;
        const o = (x + (pixels.h - 1 - y) * pixels.w) * 4;
        img.data[o] = (c >> 16) & 255; img.data[o + 1] = (c >> 8) & 255; img.data[o + 2] = c & 255; img.data[o + 3] = 255;
      }
      sc.putImageData(img, 0, 0);
      const ic = inkSprite.getContext('2d')!;
      ic.drawImage(sprite, 0, 0);
      ic.globalCompositeOperation = 'source-in';
      ic.fillStyle = INK;
      ic.fillRect(0, 0, pixels.w, pixels.h);
    }

    const canvas = h('canvas', { class: 'eyeed__canvas', 'aria-hidden': 'true' });
    const ctx = canvas.getContext('2d')!;
    const LABELS = ['Its left eye', 'Its right eye'];
    const handles = eyes.map((_, i) => h('button', {
      type: 'button', class: 'eyeed__eye', 'data-testid': `eye-handle-${i === 0 ? 'left' : 'right'}`,
      'aria-label': `${LABELS[i]}. Drag it, or use the arrow keys.`,
    })) as [HTMLButtonElement, HTMLButtonElement];
    const stage = h('div', { class: 'eyeed__stage', 'data-testid': 'eye-stage' }, canvas, handles);

    const sizeInput = h('input', {
      type: 'range', class: 'eyeed__slider', min: String(EYE_R_MIN), max: String(EYE_R_MAX), step: '0.1',
      value: String(radius), 'aria-label': 'Eye size', 'data-testid': 'eye-size',
    });
    const autoBtn = button({ label: 'Auto', icon: 'sparkle', variant: 'secondary', size: 'md', className: 'eyeed__auto', testid: 'eye-auto' });
    autoBtn.setAttribute('aria-pressed', String(isAuto));
    const status = h('p', { class: 'sr-only', 'aria-live': 'polite' });

    let m: ModalHandle;
    let settled = false;
    const finish = (v: EyeEdit) => {
      if (settled) return;
      settled = true;
      ro.disconnect();
      m.close();
      resolve(v);
    };
    const done = () => {
      if (!dirty) { finish(undefined); return; }
      finish({ eyes: isAuto ? null : hintFromPlace({ left: eyes[0], right: eyes[1], radiusPx: radius }) });
    };

    const content = h('div', { class: 'sheet eyeed', 'data-testid': 'eye-editor' },
      h('div', { class: 'sheet__grip', 'aria-hidden': 'true' }),
      h('div', { class: 'sheet__head' },
        h('h2', { class: 'sheet__title' }, 'Move the eyes'),
        button({ icon: 'close', size: 'icon', variant: 'ghost', aria: 'Cancel', onClick: () => finish(undefined), testid: 'eye-close' }),
      ),
      h('p', { class: 'eyeed__hint' }, 'Drag them anywhere on ', h('strong', null, opts.name), '.'),
      stage,
      h('div', { class: 'eyeed__row' },
        h('label', { class: 'eyeed__size' },
          h('span', { class: 'eyeed__dot eyeed__dot--s', 'aria-hidden': 'true' }),
          sizeInput,
          h('span', { class: 'eyeed__dot eyeed__dot--l', 'aria-hidden': 'true' })),
        autoBtn),
      status,
      h('div', { class: 'dialog__actions' },
        button({ label: 'Cancel', variant: 'ghost', onClick: () => finish(undefined), testid: 'eye-cancel' }),
        button({ label: 'Done', icon: 'check', variant: 'primary', onClick: done, testid: 'eye-done' }),
      ),
    );

    // --- drawing ---
    const drawEye = (p: Pt) => {
      const c = pixelToCanvas(view, p.x, p.y);
      const r = radius * view.scale;
      const dot = (x: number, y: number, rr: number, fill: string) => { ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); };
      dot(c.x, c.y, r * 1.16, EYE_INK);
      dot(c.x, c.y, r, '#ffffff');
      dot(c.x, c.y + r * 0.16, r * 0.46, '#111111');
      dot(c.x - r * 0.32, c.y - r * 0.36, r * 0.16, '#ffffff');
    };
    const draw = () => {
      const cw = canvas.width / dpr, ch = canvas.height / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      ctx.imageSmoothingEnabled = false;
      const tl = pixelToCanvas(view, 0, pixels.h);
      const w = pixels.w * view.scale, hh = pixels.h * view.scale;
      const o = Math.max(1, Math.round(view.scale * 0.35 * dpr) / dpr);
      for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o], [-o, -o], [o, -o], [-o, o], [o, o]]) ctx.drawImage(inkSprite, tl.x + dx, tl.y + dy, w, hh);
      ctx.drawImage(sprite, tl.x, tl.y, w, hh);
      // the focused / dragged eye paints last
      const top = handles[1].classList.contains('is-active') || document.activeElement === handles[1] ? 1 : 0;
      drawEye(eyes[1 - top]);
      drawEye(eyes[top]);
      for (let i = 0; i < 2; i++) {
        const c = pixelToCanvas(view, eyes[i].x, eyes[i].y);
        const hs = Math.max(52, radius * 1.16 * 2 * view.scale + 18);
        Object.assign(handles[i].style, { left: `${c.x}px`, top: `${c.y}px`, width: `${hs}px`, height: `${hs}px` });
        handles[i].style.zIndex = i === top ? '2' : '1';
      }
    };
    const layout = () => {
      const r = stage.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      dpr = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      view = fitView(bounds, PAD, r.width, r.height, dpr);
      draw();
    };
    const ro = new ResizeObserver(() => layout());
    ro.observe(stage);

    const touched = () => {
      dirty = true;
      if (isAuto) { isAuto = false; autoBtn.setAttribute('aria-pressed', 'false'); }
    };
    const moveEye = (i: number, x: number, y: number) => {
      const p = snapToBody(pixels, x, y);
      eyes[i].x = p.x; eyes[i].y = p.y;
      touched();
      draw();
    };

    // --- pointer: drag an eye, or tap the body to bring the nearest eye there ---
    let drag: { id: number; eye: number; dx: number; dy: number } | null = null;
    const local = (e: PointerEvent) => {
      const r = stage.getBoundingClientRect();
      return canvasToPixel(view, e.clientX - r.left, e.clientY - r.top);
    };
    stage.addEventListener('pointerdown', (e) => {
      if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const p = local(e);
      const hit = (e.target as HTMLElement).closest('.eyeed__eye');
      let i: number;
      if (hit) {
        i = handles.indexOf(hit as HTMLButtonElement);
        drag = { id: e.pointerId, eye: i, dx: eyes[i].x - p.x, dy: eyes[i].y - p.y };
      } else {
        const d = eyes.map((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2);
        i = d[0] <= d[1] ? 0 : 1;
        drag = { id: e.pointerId, eye: i, dx: 0, dy: 0 };
        moveEye(i, p.x, p.y);
      }
      e.preventDefault();
      try { stage.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      handles[i].focus({ preventScroll: true });
      handles[i].classList.add('is-active');
      draw();
      buzz(6);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const p = local(e);
      moveEye(drag.eye, p.x + drag.dx, p.y + drag.dy);
    });
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      handles[drag.eye].classList.remove('is-active');
      drag = null;
      draw();
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    // --- keyboard: arrows nudge the focused eye (pixel y is up, so ArrowUp = +y) ---
    handles.forEach((hd, i) => {
      hd.addEventListener('keydown', (e) => {
        const k = e.shiftKey ? BIG_STEP : STEP;
        const d: Record<string, [number, number]> = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] };
        const v = d[e.key];
        if (!v) return;
        e.preventDefault();
        moveEye(i, eyes[i].x + v[0], eyes[i].y + v[1]);
      });
      hd.addEventListener('focus', draw);
      hd.addEventListener('blur', draw);
    });

    sizeInput.addEventListener('input', () => {
      radius = Math.max(EYE_R_MIN, Math.min(EYE_R_MAX, Number(sizeInput.value) || radius));
      touched();
      draw();
    });
    autoBtn.addEventListener('click', () => {
      eyes[0] = { ...auto.left }; eyes[1] = { ...auto.right };
      radius = auto.radiusPx;
      sizeInput.value = String(radius);
      isAuto = true;
      dirty = true;
      autoBtn.setAttribute('aria-pressed', 'true');
      status.textContent = 'Eyes back where they started.';
      draw();
      buzz(10);
    });

    m = openModal(content, { sheet: true, className: 'modal--eyes', label: 'Move the eyes', onDismiss: () => { if (!settled) { settled = true; ro.disconnect(); resolve(undefined); } } });
    requestAnimationFrame(() => { layout(); handles[0].focus({ preventScroll: true }); draw(); });
  });
}

