import { describe, expect, it } from 'vitest';
import { FALLBACK_TOOLS, groupedTools, keyFor, KEY_TOOLS, TOOL_GROUPS } from '../src/ui/tools';
import type { ToolInfo } from '../src/core/contracts';

describe('toolbox order', () => {
  it('groups tools by section, keeping each section in its own order', () => {
    const order = groupedTools(FALLBACK_TOOLS).map((t) => t.id);
    expect(order).toEqual(['hand', 'boxing', 'mallet', 'bat', 'pan', 'taser', 'water', 'rag', 'feather', 'bubble', 'slingshot', 'plunger', 'peel', 'overkill', 'anvil', 'express', 'gravity', 'blackhole']);
    const extra = [...FALLBACK_TOOLS, { id: 'x', name: 'X', group: 'throw', blurb: '', howTo: { mouse: '', touch: '' } } as unknown as ToolInfo];
    const ids = groupedTools(extra).map((t) => t.id as string);
    expect(ids.indexOf('x')).toBe(ids.indexOf('overkill') - 1); // 'throw' comes before 'over'
    expect(ids).toHaveLength(extra.length);
  });
  it('every section has a label', () => {
    expect(new Set(TOOL_GROUPS.map((g) => g.id)).size).toBe(TOOL_GROUPS.length);
  });
  it('number keys stay on the original ten tools', () => {
    expect(KEY_TOOLS).toHaveLength(10);
    expect(keyFor('hand')).toBe('1');
    expect(keyFor('overkill')).toBe('0');
    expect(keyFor('feather')).toBe('9');
  });
});
