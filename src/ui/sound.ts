/** Maps world events (hits, hand gestures, tools, moods) to sound effects. Installed once, works on every screen. */
import type { HitResult } from '../core/contracts';
import { installAudioUnlock, sfx } from '../audio';
import type { App } from './app';
import { materialOf } from '../core/material';

export function installSound(app: App): void {
  installAudioUnlock();
  const pitch = () => sfx.pitchFor(app.creatures.active.name);
  let lastVoice = 0;
  let lastGiggle = 0;
  let lastShortCircuit = 0;
  /** Overkill Fist hits in a row (its sound escalates like its impact frames). */
  let overkillChain = -1;
  let lastOverkill = 0;
  /** Sky Anvil drops in a row (its landing gets heavier, like its impact frames). */
  let anvilChain = -1;
  let lastAnvil = 0;

  const ouch = (s: number) => {
    const now = performance.now();
    if (s > 0.25 && now - lastVoice > 380) {
      lastVoice = now;
      const kind = s > 0.65 ? (Math.random() < 0.5 ? 'ow' : 'oof') : Math.random() < 0.5 ? 'oof' : 'eep';
      setTimeout(() => sfx.voice(kind, pitch()), 70);
    }
  };

  app.world.onHit((r: HitResult) => {
    const s = Math.max(0, Math.min(1, r.strength || 0));
    const tool = r.tool || 'hand';
    if (r.blocked) { sfx.block(); return; }
    // Tick tools: small, throttled sounds; no squish/voice spam.
    if (r.kind === 'zap') {
      const wet = app.world.effects.wet || 0;
      sfx.zapTick(s, wet);
      const now = performance.now();
      if (wet > 0.4 && now - lastShortCircuit > 1400) { lastShortCircuit = now; sfx.shortCircuit(wet); }
      if (r.ko) sfx.ko();
      return;
    }
    if (r.kind === 'splash' && tool === 'bubble') { sfx.bubblePlip(); if (r.ko) sfx.ko(); return; }
    if (r.kind === 'splash') { sfx.splashTick(s); if (r.ko) sfx.ko(); return; }
    if (r.kind === 'tickle') {
      sfx.tickle();
      const now = performance.now();
      if (now - lastGiggle > 650) { lastGiggle = now; sfx.voice('giggle', pitch()); }
      return;
    }
    if (r.kind === 'smash') sfx.smash(s);
    else if (tool === 'overkill') {
      const now = performance.now();
      overkillChain = now - lastOverkill < 1600 ? overkillChain + 1 : 0;
      lastOverkill = now;
      sfx.overkill(s, overkillChain);
      if (overkillChain >= 2) setTimeout(() => sfx.glassHit(), 90); // the screen cracks
    } else if (tool === 'anvil') {
      const now = performance.now();
      anvilChain = now - lastAnvil < 2600 ? anvilChain + 1 : 0;
      lastAnvil = now;
      sfx.anvil(s, anvilChain);
      if (anvilChain >= 2) setTimeout(() => sfx.glassHit(), 90); // the screen cracks
    } else if (tool === 'slingshot') sfx.slingHit(s);
    else if (tool === 'plunger') sfx.plungerStick(s);
    else if (tool === 'peel') sfx.peelSlip(s);
    else if (tool === 'express') sfx.trainHit(s);
    else if (tool === 'blackhole') sfx.holeSpit(s);
    else if (tool === 'bubble') sfx.bubblePop(1);
    else if (tool === 'boxing') sfx.boxing(s);
    else if (tool === 'mallet') sfx.boing(s);
    else if (tool === 'bat') sfx.crack(s, s > 0.8);
    else if (tool === 'pan') sfx.bong(s);
    else if (tool === 'rag' || r.kind === 'whip') sfx.snap(s);
    else if (r.kind === 'punch') sfx.punch(s);
    else if (r.kind === 'slap') sfx.slap(s);
    else sfx.punch(s);
    // Its body answers in its own material (a mug clinks, a teddy thumps); Bean squishes.
    const mat = materialOf(app.world.model);
    setTimeout(() => sfx.body(mat, s), mat === 'jelly' ? 45 : 10);
    if (r.voxelsLost > 0) setTimeout(() => sfx.clatter(r.voxelsLost), 30);
    if (r.ko) {
      sfx.ko();
      return;
    }
    ouch(s);
  });

  app.world.onHand((e) => {
    const tool = e.tool || 'hand';
    switch (e.type) {
      // the Sky Anvil's 'swing' is the drop (its speed carries the fall time), its 'whiff' the floor
      case 'swing': if (tool === 'gravity') sfx.gravityFlip(e.speed); else if (tool === 'express') sfx.trainWhistle(e.speed); else if (tool === 'peel') sfx.peelToss(); else if (tool === 'bubble') sfx.bubbleEngulf(); else if (tool === 'blackhole') sfx.holeOpen(e.speed); else if (tool === 'plunger') sfx.plungerFire(); else if (tool === 'slingshot') sfx.slingTwang(e.speed); else if (tool === 'anvil') sfx.anvilWhistle(e.speed); else if (tool === 'hand') sfx.whoosh(e.speed); else sfx.toolWhoosh(tool, e.speed); break;
      case 'whiff': if (tool === 'gravity') { if (e.speed > 0) sfx.gravityBack(); else sfx.gravityRattle(); } else if (tool === 'express') sfx.trainToot(); else if (tool === 'peel') sfx.peelSplat(); else if (tool === 'bubble') sfx.bubblePop(0.6); else if (tool === 'blackhole') sfx.holeFizzle(); else if (tool === 'plunger') sfx.plungerPop(e.speed); else if (tool === 'slingshot') sfx.slingBounce(e.speed); else if (tool === 'anvil') sfx.anvilThud(); else if (tool === 'hand') sfx.whoosh(Math.max(3, e.speed)); else sfx.toolWhoosh(tool, Math.max(3, e.speed)); break;
      case 'grab': sfx.grab(); setTimeout(() => sfx.voice('eep', pitch()), 60); break;
      case 'throw': sfx.throwSwoosh(e.speed); break;
      case 'tool-start':
        if (tool === 'slingshot') sfx.slingStretch();
        else if (tool === 'express') sfx.trackLay();
        else if (tool === 'gravity') sfx.gravityCharge();
        else if (tool === 'bubble') sfx.bubbleBlow();
        else if (tool === 'taser') sfx.startLoop('taser');
        else if (tool === 'water') sfx.startLoop('spray');
        break;
      case 'tool-stop':
        if (tool === 'taser') sfx.stopLoop('taser');
        else if (tool === 'water') sfx.stopLoop('spray');
        else sfx.stopToolLoops();
        break;
      case 'equip': sfx.stopToolLoops(); break;
      default: break;
    }
  });

  // The tin-can pyramid: every can that goes flying clanks; a clean sweep rings the bell.
  app.world.onProps((e) => {
    if (e.type === 'clank') sfx.clank(e.strength);
    else if (e.type === 'knock' && e.sweep) sfx.sweep();
    else if (e.type === 'cannon') { if (e.phase === 'load') sfx.cannonLoad(); else sfx.cannonBoom(); }
    else if (e.type === 'gadget' && e.gadget !== 'cannon') {
      const id = e.gadget;
      if (e.phase === 'load') sfx.gadgetLoad(id);
      else if (e.phase === 'start') sfx.gadgetStart(id, e.dur ?? 2);
      else if (e.phase === 'payoff') sfx.gadgetPayoff(id);
      else sfx.gadgetStop();
    }
  });

  // Leaving play (or hiding the tab) never leaves a buzz running.
  document.addEventListener('visibilitychange', () => { if (document.hidden) sfx.stopAllLoops(); });

  app.world.onMood((m) => {
    if (m === 'angry') sfx.voice('grumble', pitch());
    else if (m === 'happy' || m === 'giggly') sfx.voice('giggle', pitch());
    else if (m === 'shocked') sfx.voice('eep', pitch() * 1.2);
    else if (m === 'soggy') sfx.voice('grumble', pitch() * 1.1);
    else if (m === 'curious' && Math.random() < 0.4) sfx.voice('hey', pitch());
  });
}
