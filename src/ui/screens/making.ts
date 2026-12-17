/** Making: the photo, honest stage-by-stage progress with playful copy, a waiting animation, cancel, reveal. */
import type { PipelineProgress, PipelineStage, VoxelModel } from '../../core/contracts';
import type { App, Screen } from '../app';
import { button, errorCard, grudgeField } from '../components';
import { clear, errorMessage, h, isAbort, reducedMotion } from '../dom';
import { icon } from '../icons';
import { buzz } from '../platform';

const HEADLINES: Record<PipelineStage, string> = {
  'loading-image': 'Squinting at your photo...',
  'loading-models': 'Waking up the creature lab...',
  segmenting: 'Snipping it out of the background...',
  'estimating-depth': 'Figuring out how chunky it is...',
  voxelizing: 'Stacking the tiny blocks...',
  done: "It's alive!",
};

const STEPS: { stage: PipelineStage; label: string }[] = [
  { stage: 'segmenting', label: 'Cut out' },
  { stage: 'estimating-depth', label: 'Shape' },
  { stage: 'voxelizing', label: 'Blocks' },
  { stage: 'done', label: 'Alive!' },
];
const ORDER: PipelineStage[] = ['loading-image', 'loading-models', 'segmenting', 'estimating-depth', 'voxelizing', 'done'];

const TIPS = [
  'Tip: plain backgrounds make the cleanest critters.',
  'Your creature is built from thousands of tiny blocks.',
  'First time takes longest: the lab is downloading its brain.',
  'Once it pops out, try flinging it at a wall.',
  'Critters get sleepy if you ignore them for a while.',
];

function cubesArt(): HTMLElement {
  const cube = (fill: string, top: string, side: string) => `
    <svg viewBox="0 0 40 44" width="40" height="44" aria-hidden="true">
      <path d="M20 3 L37 12 L20 21 L3 12 Z" fill="${top}" stroke="#2a2140" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M3 12 L20 21 L20 41 L3 32 Z" fill="${fill}" stroke="#2a2140" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M37 12 L20 21 L20 41 L37 32 Z" fill="${side}" stroke="#2a2140" stroke-width="2.6" stroke-linejoin="round"/>
    </svg>`;
  return h('div', { class: 'cubes', 'aria-hidden': 'true' },
    h('span', { class: 'cube', html: cube('#ffd23f', '#ffe68a', '#e9b800') }),
    h('span', { class: 'cube', html: cube('#6ec6ff', '#a8ddff', '#3fa5e6') }),
    h('span', { class: 'cube', html: cube('#ff8fb8', '#ffc0d7', '#e9689a') }),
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

  const el = h('section', { class: 'screen screen-making', 'aria-label': 'Making your creature', 'data-screen': 'making' },
    h('div', { class: 'making__inner' }, polaroid, working, result),
  );

  const setStage = (p: PipelineProgress) => {
    const idx = ORDER.indexOf(p.stage);
    headline.textContent = HEADLINES[p.stage] ?? 'Working on it...';
    detail.textContent = p.message || '';
    const v = Math.round(Math.max(0, Math.min(1, p.progress || 0)) * 100);
    fill.style.width = `${Math.max(4, v)}%`;
    pct.textContent = `${v}%`;
    progress.setAttribute('aria-valuenow', String(v));
    for (const li of steps.children) {
      const sIdx = ORDER.indexOf((li as HTMLElement).dataset.stage as PipelineStage);
      li.classList.toggle('is-done', sIdx < idx || p.stage === 'done');
      li.classList.toggle('is-active', sIdx === idx && p.stage !== 'done');
    }
    el.dataset.stage = p.stage;
  };

  const reset = () => {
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
    let model: VoxelModel;
    try {
      const { photoToVoxel } = await import('../../capture');
      if (my !== token) return;
      model = await photoToVoxel(blob, {
        signal: ac.signal,
        onProgress: (p) => { if (my === token) setStage(p); },
      });
    } catch (err) {
      if (my !== token || isAbort(err) || ac.signal.aborted) return;
      console.warn('[ui] photoToVoxel failed:', err);
      showError(err);
      return;
    }
    if (my !== token) return;
    try {
      model.meta.source = model.meta.source ?? 'photo';
      model.meta.createdAt = model.meta.createdAt || Date.now();
      setStage({ stage: 'done', progress: 1, message: '' });
      const entry = await app.creatures.add(model);
      if (my !== token) return;
      app.creatures.setActive(entry.id);
      app.world.setCreature(model); // spawns while the reveal plays
      showDone(entry.id, entry.name, entry.portrait);
    } catch (err) {
      console.warn('[ui] saving creature failed:', err);
      if (my === token) showError(err);
    }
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
    },
    back() { cancel(); return true; },
  };
}
