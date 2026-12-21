/**
 * Toolbox catalogue on the UI side: the fallback list (used until/unless the engine provides
 * `game.tools`), short per-tool copy, and the 1-9, 0 key order.
 */
import type { AvatarStatus, HitKind, ToolId, ToolInfo } from '../core/contracts';

export const FALLBACK_TOOLS: readonly ToolInfo[] = [
  { id: 'hand', name: 'Bare hands', blurb: 'Punch, slap, grab and throw', howTo: { mouse: 'Click to punch, drag to throw', touch: 'Tap to punch, hold to throw' } },
  { id: 'boxing', name: 'Boxing gloves', blurb: 'Big, bouncy haymakers', howTo: { mouse: 'Click to jab, swipe for a haymaker', touch: 'Tap to jab, swipe for a haymaker' } },
  { id: 'mallet', name: 'Mallet', blurb: 'Squash it flat', howTo: { mouse: 'Swing down onto it', touch: 'Swipe down onto it' } },
  { id: 'bat', name: 'Baseball bat', blurb: 'Knock it out of the park', howTo: { mouse: 'Swing sideways through it', touch: 'Swipe sideways through it' } },
  { id: 'pan', name: 'Frying pan', blurb: 'BONK. Classic.', howTo: { mouse: 'Click or swing to bonk', touch: 'Tap or swipe to bonk' } },
  { id: 'taser', name: 'Taser', blurb: 'Bzzzt! Worse when wet', howTo: { mouse: 'Hold the button on it to zap', touch: 'Hold on it to zap' } },
  { id: 'water', name: 'Spray bottle', blurb: 'Soak it. Then zap it.', howTo: { mouse: 'Hold to spray', touch: 'Hold to spray' } },
  { id: 'rag', name: 'Wet rag', blurb: 'Towel-snap sting', howTo: { mouse: 'Flick fast across it', touch: 'Flick fast across it' } },
  { id: 'feather', name: 'Feather', blurb: 'Tickle torture', howTo: { mouse: 'Wiggle over it', touch: 'Wiggle on it' } },
  { id: 'overkill', name: 'Overkill Fist', blurb: 'Every hit is the season finale', howTo: { mouse: 'Click for a dramatic haymaker', touch: 'Tap for a dramatic haymaker' } },
];

/** Tool card accent colours (match the style palette). */
export const TOOL_TINT: Record<ToolId, string> = {
  hand: 'var(--sun-l)', boxing: '#ffd3cc', mallet: '#ffe2b8', bat: '#f3e1c6', pan: '#dfe3ea',
  taser: '#fff3a6', water: '#cfeeff', rag: '#d8f6e8', feather: '#f1dcff', overkill: '#ffc9c2',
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
};
