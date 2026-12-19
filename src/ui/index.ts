/**
 * Snapling app shell. One persistent 2D room stage (created once) with screens layered on top:
 *   Home -> Capture -> Making -> Play   (+ Gallery sheet, rename/delete dialogs)
 * Engine/room/avatar/capture failures are caught and rendered as friendly cards; never a white screen.
 */
import { sfx } from '../audio';
import type { App, Screen, ScreenName } from './app';
import { button, confirmDialog, creatureDialog, errorCard, setModalLayer, setToastHost, sheet, toast } from './components';
import type { VoxelModel } from '../core/contracts';
import { BEAN_ID, createCreatures, withEyes } from './creatures';
import { openEyeEditor } from './eyeeditor';
import { errorMessage, h, nextFrame } from './dom';
import { hardenPage } from './platform';
import { warmCutter } from './cutter';
import { createCapture } from './screens/capture';
import { openGallerySheet } from './screens/gallery';
import { createHome } from './screens/home';
import { createMaking } from './screens/making';
import { createPlay } from './screens/play';
import { installSound } from './sound';
import { FULL_BLEED, type StageLayout } from './stagebox';
import { createWorld } from './world';
import { openTimeline, timelineFromQuery } from './timeline';

export async function mountApp(root: HTMLElement): Promise<void> {
  hardenPage();
  root.textContent = '';
  root.classList.add('app');

  // --- Layers -------------------------------------------------------------
  const stage = h('div', { id: 'stage', class: 'stage', 'aria-label': 'Playroom' });
  const fallbackImg = h('img', { class: 'stage-fallback__img', alt: '', draggable: 'false' });
  const stageFallback = h('div', { class: 'stage-fallback', hidden: true, 'aria-hidden': 'true', 'data-testid': 'stage-fallback' },
    h('div', { class: 'stage-fallback__critter' }, fallbackImg), h('div', { class: 'stage-fallback__shadow' }));
  const stageLoading = h('div', { class: 'stage-loading', role: 'status', 'data-testid': 'stage-loading' },
    h('span', { class: 'spinner spinner--lg', 'aria-hidden': 'true' }), h('span', null, 'Waking up the playroom...'));
  const screensEl = h('div', { class: 'screens' });
  const modalLayer = h('div', { class: 'modal-layer' });
  const toastHost = h('div', { class: 'toasts', 'aria-live': 'polite' });
  const fileCam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-testid': 'file-camera' });
  const fileLib = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-testid': 'file-library' });
  // The frame is the part of the viewport the room may use; the engine fits the whole room inside #stage.
  const stageFrame = h('div', { class: 'stage-frame', 'data-testid': 'stage-frame' }, stage, stageFallback, stageLoading);
  root.append(stageFrame, screensEl, modalLayer, toastHost, fileCam, fileLib);
  setModalLayer(modalLayer);
  setToastHost(toastHost);

  const world = createWorld(stage);
  const creatures = await createCreatures();
  await Promise.race([creatures.load(), new Promise((r) => setTimeout(r, 2500))]);

  // --- App context ----------------------------------------------------------
  let current: ScreenName = 'home';
  const screens = {} as Record<ScreenName, Screen>;

  const onFile = (input: HTMLInputElement) => () => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    if (f.type && !f.type.startsWith('image/')) { toast("That doesn't look like a photo", 'error'); return; }
    app.startMaking(f);
  };
  fileCam.addEventListener('change', onFile(fileCam));
  fileLib.addEventListener('change', onFile(fileLib));

  const app: App = {
    world,
    creatures,
    get current() { return current; },
    go,
    async switchCreature(id) {
      creatures.setActive(id);
      try {
        const model = await creatures.model(id);
        await world.setCreature(model);
      } catch (err) {
        console.warn('[ui] switch failed:', err);
        toast(`Couldn't load that critter: ${errorMessage(err)}`, 'error', 4000);
      }
    },
    startMaking(photo) { go('making', { photo }); },
    pickPhoto(capture) { (capture ? fileCam : fileLib).click(); warmCutter(); },
    openGallery() { openGallerySheet(app); },
    async renameCreature(id) {
      const entry = creatures.entries.find((e) => e.id === id);
      if (!entry) return;
      const res = await creatureDialog({ name: entry.name, grudge: entry.grudge, eyes: true });
      if (!res) return;
      try {
        if (res.name.trim() && res.name.trim() !== entry.name) await creatures.rename(id, res.name);
        if (res.grudge.trim() !== entry.grudge) await creatures.setGrudge(id, res.grudge);
        if (id === creatures.activeId && world.model) {
          world.model.meta.name = creatures.active.name;
          world.model.meta.grudge = creatures.active.grudge || undefined;
        }
      } catch (err) {
        toast(`Couldn't rename: ${errorMessage(err)}`, 'error');
      }
      if (res.eyes) await app.editEyes(id);
    },
    async editEyes(id) {
      const entry = creatures.entries.find((e) => e.id === id);
      if (!entry) return null;
      const active = id === creatures.activeId;
      let model: VoxelModel;
      try { model = await creatures.model(id); } catch (err) {
        // A creature that never made it into storage still lives in the room this session.
        if (active && world.model) model = world.model;
        else { toast(`Couldn't load that critter: ${errorMessage(err)}`, 'error'); return null; }
      }
      const res = await openEyeEditor({ model, name: entry.name });
      if (!res) return null;
      let next: VoxelModel;
      try {
        next = await creatures.setEyes(id, res.eyes);
      } catch (err) {
        console.warn('[ui] eyes not saved:', err);
        toast("Couldn't save the eyes; they'll reset next time", 'error');
        next = { ...model, meta: withEyes(model.meta, res.eyes) };
      }
      if (active) await world.setCreature(next);
      return next;
    },
    async deleteCreature(id) {
      const entry = creatures.entries.find((e) => e.id === id);
      if (!entry || id === BEAN_ID) return false;
      const ok = await confirmDialog({
        title: `Say goodbye to ${entry.name}?`,
        body: "This critter will be gone for good. This can't be undone.",
        confirm: 'Delete',
        cancel: 'Keep',
        danger: true,
        art: entry.portrait ? h('img', { src: entry.portrait, alt: '', class: 'dialog__portrait' }) : null,
      });
      if (!ok) return false;
      const wasActive = id === creatures.activeId;
      try {
        await creatures.remove(id);
        toast(`Bye bye, ${entry.name}!`, 'info');
        if (wasActive) await app.switchCreature(BEAN_ID);
        return true;
      } catch (err) {
        toast(`Couldn't delete: ${errorMessage(err)}`, 'error');
        return false;
      }
    },
    layoutStage() { layoutStage(); },
    get stageBox() { return stageBox; },
    showEngineError() {
      const card = errorCard({
        title: 'The playroom is napping',
        body: "Your critters are safe. The room couldn't start right now; reloading often fixes it. If it keeps happening, this browser may not support WebGL or WebAssembly.",
        error: world.error,
        actions: [button({ label: 'Reload', icon: 'refresh', variant: 'primary', size: 'md', className: 'btn--block', onClick: () => location.reload() })],
      });
      sheet('Uh-oh', h('div', { class: 'sheet-pad' }, card));
    },
  };

  screens.home = createHome(app);
  screens.capture = createCapture(app);
  screens.making = createMaking(app);
  screens.play = createPlay(app);
  for (const s of Object.values(screens)) {
    s.el.inert = true;
    s.el.setAttribute('aria-hidden', 'true');
    screensEl.appendChild(s.el);
  }

  // --- Stage overlays (loading / 2D fallback) ------------------------------
  const renderStage = () => {
    const booting = world.status === 'booting';
    const broken = world.status === 'failed' || !!world.avatarError;
    stageLoading.hidden = !booting || (current !== 'home' && current !== 'play');
    stageFallback.hidden = !broken;
    const portrait = creatures.active.portrait;
    if (portrait && fallbackImg.getAttribute('src') !== portrait) fallbackImg.src = portrait;
    document.body.dataset.world = world.status;
  };
  world.onChange(renderStage);
  creatures.onChange(renderStage);

  // --- Stage layout -----------------------------------------------------------
  let stageBox = { top: 0, right: innerWidth, bottom: innerHeight, left: 0 };
  let lastLayout = '';
  function layoutStage() {
    let L: StageLayout = FULL_BLEED;
    try { L = screens[current]?.stage?.() ?? FULL_BLEED; } catch (e) { console.warn('[ui] stage layout:', e); }
    const vw = document.documentElement.clientWidth || innerWidth, vh = document.documentElement.clientHeight || innerHeight;
    // Never let the room collapse: keep at least a 160 px tall, 200 px wide box.
    const top = Math.max(0, Math.min(L.top, vh - L.bottom - 160));
    const left = Math.max(0, Math.min(L.left, vw - L.right - 200));
    const key = `${top}|${L.right}|${L.bottom}|${left}|${L.framed}`;
    stageBox = { top, left, right: vw - L.right, bottom: vh - L.bottom };
    if (key === lastLayout) return;
    lastLayout = key;
    Object.assign(stageFrame.style, { top: `${top}px`, right: `${L.right}px`, bottom: `${L.bottom}px`, left: `${left}px` });
    stageFrame.classList.toggle('is-framed', L.framed);
    const rs = root.style;
    rs.setProperty('--stage-top', `${top}px`);
    rs.setProperty('--stage-right', `${L.right}px`);
    rs.setProperty('--stage-bottom', `${L.bottom}px`);
    rs.setProperty('--stage-left', `${left}px`);
  }
  // Re-layout on the next frame, never inside the observer callback: resizing the stage there would
  // re-trigger the engine's own ResizeObserver in the same loop ("ResizeObserver loop completed...").
  let relayoutRaf = 0;
  const relayout = () => { cancelAnimationFrame(relayoutRaf); relayoutRaf = requestAnimationFrame(layoutStage); };
  const stageRO = new ResizeObserver(relayout);
  window.addEventListener('resize', relayout);
  window.addEventListener('orientationchange', relayout);
  document.fonts?.ready.then(relayout).catch(() => {});

  // --- Router -------------------------------------------------------------
  let ignorePop = false;
  try { history.replaceState({ snap: 'root' }, ''); } catch { /* sandboxed */ }

  function go(name: ScreenName, params?: unknown) {
    if (name === current && name !== 'making' && name !== 'play' && screens[name].el.classList.contains('is-active')) return;
    const prev = screens[current];
    const from = current;
    if (prev && from !== name) {
      try { prev.leave(); } catch (e) { console.error(e); }
      prev.el.classList.remove('is-active');
      prev.el.inert = true;
      prev.el.setAttribute('aria-hidden', 'true');
    } else if (prev && from === name && prev.el.classList.contains('is-active')) {
      try { prev.leave(); } catch (e) { console.error(e); }
    }
    current = name;
    document.body.dataset.screen = name;
    const next = screens[name];
    next.el.inert = false;
    next.el.removeAttribute('aria-hidden');
    next.el.classList.add('is-active');
    try { next.enter(params); } catch (e) { console.error(e); toast('Oops, something hiccuped', 'error'); }
    stageRO.disconnect();
    for (const w of next.stageWatch ?? []) stageRO.observe(w);
    layoutStage();
    relayout();
    renderStage();

    try {
      if (name !== 'home' && history.state?.snap !== 'deep') history.pushState({ snap: 'deep' }, '');
      else if (name === 'home' && from !== 'home' && history.state?.snap === 'deep') { ignorePop = true; history.back(); }
    } catch { /* ignore */ }
  }

  window.addEventListener('popstate', () => {
    if (ignorePop) { ignorePop = false; return; }
    if (current === 'home') return;
    const s = screens[current];
    if (!(s.back?.() ?? false)) go('home');
    else { try { history.pushState({ snap: 'deep' }, ''); } catch { /* ignore */ } }
  });

  // Async errors escaping other modules shouldn't kill the UI.
  window.addEventListener('unhandledrejection', (e) => {
    console.warn('[ui] unhandled rejection:', e.reason);
  });

  installSound(app);
  if (import.meta.env.DEV) (window as unknown as { __snapling: unknown }).__snapling = { app, sfx };

  // --- Boot -----------------------------------------------------------------
  go('home');
  await nextFrame();
  root.classList.add('is-ready');
  const splash = document.getElementById('splash');
  splash?.classList.add('is-gone');
  setTimeout(() => splash?.remove(), 600);
  const tl = timelineFromQuery();
  if (tl !== null) openTimeline(tl);

  world.start().then(async () => {
    renderStage();
    try {
      const model = await creatures.model(creatures.activeId);
      await world.setCreature(model);
    } catch (err) {
      console.warn('[ui] could not load the active creature, falling back to Bean:', err);
      creatures.setActive(BEAN_ID);
      await world.setCreature(await creatures.model(BEAN_ID));
    }
    renderStage();
  });
}
