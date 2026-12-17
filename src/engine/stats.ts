import type * as THREE from 'three';

/** Tiny FPS / physics-time overlay, shown with the `?debug` query flag. */
export class DebugStats {
  private readonly el: HTMLDivElement;
  private frames = 0;
  private frameMsSum = 0;
  private physMsSum = 0;
  private steps = 0;
  private lastReport = performance.now();

  constructor(parent: HTMLElement) {
    const el = document.createElement('div');
    el.className = 'snapling-debug-stats';
    Object.assign(el.style, {
      position: 'absolute',
      left: 'calc(8px + env(safe-area-inset-left, 0px))',
      top: 'calc(8px + env(safe-area-inset-top, 0px))',
      padding: '6px 8px',
      font: '600 11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      color: '#fff',
      background: 'rgba(20, 16, 30, 0.62)',
      borderRadius: '8px',
      pointerEvents: 'none',
      whiteSpace: 'pre',
      zIndex: '50',
    } satisfies Partial<CSSStyleDeclaration>);
    el.textContent = 'fps …';
    parent.appendChild(el);
    this.el = el;
  }

  frame(frameMs: number, physMs: number, steps: number, renderer: THREE.WebGLRenderer, bodies: number, dpr: number) {
    this.frames++;
    this.frameMsSum += frameMs;
    this.physMsSum += physMs;
    this.steps += steps;
    const now = performance.now();
    const elapsed = now - this.lastReport;
    if (elapsed < 500) return;
    const fps = (this.frames * 1000) / elapsed;
    const info = renderer.info;
    this.el.textContent =
      `fps ${fps.toFixed(0).padStart(3)}  frame ${(this.frameMsSum / this.frames).toFixed(1)}ms\n` +
      `phys ${(this.physMsSum / this.frames).toFixed(2)}ms  steps/s ${((this.steps * 1000) / elapsed).toFixed(0)}\n` +
      `draws ${info.render.calls}  tris ${info.render.triangles}\n` +
      `bodies ${bodies}  dpr ${dpr.toFixed(2)}`;
    this.frames = 0;
    this.frameMsSum = 0;
    this.physMsSum = 0;
    this.steps = 0;
    this.lastReport = now;
  }

  dispose() {
    this.el.remove();
  }
}
