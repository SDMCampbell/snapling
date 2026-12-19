/**
 * Making: the photo (with a scan line), honest stage-by-stage progress with playful copy, "what did it
 * do to you?" while it works (type it or tap a quick grudge), cancel,
 * then "Check the cut-out" (pick / touch up, live pixel preview), then pixelate + reveal (with "Move eyes").
 */
import type { PipelineProgress, PipelineStage, VoxelModel } from '../../core/contracts';
import type { App, Screen } from '../app';
import { button, errorCard, grudgeField } from '../components';
import { clear, errorMessage, h, isAbort, reducedMotion } from '../dom';
import { icon } from '../icons';
import { buzz } from '../platform';
import { createCutoutEditor, type CutoutEditor } from '../cutout';
import { chooseSharpCutter, sharpCutterChosen } from '../cutter';
import { portraitDataUrl } from '../portrait';
import { TEMPERS, temperOf, type TemperInfo } from '../../core/temper';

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

/** One-tap grudges for the wait (typing on a phone is slow). */
const QUICK_GRUDGES = [
  'Stubbed my toe', 'Broke on me', 'Woke me up', 'Ate my sock', 'Too loud', 'Looks smug',
  'Burnt my toast', 'Hid my keys', 'Tripped me', 'Never works',
];

export function createMaking(app: App): Screen {
  let ctrl: AbortController | null = null;
  let token = 0;
  let photoUrl = '';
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
  const cancelBtn = button({ label: 'Cancel', icon: 'close', variant: 'ghost', size: 'md', onClick: () => cancel(), testid: 'making-cancel' });

  // While the lab works: "what did it do to you?" (type it, or tap a quick one), so the reveal is one tap.
  const askField = grudgeField('');
  askField.id = 'grudge-ask-field';
  askField.setAttribute('data-testid', 'grudge-ask-input');
  askField.setAttribute('aria-label', 'What did it do to you? (optional)');
  const chips = h('div', { class: 'grudge-chips', role: 'group', 'aria-label': 'Quick grudges' });
  const renderChips = () => {
    clear(chips);
    const pool = [...QUICK_GRUDGES].sort(() => Math.random() - 0.5).slice(0, 3);
    for (const g of pool) {
      const chip = h('button', {
        type: 'button', class: 'grudge-chip', 'aria-pressed': 'false', 'data-testid': 'grudge-chip',
        onClick: () => {
          const on = askField.value !== g;
          askField.value = on ? g : '';
          syncChips();
          buzz(8);
        },
      }, g);
      chips.appendChild(chip);
    }
  };
  const syncChips = () => {
    for (const c of chips.children) c.setAttribute('aria-pressed', String((c as HTMLElement).textContent === askField.value));
    ask.classList.toggle('is-set', askField.value.trim().length > 0);
  };
  askField.addEventListener('input', syncChips);
  askField.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); askField.blur(); } });
  const ask = h('div', { class: 'grudge-ask', 'data-testid': 'grudge-ask' },
    h('label', { class: 'grudge-ask__label', for: 'grudge-ask-field' }, 'While it cuts: ', h('strong', null, 'what did it do to you?')),
    askField, chips);

  // (v14: the question replaces the hopping cubes and the rotating tips; the scan line shows it's working)
  const working = h('div', { class: 'making__working' }, headline, progress, detail, steps, ask, cancelBtn);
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

  const showDone = (id: string, name: string, portrait: string, temper: TemperInfo) => {
    working.hidden = true;
    polaroid.classList.add('is-done');
    clear(result);
    const told = askField.value.trim();
    const grudge = grudgeField(told);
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
    const field = h('label', { class: 'reveal__grudge' }, h('span', null, 'What did it do to you?', h('em', null, ' (optional)')), grudge);
    // Told us while it was cutting: say it back (tap to change), no form in the way.
    let said: HTMLElement | null = null;
    if (told) {
      field.hidden = true;
      said = h('button', {
        type: 'button', class: 'reveal__said', 'data-testid': 'reveal-said', 'aria-label': `Crime: ${told}. Tap to change`,
        onClick: () => { hold(); said?.remove(); field.hidden = false; grudge.focus(); },
      }, h('span', { class: 'reveal__said-label' }, 'Crime'), h('span', { class: 'reveal__said-q' }, `“${told}”`), h('span', { class: 'reveal__said-edit' }, icon('pencil', 16), 'change'));
    }
    const img = portrait ? h('img', { class: 'reveal__img', src: portrait, alt: '' }) : null;
    // Move the eyes before meeting it (pauses the auto-advance; the creature in the room respawns with them).
    const eyesBtn = button({
      label: 'Move eyes', icon: 'eyes', variant: 'secondary', size: 'md', className: 'reveal__eyes', testid: 'reveal-eyes',
      onClick: async () => {
        hold();
        const next = await app.editEyes(id);
        if (next && img) img.src = portraitDataUrl(next, 480) || img.src;
      },
    });
    result.appendChild(h('div', { class: 'reveal', 'data-testid': 'making-done' },
      h('div', { class: 'reveal__burst', 'aria-hidden': 'true' }, Array.from({ length: 10 }, (_, i) => h('span', { style: `--k:${i}` }))),
      // (a badge on the portrait: the eyes are right there, and it costs the card no height)
      img ? h('div', { class: 'reveal__art' }, img, eyesBtn) : null,
      h('h2', { class: 'reveal__title' }, "It's alive!"),
      h('p', { class: 'reveal__sub' }, 'Say hi to ', h('strong', null, name)),
      h('p', { class: 'reveal__temper', 'data-testid': 'reveal-temper', 'data-temper': temper.id }, h('span', { class: 'reveal__temper-tag' }, temper.label), temper.blurb),
      said, field,
      button({ label: `Meet ${name}`, icon: 'fist', variant: 'primary', size: 'lg', className: 'btn--block', onClick: meet, testid: 'meet-btn' }),
      img ? null : eyesBtn,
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
        // Chose the sharp cutter on an earlier photo: keep using it while it is still downloaded.
        const ml = sharpCutterChosen() ? { segModel: 'sharp-if-cached' } : undefined;
        const session = await cap.prepareCutout(blob, { signal: ac.signal, onProgress, ml });
        if (my !== token) return;
        model = await checkCutout(session, blob, my, typeof cap.cutterInfo === 'function' ? cap.cutterInfo() : null);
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
      showDone(entry.id, entry.name, portraitDataUrl(model, 480) || entry.portrait, TEMPERS[temperOf(model)]);
    } catch (err) {
      console.warn('[ui] saving creature failed:', err);
      if (my === token) showError(err);
    }
  }

  /** Show the cut-out step; resolves with the confirmed model (null = make it from the session). */
  function checkCutout(session: import('../../capture').CutoutSession, blob: Blob, my: number, cutter: Promise<import('../../capture').CutterInfo | null> | null): Promise<VoxelModel | null> {
    return new Promise((resolve) => {
      setStage({ stage: 'checking', progress: 0.7, message: '' });
      editor?.destroy();
      editor = createCutoutEditor({
        session,
        photo: blob,
        cutter,
        onSharpened: chooseSharpCutter,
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
      if (blob !== lastPhoto) { askField.value = ''; renderChips(); syncChips(); }
      lastPhoto = blob;
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      photoUrl = URL.createObjectURL(blob);
      photo.src = photoUrl;
      run(blob);
    },
    leave() {
      // Leaving mid-way cancels the pipeline.
      token++;
      ctrl?.abort();
      ctrl = null;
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
