/** Maps world events (hits, hand gestures, moods) to sound effects. Installed once, works on every screen. */
import type { HitResult } from '../core/contracts';
import { installAudioUnlock, sfx } from '../audio';
import type { App } from './app';

export function installSound(app: App): void {
  installAudioUnlock();
  const pitch = () => sfx.pitchFor(app.creatures.active.name);
  let lastVoice = 0;

  app.world.onHit((r: HitResult) => {
    const s = Math.max(0, Math.min(1, r.strength || 0));
    if (r.kind === 'punch') sfx.punch(s);
    else if (r.kind === 'slap') sfx.slap(s);
    else sfx.smash(s);
    setTimeout(() => sfx.squish(s), 45);
    if (r.voxelsLost > 0) setTimeout(() => sfx.clatter(r.voxelsLost), 30);
    if (r.ko) {
      sfx.ko();
      return;
    }
    const now = performance.now();
    if (s > 0.25 && now - lastVoice > 380) {
      lastVoice = now;
      const kind = s > 0.65 ? (Math.random() < 0.5 ? 'ow' : 'oof') : Math.random() < 0.5 ? 'oof' : 'eep';
      setTimeout(() => sfx.voice(kind, pitch()), 70);
    }
  });

  app.world.onHand((e) => {
    switch (e.type) {
      case 'swing': sfx.whoosh(e.speed); break;
      case 'whiff': sfx.whoosh(Math.max(3, e.speed)); break;
      case 'grab': sfx.grab(); setTimeout(() => sfx.voice('eep', pitch()), 60); break;
      case 'throw': sfx.throwSwoosh(e.speed); break;
      default: break;
    }
  });

  app.world.onMood((m) => {
    if (m === 'angry') sfx.voice('grumble', pitch());
    else if (m === 'happy') sfx.voice('giggle', pitch());
    else if (m === 'curious' && Math.random() < 0.4) sfx.voice('hey', pitch());
  });
}
