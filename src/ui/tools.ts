/**
 * Toolbox catalogue on the UI side: the fallback list (used until/unless the engine provides
 * `game.tools`), short per-tool copy, and the 1-9, 0 key order.
 */
import type { AvatarStatus, HitKind, ToolGroup, ToolId, ToolInfo } from '../core/contracts';

export const FALLBACK_TOOLS: readonly ToolInfo[] = [
  { id: 'hand', name: 'Bare hands', blurb: 'Punch, slap, grab and throw', howTo: { mouse: 'Click to punch, drag to throw', touch: 'Tap to punch, hold to throw' } },
  { id: 'boxing', name: 'Boxing gloves', blurb: 'Big, bouncy haymakers', howTo: { mouse: 'Click to jab, swipe for a haymaker', touch: 'Tap to jab, swipe for a haymaker' } },
  { id: 'mallet', name: 'Mallet', blurb: 'Squash it flat', howTo: { mouse: 'Swing down onto it', touch: 'Swipe down onto it' } },
  { id: 'bat', name: 'Baseball bat', blurb: 'Knock it out of the park', howTo: { mouse: 'Swing sideways through it', touch: 'Swipe sideways through it' } },
  { id: 'pan', name: 'Frying pan', blurb: 'BONK. Classic.', howTo: { mouse: 'Click or swing to bonk', touch: 'Tap or swipe to bonk' } },
  { id: 'taser', group: 'mess', name: 'Taser', blurb: 'Bzzzt! Worse when wet', howTo: { mouse: 'Hold the button on it to zap', touch: 'Hold on it to zap' } },
  { id: 'water', group: 'mess', name: 'Spray bottle', blurb: 'Soak it. Then zap it.', howTo: { mouse: 'Hold to spray', touch: 'Hold to spray' } },
  { id: 'rag', group: 'mess', name: 'Wet rag', blurb: 'Towel-snap sting', howTo: { mouse: 'Flick fast across it', touch: 'Flick fast across it' } },
  { id: 'feather', group: 'mess', name: 'Feather', blurb: 'Tickle torture', howTo: { mouse: 'Wiggle over it', touch: 'Wiggle on it' } },
  { id: 'overkill', group: 'over', name: 'Overkill Fist', blurb: 'Every hit is the season finale', howTo: { mouse: 'Click for a dramatic haymaker', touch: 'Tap for a dramatic haymaker' } },
  { id: 'slingshot', group: 'throw', name: 'Slingshot', blurb: 'Pull back, let fly', howTo: { mouse: 'Press, pull back and let go', touch: 'Press, pull back and let go' } },
  { id: 'plunger', group: 'throw', name: 'Bungee Plunger', blurb: 'Stick it, reel it, fling it', howTo: { mouse: 'Hold, move, let go', touch: 'Hold, move, let go' } },
  { id: 'anvil', group: 'over', name: 'Sky Anvil', blurb: 'Drop one from the sky', howTo: { mouse: 'Click to drop an anvil on it', touch: 'Tap to drop an anvil on it' } },
  { id: 'bubble', group: 'mess', name: 'Bubble Wand', blurb: 'Float it off, then pop it', howTo: { mouse: 'Hold to blow, click to pop', touch: 'Hold to blow, tap to pop' } },
  { id: 'peel', group: 'throw', name: 'Banana Peel', blurb: 'A trap: it slips on it', howTo: { mouse: 'Click the floor to lay one', touch: 'Tap the floor to lay one' } },
  { id: 'express', group: 'over', name: 'Doodle Express', blurb: 'Draw a track, get a train', howTo: { mouse: 'Drag a line through it', touch: 'Drag a line through it' } },
  { id: 'gravity', group: 'over', name: 'Gravity Switch', blurb: 'Down is now up', howTo: { mouse: 'Hold to charge, let go to flip', touch: 'Hold to charge, let go to flip' } },
  { id: 'blackhole', group: 'over', name: 'Pocket Black Hole', blurb: 'Swallows it, spits it out', howTo: { mouse: 'Click anywhere', touch: 'Tap anywhere' } },
];

/** Tool card accent colours (match the style palette). */
export const TOOL_TINT: Record<ToolId, string> = {
  hand: 'var(--sun-l)', boxing: '#ffd3cc', mallet: '#ffe2b8', bat: '#f3e1c6', pan: '#dfe3ea',
  taser: '#fff3a6', water: '#cfeeff', rag: '#d8f6e8', feather: '#f1dcff', overkill: '#ffc9c2', anvil: '#dfe4f0', slingshot: '#ffe0d6', plunger: '#ffe7a8', blackhole: '#e6d6ff', bubble: '#d8f3ff', peel: '#fff2b0', express: '#d5f3ec', gravity: '#ddd6ff',
};

/** Tick-based kinds: many small hits per second, coalesced in the HUD. */
export const TICK_KINDS: ReadonlySet<HitKind> = new Set(['zap', 'splash', 'tickle']);

export const STATUS_KEYS: readonly (keyof AvatarStatus)[] = ['wet', 'charged', 'flattened'];

export function lowerFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

/** Engine how-tos can be several gestures joined with " · ": split them for compact display. */
export function howParts(how: string): string[] {
  return how.split(/\s+[·•|]\s+/).map((x) => x.trim()).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1));
}

/** Card copy owned by the UI so every card fits without truncation (engine how-tos go in the help card). */
export const CARD_COPY: Record<ToolId, { blurb: string; mouse: string; touch: string }> = {
  hand: { blurb: 'Jabs, slaps & throws', mouse: 'Click to jab', touch: 'Tap to jab' },
  boxing: { blurb: 'Big bouncy haymakers', mouse: 'Click to punch', touch: 'Tap to punch' },
  mallet: { blurb: 'Squash it flat!', mouse: 'Click to slam', touch: 'Tap to slam' },
  bat: { blurb: 'Swing for the fences', mouse: 'Drag to swing', touch: 'Swipe to swing' },
  pan: { blurb: 'BONK. Classic.', mouse: 'Click to bonk', touch: 'Tap to bonk' },
  taser: { blurb: 'Bzzzt! Worse when wet', mouse: 'Hold to zap', touch: 'Hold to zap' },
  water: { blurb: 'Soak it, then zap it', mouse: 'Hold to spray', touch: 'Hold to spray' },
  rag: { blurb: 'Towel-snap sting', mouse: 'Flick to snap', touch: 'Flick to snap' },
  feather: { blurb: 'Tickles, no damage', mouse: 'Hold & wiggle', touch: 'Hold & wiggle' },
  overkill: { blurb: 'Every hit is a finale', mouse: 'Click to finish', touch: 'Tap to finish' },
  anvil: { blurb: 'Drop one from the sky', mouse: 'Click to drop', touch: 'Tap to drop' },
  slingshot: { blurb: 'Bank shots hit harder', mouse: 'Pull back & let go', touch: 'Pull back & let go' },
  plunger: { blurb: 'Stick it, reel it, fling it', mouse: 'Hold, move, let go', touch: 'Hold, move, let go' },
  blackhole: { blurb: 'Swallows it, spits it out', mouse: 'Click anywhere', touch: 'Tap anywhere' },
  bubble: { blurb: 'Float it off, then pop it', mouse: 'Hold to blow, click to pop', touch: 'Hold to blow, tap to pop' },
  peel: { blurb: 'A trap. Whoops!', mouse: 'Click the floor', touch: 'Tap the floor' },
  express: { blurb: 'Draw a track, get a train', mouse: 'Drag a line through it', touch: 'Drag a line through it' },
  gravity: { blurb: 'Down is now up', mouse: 'Hold, then let go', touch: 'Hold, then let go' },
};

/**
 * How to use each tool, as the coach says it ({name} = the creature's name), and the gesture glyph on the
 * ring that follows the creature ('tap' = a finger on touch, a fist with a mouse). The first-play coach's
 * first step and a tool's first equip on a device use these, so a player holding a slingshot isn't told
 * to tap to punch.
 */
export const TOOL_TEACH: Record<ToolId, { touch: string; mouse: string; glyph: 'tap' | 'swipe' | 'toss' | 'bolt' | 'drop' | 'sparkle' }> = {
  hand: { touch: 'Tap {name} to punch!', mouse: 'Click {name} to punch!', glyph: 'tap' },
  boxing: { touch: 'Tap {name} to punch!', mouse: 'Click {name} to punch!', glyph: 'tap' },
  mallet: { touch: 'Tap {name} to squash it flat!', mouse: 'Click {name} to squash it flat!', glyph: 'tap' },
  bat: { touch: 'Swipe through {name} to swing!', mouse: 'Drag through {name} to swing!', glyph: 'swipe' },
  pan: { touch: 'Tap {name} to bonk!', mouse: 'Click {name} to bonk!', glyph: 'tap' },
  taser: { touch: 'Hold on {name} to zap!', mouse: 'Hold the button on {name} to zap!', glyph: 'bolt' },
  water: { touch: 'Hold to spray {name}!', mouse: 'Hold the button to spray {name}!', glyph: 'drop' },
  rag: { touch: 'Flick fast across {name}!', mouse: 'Flick fast across {name}!', glyph: 'swipe' },
  feather: { touch: 'Hold on {name} and wiggle!', mouse: 'Hold the button and wiggle on {name}!', glyph: 'swipe' },
  overkill: { touch: 'Tap {name}. Brace yourself.', mouse: 'Click {name}. Brace yourself.', glyph: 'tap' },
  slingshot: { touch: 'Press anywhere, pull back, let go!', mouse: 'Press anywhere, pull back, let go!', glyph: 'toss' },
  plunger: { touch: 'Press anywhere: it sticks to {name}. Hold & drag!', mouse: 'Press anywhere: it sticks to {name}. Hold & drag!', glyph: 'toss' },
  anvil: { touch: 'Tap {name} to drop an anvil on it!', mouse: 'Click {name} to drop an anvil on it!', glyph: 'tap' },
  blackhole: { touch: 'Tap anywhere to open a black hole!', mouse: 'Click anywhere to open a black hole!', glyph: 'sparkle' },
  bubble: { touch: 'Hold near {name} to blow bubbles, then tap!', mouse: 'Hold near {name} to blow bubbles, then click!', glyph: 'drop' },
  peel: { touch: 'Tap the floor near {name} to lay a banana peel!', mouse: 'Click the floor near {name} to lay a banana peel!', glyph: 'toss' },
  express: { touch: 'Draw a line through {name}. A train is coming!', mouse: 'Drag a line through {name}. A train is coming!', glyph: 'swipe' },
  gravity: { touch: 'Hold anywhere to charge, then let go. Hold on to something!', mouse: 'Hold the button anywhere to charge, then let go!', glyph: 'sparkle' },
};

/** Toolbox sections, in order (a tool without a group counts as 'hit'). */
export const TOOL_GROUPS: readonly { id: ToolGroup; label: string }[] = [
  { id: 'hit', label: 'Punch & bonk' },
  { id: 'mess', label: 'Zap, soak & tease' },
  { id: 'throw', label: 'From afar' },
  { id: 'over', label: 'Way too much' },
];

export const groupOf = (t: ToolInfo): ToolGroup => t.group ?? 'hit';

/** The tools in toolbox order: by section, keeping each section's own order. */
export function groupedTools(tools: readonly ToolInfo[]): ToolInfo[] {
  return TOOL_GROUPS.flatMap((g) => tools.filter((t) => groupOf(t) === g.id));
}

/**
 * Desktop number keys 1-9, 0 stay on the original ten tools whatever else joins the toolbox
 * (muscle memory); every tool, new ones included, is also reachable with [ and ] (previous / next).
 */
export const KEY_TOOLS: readonly ToolId[] = ['hand', 'boxing', 'mallet', 'bat', 'pan', 'taser', 'water', 'rag', 'feather', 'overkill'];
export const keyFor = (id: ToolId): string | null => { const i = KEY_TOOLS.indexOf(id); return i < 0 ? null : String((i + 1) % 10); };
