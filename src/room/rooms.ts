/**
 * The rooms (pure data, no three.js, so the UI's room picker can use it without loading the engine).
 *
 * Every room has the same physics (the floor, walls and ceiling fitted to the screen, see
 * src/engine/bounds.ts); what changes is the look (palette per time of day, wall and floor pattern,
 * wall decor) and what is in it: physical props (the tin cans) and attractions, the gadgets that do
 * something to the creature when you carry it in (src/room/attractions.ts). The training room is the
 * exception: a bare practice stage with a metre grid and nothing in it, for testing hits.
 */

/** Tweakable palette (sRGB hex). Pastel toy-room stage. */
export type RoomPalette = Record<'wallTop' | 'wallBottom' | 'wallDots' | 'wainscot' | 'wainscotStripe' | 'rail' | 'railShade' | 'baseboard'
  | 'floorA' | 'floorB' | 'floorGrout' | 'floorLip' | 'frame' | 'frameLight' | 'frameShade' | 'outline', number>;

/** Time of day: rounds move the room from day to sunset to night (pastel all the way). */
export type RoomTime = 'day' | 'dusk' | 'night';

export type RoomId = 'playroom' | 'laundromat' | 'kitchen' | 'garage' | 'training';
export type AttractionId = 'cannon' | 'washer' | 'toaster' | 'microwave' | 'press';
export type PropId = 'cans';
export type DecorId = 'window' | 'poster' | 'sign' | 'clock' | 'pegboard' | 'tires' | 'shelf' | 'label';

/**
 * Backdrop patterns (shader uniforms): wall 0 dots, 1 square tiles, 2 striped paper, 3 cinder blocks,
 * 4 practice grid (no wainscot); floor 0 planks, 1 checkerboard, 2 concrete, 3 practice grid.
 */
export interface RoomStyle { wall: 0 | 1 | 2 | 3 | 4; floor: 0 | 1 | 2 | 3 }

export interface RoomDef {
  id: RoomId;
  name: string;
  /** The main attraction, as the picker card names it ("Giant washing machine"). */
  attraction: string;
  /** The thing you drop it into, for the coach ("the washing machine"); empty in a room without attractions. */
  target: string;
  /** One line for the picker card. */
  blurb: string;
  /** Attractions, the first one is the one the coach points at (none in the training room). */
  attractions: AttractionId[];
  /** A practice room: no attractions or props, and the training readout (last hit, combo, total) shows. */
  training?: boolean;
  props: PropId[];
  decor: DecorId[];
  style: RoomStyle;
  palettes: Record<RoomTime, RoomPalette>;
  /** Curtain colours for the window (light, dark, tie), if it has one. */
  curtains?: [string, string, string];
}

export const PLAYROOM_DAY: RoomPalette = {
  wallTop: 0xfbe3da,
  wallBottom: 0xf6d2c6,
  wallDots: 0xfff0ea,
  wainscot: 0xf1c3b5,
  wainscotStripe: 0xf5cdc0,
  rail: 0xfff6ee,
  railShade: 0xe6aa9a,
  baseboard: 0xfff3ea,
  floorA: 0xf2c299,
  floorB: 0xf7d1ae,
  floorGrout: 0xe2a882,
  floorLip: 0xd79473,
  frame: 0xe9a99a,
  frameLight: 0xf4c3b6,
  frameShade: 0xcf8d80,
  outline: 0x7a4552,
};

const PLAYROOM_TIMES: Record<RoomTime, RoomPalette> = {
  day: PLAYROOM_DAY,
  dusk: {
    wallTop: 0xffc6a4, wallBottom: 0xf6ad98, wallDots: 0xffd8c0,
    wainscot: 0xe79a8c, wainscotStripe: 0xeda596, rail: 0xffe4d2, railShade: 0xc8776e, baseboard: 0xffdecc,
    floorA: 0xe3a07e, floorB: 0xeaaf8d, floorGrout: 0xcd866b, floorLip: 0xba715f,
    frame: 0xe08a84, frameLight: 0xeea69c, frameShade: 0xbd6c68, outline: 0x6e3a4a,
  },
  night: {
    wallTop: 0x6e6aa8, wallBottom: 0x7d74b0, wallDots: 0x8c86c2,
    wainscot: 0x655d9c, wainscotStripe: 0x6e66a6, rail: 0xa7a1d8, railShade: 0x4b447e, baseboard: 0x9c95d0,
    floorA: 0x8b709f, floorB: 0x987daa, floorGrout: 0x6d5585, floorLip: 0x5b4572,
    frame: 0x5a5494, frameLight: 0x7672b2, frameShade: 0x433d78, outline: 0x2e2650,
  },
};

const mixHex = (a: number, b: number, t: number, mul = 1): number => {
  const ch = (s: number) => {
    const x = ((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t;
    return Math.max(0, Math.min(255, Math.round(x * mul)));
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

/** Sunset and night versions of a day palette (a warm wash, then a deep violet one like the playroom's). */
export function deriveTimes(day: RoomPalette): Record<RoomTime, RoomPalette> {
  const dusk = {} as RoomPalette, night = {} as RoomPalette;
  for (const k of Object.keys(day) as (keyof RoomPalette)[]) {
    const out = k === 'outline';
    dusk[k] = mixHex(day[k], 0xff9a7a, out ? 0.12 : 0.3, 0.97);
    night[k] = mixHex(day[k], out ? 0x1e1840 : 0x3a3478, out ? 0.5 : 0.6, out ? 0.9 : 1.02);
  }
  return { day, dusk, night };
}

const LAUNDROMAT_DAY: RoomPalette = {
  wallTop: 0xd8f4ef, wallBottom: 0xc4ece6, wallDots: 0xb2e0d9,
  wainscot: 0x9fd9d2, wainscotStripe: 0xaee0da, rail: 0xf3fffd, railShade: 0x6fb3ab, baseboard: 0xeefcfa,
  floorA: 0xf4f0e6, floorB: 0x7d9cc0, floorGrout: 0x5f7fa3, floorLip: 0x4f6b8f,
  frame: 0x86cbc2, frameLight: 0xb2e2db, frameShade: 0x68ada4, outline: 0x2f5a5e,
};
const KITCHEN_DAY: RoomPalette = {
  wallTop: 0xfff2c8, wallBottom: 0xfbe4ab, wallDots: 0xfff9e3,
  wainscot: 0xfdf6ea, wainscotStripe: 0xe8d9c2, rail: 0xe8584f, railShade: 0xb8403a, baseboard: 0xfff3ea,
  floorA: 0xf7efe2, floorB: 0xea6f63, floorGrout: 0xc9554c, floorLip: 0xa8433d,
  frame: 0xf2b880, frameLight: 0xf8d2a6, frameShade: 0xd8955e, outline: 0x6e4030,
};
const GARAGE_DAY: RoomPalette = {
  wallTop: 0xdde1ea, wallBottom: 0xcbd1dc, wallDots: 0xeef0f5,
  wainscot: 0xb2bac8, wainscotStripe: 0xbcc3cf, rail: 0xf4c542, railShade: 0x9a7a2a, baseboard: 0xf4c542,
  floorA: 0xbcbfc7, floorB: 0xb4b7c0, floorGrout: 0x989ca7, floorLip: 0x7b808c,
  frame: 0x8f9aae, frameLight: 0xb3bccc, frameShade: 0x707b90, outline: 0x2e3446,
};

/**
 * The training room: a cool light-grey practice stage. The wall's grid lines are wallDots (1 m lines
 * solid, 25 cm lines faint), the floor's are floorGrout, and the centre mark and the TRAINING label use rail.
 */
const TRAINING_DAY: RoomPalette = {
  wallTop: 0xeef1f6, wallBottom: 0xe2e7ef, wallDots: 0xb9c2d1,
  wainscot: 0xd9dfe8, wainscotStripe: 0xd2d9e3, rail: 0x5b8def, railShade: 0x8e98ab, baseboard: 0xf8fafd,
  floorA: 0xd5dbe5, floorB: 0xccd3de, floorGrout: 0xa3adbf, floorLip: 0x8a94a8,
  frame: 0x98a2b5, frameLight: 0xbfc7d5, frameShade: 0x788297, outline: 0x2e3547,
};

export const ROOMS: readonly RoomDef[] = [
  {
    id: 'playroom', name: 'Playroom', attraction: 'Circus cannon', target: 'the cannon',
    blurb: 'Stuff it in the cannon. BOOM.',
    attractions: ['cannon'], props: ['cans'], decor: ['window', 'poster'],
    style: { wall: 0, floor: 0 }, palettes: PLAYROOM_TIMES,
  },
  {
    id: 'laundromat', name: 'Laundromat', attraction: 'Giant washing machine', target: 'the washing machine',
    blurb: 'Spin cycle. Comes out soggy and dizzy.',
    attractions: ['washer'], props: [], decor: ['sign', 'poster', 'shelf'],
    style: { wall: 1, floor: 1 }, palettes: deriveTimes(LAUNDROMAT_DAY),
  },
  {
    id: 'kitchen', name: 'Kitchen', attraction: 'Toaster + microwave', target: 'the toaster',
    blurb: 'Pop it to the ceiling, or cook it crispy.',
    attractions: ['toaster', 'microwave'], props: [], decor: ['window', 'poster', 'clock'],
    style: { wall: 2, floor: 1 }, palettes: deriveTimes(KITCHEN_DAY),
    curtains: ['#ffffff', '#e8584f', '#ffd23f'],
  },
  {
    id: 'garage', name: 'Garage', attraction: 'Hydraulic press', target: 'the hydraulic press',
    blurb: 'Pull the lever. Pancake.',
    attractions: ['press'], props: [], decor: ['pegboard', 'poster', 'tires'],
    style: { wall: 3, floor: 2 }, palettes: deriveTimes(GARAGE_DAY),
  },
  {
    id: 'training', name: 'Training Room', attraction: 'Practice stage', target: '',
    blurb: 'Nothing in the way. Hit readout on.',
    attractions: [], props: [], decor: ['label'], training: true,
    style: { wall: 4, floor: 3 }, palettes: deriveTimes(TRAINING_DAY),
  },
];

export const DEFAULT_ROOM: RoomId = 'playroom';

/** A saved / requested room id, or the default when it is unknown. */
export function normalizeRoomId(id: unknown): RoomId {
  return typeof id === 'string' && ROOMS.some((r) => r.id === id) ? (id as RoomId) : DEFAULT_ROOM;
}

export function roomDef(id: unknown): RoomDef {
  const n = normalizeRoomId(id);
  return ROOMS.find((r) => r.id === n)!;
}

/** Names the coach and the bubbles use for each attraction. */
export const ATTRACTION_NAMES: Record<AttractionId, string> = {
  cannon: 'the cannon', washer: 'the washing machine', toaster: 'the toaster', microwave: 'the microwave', press: 'the hydraulic press',
};
