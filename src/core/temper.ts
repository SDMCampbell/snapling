/**
 * Every creature has a temper, read from its own pixels: the same photo always gives the same
 * temper. It changes how fast it gets angry and fights back (avatar brain), what it says (UI
 * bubble) and how fast it talks (voice pace). Bean, the demo creature, is cheeky.
 * Shared by avatar/ and ui/ (pure, no imports beyond the contract types).
 */
import type { VoxelModel } from './contracts';

export type Temper = 'cheeky' | 'hothead' | 'drama' | 'smug';

export interface TemperInfo {
  id: Temper;
  label: string;
  /** One line for the reveal: what you're dealing with. */
  blurb: string;
  /** Brain: hits within the window that make it angry; first wind-up delay and cooldown (s); hurt flinch length (x). */
  angryHits: number;
  firstDelay: number;
  cooldown: [number, number];
  hurtScale: number;
  /** Voice: talking speed (x). */
  pace: number;
}

export const TEMPERS: Record<Temper, TemperInfo> = {
  cheeky: { id: 'cheeky', label: 'Cheeky', blurb: 'Talks back, fights back.', angryHits: 4, firstDelay: 1.2, cooldown: [4.5, 7], hurtScale: 1, pace: 1 },
  hothead: { id: 'hothead', label: 'Hothead', blurb: 'Two hits and it snaps. Watch for the wind-up.', angryHits: 2, firstDelay: 0.4, cooldown: [2.2, 3.4], hurtScale: 0.8, pace: 1.25 },
  drama: { id: 'drama', label: 'Drama queen', blurb: 'Every bop is a tragedy. Rarely fights back.', angryHits: 7, firstDelay: 2.2, cooldown: [7, 10], hurtScale: 1.5, pace: 0.82 },
  smug: { id: 'smug', label: 'Smug', blurb: 'Acts like nothing hurts. Prove it wrong.', angryHits: 5, firstDelay: 1, cooldown: [5, 7.5], hurtScale: 0.55, pace: 0.9 },
};

/** Lines each temper says instead of (most of) the shared mood lines. */
export const TEMPER_LINES: Record<Temper, Partial<Record<'hurt' | 'angry' | 'ko' | 'windup' | 'lunge', string[]>>> = {
  cheeky: {},
  hothead: {
    hurt: ['GRR!', 'Do that again. I dare you.', 'Oh, NOW you did it!'],
    angry: ["THAT'S IT!", 'You are SO dead!', 'Come here!!', 'Hold still so I can bop you!'],
    ko: ['Rematch... NOW...', 'This is not over...'],
    windup: ['RAAAGH!', 'You. Me. NOW.', 'Hold my juice!'],
    lunge: ['TAKE THAT!', 'Eat glass!'],
  },
  drama: {
    hurt: ['I am WOUNDED!', 'The pain! The PAIN!', 'Why would you DO this?!', 'Tell my story...', 'I see a light...'],
    angry: ['How DARE you!', 'I will never forgive this!'],
    ko: ['Goodbye, cruel room...', 'Remember me... fondly...', 'It is... finished...'],
    windup: ['You leave me no choice!', 'For my honour!'],
    lunge: ['Justice!', 'And... SCENE.'],
  },
  smug: {
    hurt: ['Was that a punch?', 'Tickles.', '*yawn*', 'Felt nothing.', 'Adorable.'],
    angry: ['Cute.', 'Try harder, champ.', 'Is that your best?'],
    ko: ['...lucky shot.', 'I let you win.', 'I was bored anyway.'],
    windup: ['Watch and learn.', 'Allow me.'],
    lunge: ['Too easy.', 'Called it.'],
  },
};

const ORDER: Temper[] = ['hothead', 'drama', 'smug', 'cheeky'];

/** The creature's temper: the demo is cheeky; a photo's comes from a hash of its pixels and colours. */
export function temperOf(model: Pick<VoxelModel, 'data' | 'palette' | 'meta'> | null | undefined): Temper {
  if (!model || model.meta?.source === 'demo') return 'cheeky';
  let h = 2166136261;
  const d = model.data;
  for (let i = 0; i < d.length; i += 3) { h ^= d[i]; h = Math.imul(h, 16777619); }
  for (const c of model.palette) { h ^= c & 0xffff; h = Math.imul(h, 16777619); h ^= c >>> 16; h = Math.imul(h, 16777619); }
  return ORDER[(h >>> 0) % ORDER.length];
}
