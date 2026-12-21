import * as THREE from 'three';
import type { Game } from '../core/contracts';
import type { RoomBounds } from '../engine/bounds';
import {
  CABINET, DRUM, MICRO, MICRO_DOOR, PEEK, PRESS, PRESS_LEVER, PRESS_LEVER_BOX, PRESS_PLATE, TOASTER, TOASTER_KNOB, WASHER, WASHER_DOOR,
  drawCabinet, drawDrum, drawMicroDisplay, drawMicroDoor, drawMicroWindow, drawMicrowave, drawPress, drawPressBox, drawPressLever,
  drawPressPlate, drawPressRod, drawToaster, drawToasterKnob, drawWasher, drawWasherDoor,
} from './art';
import { GADGET_PX, createGadget, sprite, type Attraction, type GadgetHost, type Sprite } from './gadget';
import { slotX, type Zone } from './sequence';

/**
 * The new rooms' attractions (see gadget.ts for the rules they share with the cannon):
 *   washer     laundromat: stuff it in, the door shuts, a spin cycle in suds behind the round window,
 *              then it's spat out soaking wet with spiral eyes (SPLOOSH!)
 *   toaster    kitchen: drop it in the slots, the lever goes down, the slots glow, TOING! up into the ceiling
 *   microwave  kitchen: shut in, it turns on the turntable under a yellow light, DING! out it comes, scorched
 *   press      garage: drop it on the bed, the lever pulls, the hydraulics hiss, KRUNCH: a pancake
 *
 * Art pixels shrink a little in narrow (phone) rooms so the gadget leaves room for the creature.
 */

/** Meters per art pixel for a room this wide. */
export const gadgetPx = (roomW: number) => Math.max(0.013, Math.min(GADGET_PX, roomW * 0.0085));

const fit = (s: Sprite, w: number, h: number, px: number) => s.mesh.scale.set(w * px, h * px, 1);
const ease = (k: number) => k * k * (3 - 2 * k);
/** The creature's rough height (m), for parking it on a bed or popping it out of a slot. */
const heightOf = (h: GadgetHost<string>) => { const m = h.avatar?.model; return m ? m.size.y * m.voxelSize : 0.6; };

// ------------------------------------------------------------------------------------------
// Washing machine
// ------------------------------------------------------------------------------------------

export const WASHER_RUN = { shut: 0.35, spin: 2.8, spit: 0.5, cooldown: 1.5, kick: 4.6, lift: 3.4 };

export function createWasher(game: Game): Attraction {
  type N = 'shut' | 'spin' | 'spit' | 'cooldown';
  const group = new THREE.Group();
  group.name = 'room-washer';
  const body = sprite(WASHER.w, WASHER.h, drawWasher, { order: 2 });
  const drum = sprite(DRUM, DRUM, (g) => drawDrum(g, { mode: 'idle', angle: 0, suds: 0, face: null }), { order: 1, shadow: false });
  const door = sprite(WASHER_DOOR.w, WASHER_DOOR.h, drawWasherDoor, { order: 3 });
  door.mesh.visible = false;
  group.add(body.mesh, drum.mesh, door.mesh);
  let px = GADGET_PX, floor = 0, cx = 0;
  const port = new THREE.Vector3();
  const mouth = new THREE.Vector3();
  let zone: Zone | null = null;
  let angle = 0, spinV = 0, suds = 0, drawT = 0, splashT = 0, doorOpen = false;

  const placeDoor = () => {
    door.mesh.visible = doorOpen;
    // swung open to the left, seen edge-on
    door.mesh.scale.set(WASHER_DOOR.w * px * 0.32, WASHER_DOOR.h * px, 1);
    door.mesh.position.set(port.x - WASHER.port.ring * px - WASHER_DOOR.w * px * 0.12, port.y, -0.008);
  };
  const redrawDrum = (h: GadgetHost<N>) => {
    const phase = h.seq.phase;
    const inside = phase === 'shut' || phase === 'spin';
    drum.redraw((g) => drawDrum(g, { mode: doorOpen ? 'open' : inside || suds > 0.01 ? 'spin' : 'idle', angle, suds, face: inside ? h.face(phase === 'spin' && spinV > 12) : null }));
  };

  return createGadget<N>(game, {
    id: 'washer',
    group,
    phases: [{ name: 'shut', dur: WASHER_RUN.shut }, { name: 'spin', dur: WASHER_RUN.spin }, { name: 'spit', dur: WASHER_RUN.spit }, { name: 'cooldown', dur: WASHER_RUN.cooldown }],
    holds: ['shut', 'spin'],
    zone: () => zone,
    mouth,
    layout(b: RoomBounds) {
      px = gadgetPx(b.width);
      const w = WASHER.w * px, hgt = WASHER.h * px;
      cx = slotX(b.left, b.right, w, 'left', 0.1);
      floor = b.floor;
      fit(body, WASHER.w, WASHER.h, px);
      body.mesh.position.set(cx, floor + hgt / 2, -0.015);
      port.set(cx - w / 2 + (WASHER.port.x) * px, floor + hgt - WASHER.port.y * px, 0);
      fit(drum, DRUM, DRUM, px);
      drum.mesh.position.set(port.x, port.y, -0.02);
      mouth.copy(port);
      zone = { x: port.x, y: port.y, r: Math.max(0.36, WASHER.port.ring * px * 1.6) };
      placeDoor();
    },
    onLoad(h, a) {
      h.park(port.x, port.y);
      doorOpen = true; placeDoor();
      h.burst('splash', port.x, port.y);
      void a;
    },
    onPhase(h, phase) {
      if (phase === 'shut') { spinV = 1.5; }
      else if (phase === 'spin') {
        doorOpen = false; placeDoor();
        h.emit('start', { dur: WASHER_RUN.spin });
      } else if (phase === 'spit') {
        doorOpen = true; placeDoor();
        const a = h.avatar;
        h.release();
        const dir = port.x < 0 ? 1 : -1; // toward the middle of the room
        try { a?.launch?.(dir * WASHER_RUN.kick, WASHER_RUN.lift, -dir * 14, { shot: false }); } catch { /* gone */ }
        h.treat({ wet: 1, dizzy: 4.5, hit: 0.3, point: { x: port.x, y: port.y, z: 0 }, direction: { x: dir, y: 0.3, z: 0 } });
        const framed = h.frame({ point: { x: port.x, y: port.y, z: 0 }, intensity: 0.85, palette: 'water', sequence: ['lines', 'tint', 'cross'], word: 'SPLOOSH!', direction: { x: dir, y: 0.3, z: 0 } });
        for (let k = 0; k < 3; k++) h.burst('splash', port.x + dir * 0.1 * k, port.y);
        h.burst('sparkle', port.x, port.y + 0.1);
        try { game.shake(0.5); } catch { /* cosmetic */ }
        h.emit('payoff', { word: 'SPLOOSH!', framed });
      }
    },
    animate(h, dt) {
      const phase = h.seq.phase;
      if (phase === 'spin') {
        const k = h.seq.k;
        spinV = 2 + 26 * ease(Math.min(1, k * 1.6)) * (k > 0.88 ? (1 - k) / 0.12 : 1);
        suds = Math.min(1, suds + dt * 0.8);
        // it rocks and walks a little at full speed
        const jig = Math.min(1, k * 2) * 0.008;
        body.mesh.position.x = cx + Math.sin(h.t * 47) * jig;
        body.mesh.rotation.z = Math.sin(h.t * 31) * jig * 1.6;
        splashT -= dt;
        if (splashT <= 0 && k > 0.3) { splashT = 0.45; h.burst('splash', port.x, port.y + WASHER.port.r * px); }
      } else {
        spinV *= Math.exp(-dt * 3);
        if (phase !== 'shut') suds = Math.max(0, suds - dt * 0.5);
        body.mesh.position.x = cx; body.mesh.rotation.z = 0;
      }
      if (!h.seq.running && doorOpen) { doorOpen = false; placeDoor(); }
      angle += spinV * dt;
      drum.mesh.position.x = port.x + (body.mesh.position.x - cx);
      drawT -= dt;
      if (drawT <= 0 || phase === 'spin') { drawT = 0.08; redrawDrum(h); }
    },
    onCancel(h) {
      doorOpen = true; placeDoor();
      suds = 0; spinV = 0;
      body.mesh.position.x = cx; body.mesh.rotation.z = 0;
      redrawDrum(h);
    },
    setTint(t) { body.mat.color.setHex(t); door.mat.color.setHex(t); drum.mat.color.setHex(t); },
    dispose() { body.dispose(); drum.dispose(); door.dispose(); },
  });
}

// ------------------------------------------------------------------------------------------
// Toaster
// ------------------------------------------------------------------------------------------

export const TOASTER_RUN = { drop: 0.3, heat: 1.5, pop: 0.4, cooldown: 1.4 };

export function createToaster(game: Game): Attraction {
  type N = 'drop' | 'heat' | 'pop' | 'cooldown';
  const group = new THREE.Group();
  group.name = 'room-toaster';
  const body = sprite(TOASTER.w, TOASTER.h, drawToaster, { order: 2 });
  const knob = sprite(TOASTER_KNOB.w, TOASTER_KNOB.h, drawToasterKnob, { order: 3 });
  const peek = sprite(PEEK.w, PEEK.h, () => {}, { order: 1, shadow: false });
  peek.mesh.visible = false;
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xff7a2a, transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
  const glows = TOASTER.slots.map(() => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMat); m.renderOrder = 3; m.frustumCulled = false; return m; });
  group.add(body.mesh, knob.mesh, peek.mesh, ...glows);
  let px = GADGET_PX, floor = 0, cx = 0, left = 0, top = 0, heat = 0, lever = 0, leverTarget = 0, ceiling = 3;
  const mouth = new THREE.Vector3();
  let zone: Zone | null = null;
  const slotCx = () => left + (TOASTER.slots[0][0] + TOASTER.slots[0][1] / 2) * px;

  const placeKnob = () => {
    const L = TOASTER.lever;
    const y = top - (L.top + (L.bottom - L.top) * lever) * px;
    knob.mesh.position.set(left + (L.x + 2) * px + body.mesh.position.x - cx, y, -0.01);
  };

  return createGadget<N>(game, {
    id: 'toaster',
    group,
    phases: [{ name: 'drop', dur: TOASTER_RUN.drop }, { name: 'heat', dur: TOASTER_RUN.heat }, { name: 'pop', dur: TOASTER_RUN.pop }, { name: 'cooldown', dur: TOASTER_RUN.cooldown }],
    holds: ['drop', 'heat'],
    zone: () => zone,
    mouth,
    layout(b) {
      px = gadgetPx(b.width);
      const w = TOASTER.w * px, hgt = TOASTER.h * px;
      cx = slotX(b.left, b.right, w, 'left', 0.12);
      floor = b.floor; ceiling = b.ceiling;
      left = cx - w / 2; top = floor + hgt;
      fit(body, TOASTER.w, TOASTER.h, px);
      body.mesh.position.set(cx, floor + hgt / 2, -0.015);
      fit(knob, TOASTER_KNOB.w, TOASTER_KNOB.h, px);
      fit(peek, PEEK.w, PEEK.h, px);
      TOASTER.slots.forEach(([sx, sw], i) => {
        glows[i].scale.set(sw * px, 2 * px, 1);
        glows[i].position.set(left + (sx + sw / 2) * px, top - 3 * px, -0.009);
      });
      mouth.set(cx - 2 * px, top + 0.12, 0);
      zone = { x0: left - 0.12, x1: left + 31 * px + 0.12, y0: floor + hgt * 0.35, y1: top + 1.1 };
      placeKnob();
    },
    onLoad(h) {
      h.park(slotCx(), top - 0.05);
      const f = h.face();
      if (f) { peek.redraw((g) => g.drawImage(f, 0, 0)); peek.mesh.visible = true; }
      peek.mesh.position.set(slotCx(), top + 2 * px, -0.02);
      h.burst('dust', slotCx(), top);
    },
    onPhase(h, phase) {
      if (phase === 'drop') leverTarget = 1;
      else if (phase === 'heat') h.emit('start', { dur: TOASTER_RUN.heat });
      else if (phase === 'pop') {
        const a = h.avatar;
        const sx = slotCx();
        h.release();
        peek.mesh.visible = false;
        leverTarget = 0; lever = 0;
        // straight up into the ceiling, hard (the first thing it hits is a cannon-shot smash)
        const vy = Math.max(9, Math.sqrt(2 * 9.81 * Math.max(0.5, ceiling - top)) * 1.45);
        try { a?.launch?.((Math.random() - 0.5) * 1.2, vy, (Math.random() < 0.5 ? -1 : 1) * 7, { shot: true }); } catch { /* gone */ }
        h.treat({ scorch: 0.35 });
        const framed = h.frame({ point: { x: sx, y: top + 0.2, z: 0 }, intensity: 1, palette: 'gold', sequence: ['lines', 'cross', 'beam'], word: 'TOING!', direction: { x: 0, y: 1, z: 0 } });
        h.burst('sparkle', sx, top); h.burst('dust', sx, top); h.burst('stars', sx, top + 0.1);
        try { game.shake(0.7); } catch { /* cosmetic */ }
        h.emit('payoff', { word: 'TOING!', framed, x: sx, y: top });
      }
    },
    animate(h, dt) {
      const phase = h.seq.phase;
      lever += (leverTarget - lever) * Math.min(1, dt * (leverTarget > lever ? 14 : 30));
      if (phase === 'heat') {
        heat = Math.min(1, heat + dt / TOASTER_RUN.heat);
        const jig = heat * heat * 0.01;
        body.mesh.position.x = cx + Math.sin(h.t * 61) * jig;
        peek.mesh.position.y = top + (2 - heat * 2) * px + Math.sin(h.t * 40) * jig;
        if (Math.random() < dt * 6 * heat) h.burst('dust', slotCx() + (Math.random() - 0.5) * 0.2, top + 0.05);
      } else {
        heat = Math.max(0, heat - dt * 1.5);
        body.mesh.position.x = cx;
      }
      peek.mesh.position.x = slotCx() + (body.mesh.position.x - cx);
      glowMat.opacity = heat * (0.75 + 0.25 * Math.sin(h.t * 18));
      peek.mat.color.setRGB(1, 1 - heat * 0.35, 1 - heat * 0.55);
      placeKnob();
    },
    onCancel() {
      peek.mesh.visible = false; leverTarget = 0; heat = 0;
      body.mesh.position.x = cx;
    },
    setTint(t) { body.mat.color.setHex(t); knob.mat.color.setHex(t); },
    dispose() { body.dispose(); knob.dispose(); peek.dispose(); glows.forEach((g) => g.geometry.dispose()); glowMat.dispose(); },
  });
}

// ------------------------------------------------------------------------------------------
// Microwave (on a cabinet)
// ------------------------------------------------------------------------------------------

export const MICRO_RUN = { shut: 0.35, cook: 2.6, ding: 0.6, cooldown: 1.6 };

export function createMicrowave(game: Game): Attraction {
  type N = 'shut' | 'cook' | 'ding' | 'cooldown';
  const group = new THREE.Group();
  group.name = 'room-microwave';
  const cabinet = sprite(CABINET.w, CABINET.h, drawCabinet, { order: 2 });
  const body = sprite(MICRO.w, MICRO.h, drawMicrowave, { order: 1 });
  const win = sprite(MICRO.win.w, MICRO.win.h, (g) => drawMicroWindow(g, { on: false, t: 0, face: null, doneFlash: false }), { order: 2, shadow: false });
  const door = sprite(MICRO_DOOR.w, MICRO_DOOR.h, drawMicroDoor, { order: 3 });
  const display = sprite(MICRO.display.w, MICRO.display.h, (g) => drawMicroDisplay(g, '0:00', false), { order: 3, shadow: false });
  group.add(cabinet.mesh, body.mesh, win.mesh, door.mesh, display.mesh);
  let px = GADGET_PX, left = 0, top = 0, drawT = 0, doorOpen = false, lastText = '', smokeT = 0;
  const mouth = new THREE.Vector3();
  let zone: Zone | null = null;
  // art-pixel -> world, from the microwave's top-left corner
  const at = (x: number, y: number) => [left + x * px, top - y * px] as const;

  const placeDoor = () => {
    const d = MICRO.door;
    const [dx, dy] = at(d.x + d.w / 2, d.y + d.h / 2);
    if (doorOpen) {
      // swung open to the left, edge-on
      door.mesh.scale.set(d.w * px * 0.3, d.h * px, 1);
      door.mesh.position.set(dx - d.w * px * 0.62, dy, -0.006);
    } else {
      door.mesh.scale.set(d.w * px, d.h * px, 1);
      door.mesh.position.set(dx, dy, -0.006);
    }
    win.mesh.visible = !doorOpen;
  };
  const show = (h: GadgetHost<N>, force = false) => {
    const phase = h.seq.phase;
    const cooking = phase === 'cook';
    const left = cooking ? Math.max(0, MICRO_RUN.cook - h.seq.elapsed) : 0;
    const text = phase === 'ding' || (phase === 'cooldown' && h.seq.elapsed < 1) ? 'END' : cooking ? `0:0${Math.ceil(left)}` : '';
    if (text !== lastText || force) { lastText = text; display.redraw((g) => drawMicroDisplay(g, text, cooking)); }
    win.redraw((g) => drawMicroWindow(g, { on: cooking, t: h.t, face: phase === 'shut' || cooking ? h.face() : null, doneFlash: cooking && left < 0.4 }));
  };

  return createGadget<N>(game, {
    id: 'microwave',
    group,
    phases: [{ name: 'shut', dur: MICRO_RUN.shut }, { name: 'cook', dur: MICRO_RUN.cook }, { name: 'ding', dur: MICRO_RUN.ding }, { name: 'cooldown', dur: MICRO_RUN.cooldown }],
    holds: ['shut', 'cook'],
    zone: () => zone,
    mouth,
    layout(b) {
      px = gadgetPx(b.width);
      const w = MICRO.w * px;
      const cx = slotX(b.left, b.right, w, 'right', 0.1);
      left = cx - w / 2;
      const cabH = CABINET.h * px;
      fit(cabinet, CABINET.w, CABINET.h, px);
      cabinet.mesh.position.set(cx, b.floor + cabH / 2, -0.016);
      top = b.floor + cabH + MICRO.h * px - 1 * px;
      fit(body, MICRO.w, MICRO.h, px);
      body.mesh.position.set(cx, top - MICRO.h * px / 2, -0.018);
      const wn = MICRO.win;
      fit(win, wn.w, wn.h, px);
      win.mesh.position.set(...at(wn.x + wn.w / 2, wn.y + wn.h / 2), -0.007);
      const dp = MICRO.display;
      fit(display, dp.w, dp.h, px);
      display.mesh.position.set(...at(dp.x + dp.w / 2, dp.y + dp.h / 2), -0.006);
      const [mx, my] = at(MICRO.door.x + MICRO.door.w / 2, MICRO.door.y + MICRO.door.h / 2);
      mouth.set(mx, my, 0);
      zone = { x: mx, y: my, r: Math.max(0.34, MICRO.w * px * 0.5) };
      placeDoor();
    },
    onLoad(h) {
      doorOpen = true; placeDoor();
      h.park(mouth.x, mouth.y);
      h.burst('dust', mouth.x, mouth.y);
    },
    onPhase(h, phase) {
      if (phase === 'cook') { doorOpen = false; placeDoor(); h.emit('start', { dur: MICRO_RUN.cook }); }
      else if (phase === 'ding') {
        doorOpen = true; placeDoor();
        const a = h.avatar;
        h.release();
        const dir = mouth.x > 0 ? -1 : 1;
        try { a?.launch?.(dir * 2.6, 2.4, dir * 5, { shot: false }); } catch { /* gone */ }
        h.treat({ scorch: 1, hit: 0.45, point: { x: mouth.x, y: mouth.y, z: 0 } });
        const framed = h.frame({ point: { x: mouth.x, y: mouth.y, z: 0 }, intensity: 0.7, palette: 'red', sequence: ['cross', 'lines', 'cross'], word: 'DING!' });
        for (let k = 0; k < 3; k++) h.burst('dust', mouth.x + dir * 0.12 * k, mouth.y + 0.1 * k);
        h.emit('payoff', { word: 'DING!', framed });
      }
    },
    animate(h, dt) {
      const phase = h.seq.phase;
      if (!h.seq.running && doorOpen) { doorOpen = false; placeDoor(); }
      if (phase === 'cook') {
        const k = h.seq.k;
        body.mesh.position.x = left + MICRO.w * px / 2 + Math.sin(h.t * 70) * 0.0025;
        smokeT -= dt;
        if (k > 0.55 && smokeT <= 0) { smokeT = 0.35; h.burst('dust', left + 6 * px, top + 0.02); }
      } else body.mesh.position.x = left + MICRO.w * px / 2;
      drawT -= dt;
      if (phase === 'cook' || phase === 'shut' || drawT <= 0) { drawT = 0.25; show(h); }
    },
    onCancel(h) { doorOpen = true; placeDoor(); show(h, true); },
    setTint(t) { for (const s of [cabinet, body, door, win]) s.mat.color.setHex(t); },
    dispose() { cabinet.dispose(); body.dispose(); win.dispose(); door.dispose(); display.dispose(); },
  });
}

// ------------------------------------------------------------------------------------------
// Hydraulic press
// ------------------------------------------------------------------------------------------

export const PRESS_RUN = { arm: 0.6, descend: 0.9, slam: 0.9, rise: 1.0, cooldown: 0.6 };

export function createPress(game: Game): Attraction {
  type N = 'arm' | 'descend' | 'slam' | 'rise' | 'cooldown';
  const group = new THREE.Group();
  group.name = 'room-press';
  const frame = sprite(PRESS.w, PRESS.h, drawPress, { order: 2 });
  const plate = sprite(PRESS_PLATE.w, PRESS_PLATE.h, drawPressPlate, { order: 3 });
  const rod = sprite(6, 4, drawPressRod, { order: 1 });
  const box = sprite(PRESS_LEVER_BOX.w, PRESS_LEVER_BOX.h, (g) => drawPressBox(g, false), { order: 2 });
  const leverPivot = new THREE.Group();
  const lever = sprite(PRESS_LEVER.w, PRESS_LEVER.h, drawPressLever, { order: 3 });
  leverPivot.add(lever.mesh);
  group.add(frame.mesh, rod.mesh, plate.mesh, box.mesh, leverPivot);
  let px = GADGET_PX, cx = 0, floor = 0, bedTop = 0, cylBottom = 0, plateY = 0, restY = 0, crushY = 0, lit = false, pull = 0, pullTarget = 0;
  let creatureTop = 0;
  const mouth = new THREE.Vector3();
  let zone: Zone | null = null;

  const placePlate = () => {
    const ph = PRESS_PLATE.h * px;
    plate.mesh.position.set(cx, plateY + ph / 2, -0.01);
    const rodLen = Math.max(px, cylBottom - (plateY + ph));
    rod.mesh.scale.set(6 * px, rodLen, 1);
    rod.mesh.position.set(cx, plateY + ph + rodLen / 2, -0.014);
  };
  const setLit = (on: boolean) => { if (on !== lit) { lit = on; box.redraw((g) => drawPressBox(g, on)); } };

  return createGadget<N>(game, {
    id: 'press',
    group,
    phases: [{ name: 'arm', dur: PRESS_RUN.arm }, { name: 'descend', dur: PRESS_RUN.descend }, { name: 'slam', dur: PRESS_RUN.slam }, { name: 'rise', dur: PRESS_RUN.rise }, { name: 'cooldown', dur: PRESS_RUN.cooldown }],
    holds: ['arm', 'descend'],
    zone: () => zone,
    mouth,
    layout(b) {
      px = gadgetPx(b.width);
      const w = PRESS.w * px, hgt = PRESS.h * px;
      const totalW = w + (PRESS_LEVER_BOX.w + 2) * px;
      const gx = slotX(b.left, b.right, totalW, 'left', 0.08);
      cx = gx - totalW / 2 + w / 2;
      floor = b.floor;
      fit(frame, PRESS.w, PRESS.h, px);
      frame.mesh.position.set(cx, floor + hgt / 2, -0.016);
      bedTop = floor + (PRESS.h - PRESS.bedTop) * px;
      cylBottom = floor + hgt - PRESS.cylBottom * px;
      restY = cylBottom - PRESS_PLATE.h * px - 2 * px;
      plateY = restY;
      fit(plate, PRESS_PLATE.w, PRESS_PLATE.h, px);
      const bx = cx + w / 2 + (PRESS_LEVER_BOX.w / 2 + 2) * px;
      fit(box, PRESS_LEVER_BOX.w, PRESS_LEVER_BOX.h, px);
      box.mesh.position.set(bx, floor + PRESS_LEVER_BOX.h * px / 2, -0.014);
      fit(lever, PRESS_LEVER.w, PRESS_LEVER.h, px);
      lever.mesh.position.set(0, PRESS_LEVER.h * px / 2 - 1.5 * px, 0);
      leverPivot.position.set(bx + 3 * px, floor + (PRESS_LEVER_BOX.h - 7) * px, -0.012);
      mouth.set(cx, bedTop + 0.3, 0);
      const [i0, i1] = PRESS.inner;
      zone = { x0: cx - w / 2 + i0 * px - 0.1, x1: cx - w / 2 + i1 * px + 0.1, y0: bedTop - 0.1, y1: restY - 0.05 };
      placePlate();
    },
    onLoad(h) {
      // on the bed, in plain sight (a grab takes it back off)
      const hh = heightOf(h);
      h.park(cx, bedTop + hh * 0.5 + 0.02, true);
      creatureTop = bedTop + hh + 0.02;
      crushY = bedTop + Math.max(0.06, hh * 0.3);
      h.burst('dust', cx, bedTop);
    },
    onPhase(h, phase) {
      if (phase === 'arm') { pullTarget = 1; setLit(true); h.emit('start', { dur: PRESS_RUN.arm + PRESS_RUN.descend }); }
      else if (phase === 'slam') {
        const a = h.avatar;
        h.release();
        const point = { x: cx, y: creatureTop, z: 0 };
        h.treat({ flatten: 1, hit: 1, point, direction: { x: 0, y: -1, z: 0 } });
        const subjects = a ? [a.object3d, group] : [group];
        const framed = h.frame({ point, intensity: 1.25, palette: 'ink', sequence: ['lines', 'urchin', 'cross', 'tint'], word: 'KRUNCH!', crack: 0.55, direction: { x: 0, y: -1, z: 0 }, hold: 1.1 }, subjects);
        h.burst('impact', cx, creatureTop); h.burst('dust', cx - 0.2, bedTop); h.burst('dust', cx + 0.2, bedTop); h.burst('debris', cx, bedTop + 0.1);
        try { game.shake(0.9); game.hitStop(60); } catch { /* cosmetic */ }
        h.emit('payoff', { word: 'KRUNCH!', framed, x: cx, y: creatureTop });
      } else if (phase === 'rise') { pullTarget = 0; setLit(false); }
    },
    animate(h, dt) {
      const phase = h.seq.phase, k = h.seq.k;
      pull += (pullTarget - pull) * Math.min(1, dt * 9);
      leverPivot.rotation.z = 0.55 - pull * 1.5;
      if (phase === 'descend') {
        // slow at first (hydraulics), then it drops
        const target = Math.max(creatureTop, crushY + 0.05);
        plateY = restY + (target - restY) * (k < 0.7 ? 0.25 * (k / 0.7) : 0.25 + 0.75 * ((k - 0.7) / 0.3) ** 2);
      } else if (phase === 'slam') plateY = Math.max(crushY, plateY - dt * 8);
      else if (phase === 'rise') plateY = crushY + (restY - crushY) * ease(k);
      else if (phase !== 'arm') plateY += (restY - plateY) * Math.min(1, dt * 6);
      placePlate();
    },
    onCancel() { pullTarget = 0; setLit(false); },
    setTint(t) { for (const s of [frame, plate, rod, box, lever]) s.mat.color.setHex(t); },
    dispose() { for (const s of [frame, plate, rod, box, lever]) s.dispose(); leverPivot.removeFromParent(); },
  });
}

