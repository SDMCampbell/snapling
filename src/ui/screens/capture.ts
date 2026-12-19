/** Capture: live camera with framing guide, shutter, flip. Falls back to the OS photo picker. */
import type { App, Screen } from '../app';
import { cameraSupport, countCameras, describeCameraError, openCamera, snapFrame, stopStream, type CameraFailure, type Facing } from '../camera';
import { button, toast } from '../components';
import { h } from '../dom';
import { icon } from '../icons';
import { buzz } from '../platform';
import { warmCutter } from '../cutter';

const TIPS = [
  { ico: 'sparkle' as const, text: 'One thing, in the middle' },
  { ico: 'image' as const, text: 'Plain background' },
  { ico: 'sun' as const, text: 'Good light, no blur' },
];

export function createCapture(app: App): Screen {
  let stream: MediaStream | null = null;
  let facing: Facing = 'environment';
  let token = 0; // invalidates in-flight camera opens when leaving
  let busy = false;

  const video = h('video', { class: 'cam__video', playsinline: true, muted: true, autoplay: true, 'aria-hidden': 'true' });
  video.muted = true;
  const flash = h('div', { class: 'cam__flash', 'aria-hidden': 'true' });
  const status = h('div', { class: 'cam__status', role: 'status' },
    h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, 'Waking up the camera...'));

  const fallbackMsg = h('p', { class: 'fallback__msg' });
  const pick = (capture: boolean) => app.pickPhoto(capture);
  const fallback = h('div', { class: 'cam__fallback', hidden: true, 'data-testid': 'capture-fallback' },
    h('div', { class: 'card fallback' },
      h('div', { class: 'fallback__art', 'aria-hidden': 'true' }, icon('camera', 56)),
      h('h2', { class: 'fallback__title' }, "Let's grab a photo"),
      fallbackMsg,
      h('ul', { class: 'tips' }, TIPS.map((t) => h('li', null, icon(t.ico, 22), h('span', null, t.text)))),
      button({ label: 'Take a photo', icon: 'camera', variant: 'primary', size: 'lg', className: 'btn--block', onClick: () => pick(true), testid: 'fallback-take' }),
      button({ label: 'Pick from my photos', icon: 'image', variant: 'secondary', size: 'md', className: 'btn--block', onClick: () => pick(false), testid: 'fallback-pick' }),
    ),
  );

  const shutter = h('button', {
    type: 'button', class: 'shutter', 'aria-label': 'Take photo', 'data-testid': 'shutter', 'data-buzz': '18',
    onClick: () => shoot(),
  }, h('span', { class: 'shutter__inner' }));
  const flipBtn = button({ icon: 'flip', size: 'icon', variant: 'ghost', aria: 'Flip camera', className: 'btn--glass', onClick: () => flip(), testid: 'flip-btn' });
  const libBtn = button({ icon: 'image', size: 'icon', variant: 'ghost', aria: 'Pick from photos', className: 'btn--glass', onClick: () => pick(false), testid: 'cam-library' });

  const guide = h('div', { class: 'cam__guide', 'aria-hidden': 'true' },
    h('div', { class: 'cam__frame' },
      h('span', { class: 'corner tl' }), h('span', { class: 'corner tr' }), h('span', { class: 'corner bl' }), h('span', { class: 'corner br' })),
  );
  const tip = h('div', { class: 'cam__tip' }, icon('sparkle', 20), h('span', null, 'Put your thing in the middle on a plain background'));
  const controls = h('div', { class: 'cam__controls' }, libBtn, shutter, flipBtn);

  const el = h('section', { class: 'screen screen-capture', 'aria-label': 'Take a photo', 'data-screen': 'capture' },
    video, guide, flash,
    h('div', { class: 'cam__top' },
      button({ icon: 'close', size: 'icon', variant: 'ghost', aria: 'Close camera', className: 'btn--glass', onClick: () => app.go('home'), testid: 'capture-close' }),
      tip,
    ),
    status,
    controls,
    fallback,
  );

  const setMode = (mode: 'starting' | 'live' | 'fallback', failure?: CameraFailure) => {
    el.dataset.mode = mode;
    status.hidden = mode !== 'starting';
    fallback.hidden = mode !== 'fallback';
    controls.hidden = mode !== 'live';
    guide.hidden = mode !== 'live';
    tip.hidden = mode !== 'live';
    if (failure) fallbackMsg.textContent = failure.message;
  };

  async function start() {
    const my = ++token;
    const unsupported = cameraSupport();
    if (unsupported) { setMode('fallback', unsupported); return; }
    setMode('starting');
    try {
      const s = await openCamera(facing);
      if (my !== token) { stopStream(s); return; }
      stopStream(stream);
      stream = s;
      video.srcObject = s;
      video.classList.toggle('is-mirrored', facing === 'user');
      await video.play().catch(() => {});
      setMode('live');
      flipBtn.hidden = (await countCameras()) < 2;
    } catch (err) {
      if (my !== token) return;
      console.info('[ui] camera unavailable, using picker:', err);
      setMode('fallback', describeCameraError(err));
    }
  }

  function stop() {
    token++;
    stopStream(stream);
    stream = null;
    video.srcObject = null;
  }

  async function flip() {
    facing = facing === 'environment' ? 'user' : 'environment';
    stop();
    await start();
  }

  async function shoot() {
    if (busy || !stream) return;
    busy = true;
    try {
      buzz([12, 40, 12]);
      flash.classList.remove('is-on');
      void flash.offsetWidth;
      flash.classList.add('is-on');
      const blob = await snapFrame(video, facing === 'user');
      stop();
      app.startMaking(blob);
    } catch (err) {
      console.warn(err);
      toast("Couldn't take that photo. Try again?", 'error');
    } finally {
      busy = false;
    }
  }

  return {
    el,
    enter() {
      app.world.pause();
      start();
      warmCutter(); // the player is about to take a photo: get the cutter ready in the background
    },
    leave() {
      stop();
      flash.classList.remove('is-on');
    },
  };
}
