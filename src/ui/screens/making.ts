/**
 * Making: the photo, honest stage-by-stage progress with playful copy, a waiting animation, cancel,
 * then "Check the cut-out" (pick / touch up, live pixel preview), then pixelate + reveal.
 */
import type { PipelineProgress, PipelineStage, VoxelModel } from '../../core/contracts';
import type { App, Screen } from '../app';
import { button, errorCard, grudgeField } from '../components';
import { clear, errorMessage, h, isAbort, reducedMotion } from '../dom';
import { icon } from '../icons';
import { buzz } from '../platform';
import { createCutoutEditor, type CutoutEditor } from '../cutout';
import { portraitDataUrl } from '../portrait';

/** The pipeline's stages plus our own "checking" pause for the cut-out step. */
type UiStage = PipelineStage | 'checking';
type UiProgress = { stage: UiStage; progress: number; message: string };

const HEADLINES: Record<UiStage, string> = {
  checking: 'Is this your thing?',
  'loading-image': 'Squinting at your photo...',
  'loading-models': 'Waking up the creature lab...',
  segmenting: 'Snipping it out of the background...',
  'estimating-depth': 'Turning it into chunky pixels...',
  voxelizing: 'Turning it into chunky pixels...',
  done: "It's alive!",
};

const STEPS: { stage: UiStage; label: string }[] = [
  { stage: 'segmenting', label: 'Cut out' },
  { stage: 'checking', label: 'Check' },
  { stage: 'voxelizing', label: 'Pixels' },
  { stage: 'done', label: 'Alive!' },
];
const ORDER: UiStage[] = ['loading-image', 'loading-models', 'segmenting', 'checking', 'voxelizing', 'done'];

const TIPS = [
  'Tip: plain backgrounds make the cleanest critters.',
  'Your creature is made of chunky pixels. Very punchable ones.',
  'First time takes longest: the lab is downloading its brain.',
  'Once it pops out, try flinging it at a wall.',
  'Critters get sleepy if you ignore them for a while.',
];

/** Three chunky pixels hopping in turn (flat, like the 2D creatures). */
function cubesArt(): HTMLElement {
  return h('div', { class: 'cubes', 'aria-hidden': 'true' },
    h('span', { class: 'cube cube--sun' }),
    h('span', { class: 'cube cube--sky' }),
    h('span', { class: 'cube cube--pink' }),
  );
}

export function createMaking(app: App): Screen {
  let ctrl: AbortController | null = null;
  let token = 0;
  let photoUrl = '';
  let tipTimer = 0;
  let autoTimer = 0;
  let lastPhoto: Blob | null = null;

  const photo = h('img', { class: 'polaroid__img', alt: 'Your photo', draggable: 'false' });
  const polaroid = h('div', { class: 'polaroid' }, h('div', { class: 'polaroid__frame' }, photo, h('div', { class: 'scanline', 'aria-hidden': 'true' })));
  const headline = h('h2', { class: 'making__headline', 'aria-live': 'polite', 'data-testid': 'making-headline' });
  const detail = h('p', { class: 'making__detail' });
  const fill = h('div', { class: 'progress__fill' });
  const pct = h('span', { class: 'progress__pct' }, '0%');
  const progress = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'data-testid': 'making-progress' }, fill, pct);
  const steps = h('ol', { class: 'steps' }, STEPS.map((s) =>
    h('li', { class: 'step', 'data-stage': s.stage }, h('span', { class: 'step__dot' }, icon('check', 16)), h('span', { class: 'step__label' }, s.label))));
  const tip = h('p', { class: 'making__tip' });
  const cancelBtn = button({ label: 'Cancel', icon: 'close', variant: 'ghost', size: 'md', onClick: () => cancel(), testid: 'making-cancel' });

  const working = h('div', { class: 'making__working' }, cubesArt(), headline, progress, detail, steps, tip, cancelBtn);
  const result = h('div', { class: 'making__result', hidden: true });

  const inner = h('div', { class: 'making__inner' }, polaroid, working, result);
  const checkHost = h('div', { class: 'making__check', hidden: true });
  const el = h('section', { class: 'screen screen-making', 'aria-label': 'Making your creature', 'data-screen': 'making' },
    inner, checkHost,
  );
  let editor: CutoutEditor | null = null;
  const closeEditor = () => {
    editor?.destroy();
    editor = null;
    checkHost.hidden = true;
    inner.hidden = false;
    el.dataset.phase = 'work';
  };

  const setStage = (raw: PipelineProgress | UiProgress) => {
    // 2D has no depth step; treat a stray 'estimating-depth' report as pixelating.
    const p: UiProgress = raw.stage === 'estimating-depth' ? { ...raw, stage: 'voxelizing' } : raw;
    const idx = ORDER.indexOf(p.stage);
    headline.textContent = HEADLINES[p.stage] ?? 'Working on it...';
    detail.textContent = p.message || '';
    const v = Math.round(Math.max(0, Math.min(1, p.progress || 0)) * 100);
    fill.style.width = `${Math.max(4, v)}%`;
    pct.textContent = `${v}%`;
    progress.setAttribute('aria-valuenow', String(v));
    for (const li of steps.children) {
      const sIdx = ORDER.indexOf((li as HTMLElement).dataset.stage as UiStage);
      li.classList.toggle('is-done', sIdx < idx || p.stage === 'done');
      li.classList.toggle('is-active', sIdx === idx && p.stage !== 'done');
    }
    el.dataset.stage = p.stage;
  };

  const reset = () => {
    closeEditor();
    clear(result);
    result.hidden = true;
    working.hidden = false;
    polaroid.classList.remove('is-done', 'is-error');
    setStage({ stage: 'loading-image', progress: 0, message: '' });
  };

  const showError = (err: unknown) => {
    working.hidden = true;
    polaroid.classList.add('is-error');
    clear(result);
    const nice = /not implemented/i.test(errorMessage(err))
      ? "The creature lab is still being built. Try again soon, and say hi to Bean meanwhile!"
      : 'Something got tangled while bringing it to life. A plainer background or a closer shot usually helps.';
    result.appendChild(errorCard({
      title: "Hmm, that one didn't come alive",
      body: nice,
      error: err,
      testid: 'making-error',
      actions: [
        button({ label: 'Try another photo', icon: 'camera', variant: 'primary', size: 'md', className: 'btn--block', onClick: () => app.go('capture'), testid: 'making-retry' }),
        button({ label: 'Back home', icon: 'home', variant: 'ghost', size: 'md', className: 'btn--block', onClick: () => app.go('home'), testid: 'making-home' }),
      ],
    }));
    result.hidden = false;
    buzz([30, 60, 30]);
  };

  const showDone = (id: string, name: string, portrait: string) => {
    working.hidden = true;
    polaroid.classList.add('is-done');
    clear(result);
    const grudge = grudgeField('');
    const meet = async () => {
      clearTimeout(autoTimer);
      const g = grudge.value.trim();
      if (g) {
        try {
          await app.creatures.setGrudge(id, g);
          if (app.world.model) app.world.model.meta.grudge = app.creatures.active.grudge || undefined;
        } catch (e) { console.warn('[ui] grudge not saved:', e); }
      }
      if (app.current === 'making') app.go('play', { fresh: true });
    };
    // Typing a grudge pauses the auto-advance.
    const hold = () => clearTimeout(autoTimer);
    grudge.addEventListener('focus', hold);
    grudge.addEventListener('input', hold);
    grudge.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); meet(); } });
    result.appendChild(h('div', { class: 'reveal', 'data-testid': 'making-done' },
      h('div', { class: 'reveal__burst', 'aria-hidden': 'true' }, Array.from({ length: 10 }, (_, i) => h('span', { style: `--k:${i}` }))),
      portrait ? h('img', { class: 'reveal__img', src: portrait, alt: '' }) : null,
      h('h2', { class: 'reveal__title' }, "It's alive!"),
      h('p', { class: 'reveal__sub' }, 'Say hi to ', h('strong', null, name)),
      h('label', { class: 'reveal__grudge' }, h('span', null, 'What did it do to you?', h('em', null, ' (optional)')), grudge),
      button({ label: `Meet ${name}`, icon: 'fist', variant: 'primary', size: 'lg', className: 'btn--block', onClick: meet, testid: 'meet-btn' }),
    ));
    result.hidden = false;
    buzz([10, 40, 10, 40, 30]);
    autoTimer = window.setTimeout(meet, reducedMotion() ? 9000 : 7000);
  };

  async function run(blob: Blob) {
    const my = ++token;
    ctrl?.abort();
    const ac = new AbortController();
    ctrl = ac;
    const onProgress = (p: PipelineProgress) => {
      if (my !== token) return;
      // prepareCutout reports 'done' when the cut-outs are ready: that's our "check" step.
      setStage(p.stage === 'done' ? { stage: 'checking', progress: 0.7, message: '' } : { ...p, progress: p.progress * 0.7 });
    };
    let model: VoxelModel | null;
    try {
      const cap = await import('../../capture');
      if (my !== token) return;
      if (typeof cap.prepareCutout === 'function') {
        const session = await cap.prepareCutout(blob, { signal: ac.signal, onProgress });
        if (my !== token) return;
        model = await checkCutout(session, blob, my);
        if (my !== token) return;
        if (!model) model = await session.toModel({ resolution: 32 });
      } else {
        model = await cap.photoToVoxel(blob, { signal: ac.signal, onProgress: (p) => { if (my === token) setStage(p); } });
      }
    } catch (err) {
      if (my !== token || isAbort(err) || ac.signal.aborted) return;
      console.warn('[ui] making the creature failed:', err);
      closeEditor();
      showError(err);
      return;
    }
    if (my !== token || !model) return;
    try {
      model.meta.source = model.meta.source ?? 'photo';
      model.meta.createdAt = model.meta.createdAt || Date.now();
      setStage({ stage: 'done', progress: 1, message: '' });
      const entry = await app.creatures.add(model);
      if (my !== token) return;
      app.creatures.setActive(entry.id);
      app.world.setCreature(model); // spawns while the reveal plays
      showDone(entry.id, entry.name, portraitDataUrl(model, 480) || entry.portrait);
    } catch (err) {
      console.warn('[ui] saving creature failed:', err);
      if (my === token) showError(err);
    }
  }

  /** Show the cut-out step; resolves with the confirmed model (null = make it from the session). */
  function checkCutout(session: import('../../capture').CutoutSession, blob: Blob, my: number): Promise<VoxelModel | null> {
    return new Promise((resolve) => {
      setStage({ stage: 'checking', progress: 0.7, message: '' });
      editor?.destroy();
      editor = createCutoutEditor({
        session,
        photo: blob,
        onRetake: () => { if (my === token) app.go('capture'); },
        onConfirm: (m) => {
          if (my !== token) return;
          closeEditor();
          setStage({ stage: 'voxelizing', progress: 0.9, message: '' });
          resolve(m);
        },
      });
      clear(checkHost);
      checkHost.appendChild(editor.el);
      inner.hidden = true;
      checkHost.hidden = false;
      el.dataset.phase = 'check';
      buzz(12);
      requestAnimationFrame(() => editor?.focus());
    });
  }

  function cancel() {
    token++;
    ctrl?.abort();
    ctrl = null;
    app.go('home');
  }

  return {
    el,
    enter(params) {
      const blob = (params as { photo?: Blob } | undefined)?.photo ?? lastPhoto;
      app.world.pause();
      reset();
      if (!blob) { showError(new Error('No photo to work with')); return; }
      lastPhoto = blob;
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      photoUrl = URL.createObjectURL(blob);
      photo.src = photoUrl;
      let t = (Math.random() * TIPS.length) | 0;
      tip.textContent = TIPS[t];
      clearInterval(tipTimer);
      tipTimer = window.setInterval(() => { t = (t + 1) % TIPS.length; tip.textContent = TIPS[t]; }, 4500);
      run(blob);
    },
    leave() {
      // Leaving mid-way cancels the pipeline.
      token++;
      ctrl?.abort();
      ctrl = null;
      clearInterval(tipTimer);
      clearTimeout(autoTimer);
      closeEditor();
    },
    back() {
      // In the cut-out step, back = retake.
      if (editor) { app.go('capture'); return true; }
      cancel();
      return true;
    },
  };
}
