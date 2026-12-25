/**
 * The toolbox: one file per tool (info + art + gestures + tuning), listed here in display order
 * (desktop number keys 1-9, then 0, stay on the first ten; the toolbox groups them by section).
 */
import type { ToolId, ToolInfo } from '../../core/contracts';
import { anvilTool } from './anvil';
import { batTool } from './bat';
import { blackholeTool } from './blackhole';
import { boxingTool } from './boxing';
import { expressTool } from './express';
import { bubbleTool } from './bubble';
import { featherTool } from './feather';
import { gravityTool } from './gravity';
import { handTool } from './hand';
import { malletTool } from './mallet';
import { overkillTool } from './overkill';
import { panTool } from './pan';
import { peelTool } from './peel';
import { slingshotTool } from './slingshot';
import { plungerTool } from './plunger';
import { ragTool } from './rag';
import { taserTool } from './taser';
import type { ToolDef } from './types';
import { waterTool } from './water';

export const TOOL_DEFS: readonly ToolDef[] = [
  handTool, boxingTool, malletTool, batTool, panTool, taserTool, waterTool, ragTool, featherTool, overkillTool,
  slingshotTool, plungerTool, anvilTool, blackholeTool, bubbleTool, peelTool, expressTool, gravityTool,
];

/** All tools, in display order. */
export const TOOLS: readonly ToolInfo[] = TOOL_DEFS.map((d) => d.info);

const BY_ID = new Map<ToolId, ToolDef>(TOOL_DEFS.map((d) => [d.info.id, d]));

export function isToolId(v: unknown): v is ToolId {
  return typeof v === 'string' && BY_ID.has(v as ToolId);
}

export function toolDef(id: ToolId): ToolDef {
  return BY_ID.get(id) ?? handTool;
}

/**
 * Draw a tool's icon (the same art as its cursor, without the glove) into the square
 * [0, sizePx] x [0, sizePx] of `ctx` at its current transform. Pass device pixels for a sharp
 * result (e.g. canvas.width). Unknown ids draw the hand.
 */
export function drawToolIcon(id: ToolId, ctx: CanvasRenderingContext2D, sizePx: number): void {
  if (!(sizePx > 0)) return;
  ctx.save();
  try {
    toolDef(id).drawIcon(ctx, sizePx);
  } finally {
    ctx.restore();
  }
}
