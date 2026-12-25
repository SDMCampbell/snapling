/**
 * The toolbox: a chunky button in the play HUD (showing the equipped tool), a quick-swap chip for
 * the previous tool (long-press the button does the same) — on phones, where the tool belt holds every
 * tool, just a small toolbox bubble (tool details) — and the toolbox itself: a bottom sheet in
 * portrait, a side panel on landscape/desktop, whose lid flips open onto a grid of tool cards.
 *
 * While open, a scrim sits over the room so the hand can't hit anything, but the room keeps
 * animating behind it. Desktop: T toggles, 1-9 and 0 equip the original ten tools, [ and ] step through
 * every tool, Esc closes.
 *
 * Scaling to many tools: the sheet is split into sections (TOOL_GROUPS) of compact cards; the phone's
 * belt keeps thumb-sized buttons, runs the sections one after another with a thin divider between
 * them, scrolls sideways when they don't all fit (soft fades show which way there is more) and keeps
 * the equipped tool in view.
 */
import type { ToolId, ToolInfo } from '../core/contracts';
import { sfx } from '../audio';
import type { App } from './app';
import { isMouseDevice } from './beat';
import { clear, h, reducedMotion } from './dom';
import { icon } from './icons';
import { buzz, prefs } from './platform';
import { CARD_COPY, groupedTools, groupOf, howParts, keyFor, KEY_TOOLS, TOOL_GROUPS, TOOL_TINT } from './tools';
import { setToolIcon, toolIcon } from './toolart';

const LONG_PRESS_MS = 450;

export interface Toolbox {
  /** The HUD button + quick-swap chip (place in the play bottom bar). */
  readonly dock: HTMLElement;
  /** The overlay (scrim + panel); place it in the play screen. */
  readonly el: HTMLElement;
  /** "Taser equipped" tag that pops up at the bottom of the room. */
  readonly tag: HTMLElement;
  /** Phone portrait: a one-tap tool belt over the room's floor band (hidden elsewhere by CSS). */
  readonly belt: HTMLElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  toggle(): void;
  /** Swap to the previously used tool. */
  swap(): void;
  pick(id: ToolId): void;
  /** Start/stop listening to keys + world (play enter/leave). */
  attach(): void;
  detach(): void;
}

export function createToolbox(app: App): Toolbox {
  let isOpen = false;
  let last: ToolId | null = null;
  let current: ToolId = app.world.tool;
  let closeTimer = 0;
  let attached = false;
  let returnFocus: HTMLElement | null = null;

  const info = (id: ToolId): ToolInfo | undefined => app.world.tools.find((t) => t.id === id);
  const howTo = (t: ToolInfo) => (isMouseDevice() ? t.howTo.mouse : t.howTo.touch);

  // ---- HUD button ------------------------------------------------------------
  const btnIco = toolIcon(current, 34, 'toolbox-btn__tool');
  const keyHint = h('kbd', { class: 'toolbox-btn__key', 'aria-hidden': 'true' }, 'T');
  const btn = h('button', {
    type: 'button', class: 'toolbox-btn', 'data-testid': 'toolbox-btn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
  },
  h('span', { class: 'toolbox-btn__handle', 'aria-hidden': 'true' }),
  h('span', { class: 'toolbox-btn__window' }, btnIco),
  h('span', { class: 'toolbox-btn__label' }, 'Tools'),
  // phones, where the tool belt already holds every tool: a small bubble with a toolbox on it
  h('span', { class: 'toolbox-btn__ico', 'aria-hidden': 'true' }, icon('toolbox', 26)),
  keyHint);
  const lastIco = toolIcon('hand', 26);
  const lastChip = h('button', {
    type: 'button', class: 'tool-last', hidden: true, 'data-testid': 'tool-last',
    onClick: () => api.swap(),
  }, lastIco, h('span', { class: 'tool-last__swap', 'aria-hidden': 'true' }, icon('swap', 14)));
  const dock = h('div', { class: 'toolbox-dock' }, btn, lastChip);

  let pressTimer = 0;
  let longPressed = false;
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    longPressed = false;
    clearTimeout(pressTimer);
    if (!last) return;
    pressTimer = window.setTimeout(() => {
      longPressed = true;
      btn.classList.add('is-swapping');
      setTimeout(() => btn.classList.remove('is-swapping'), 350);
      api.swap();
    }, LONG_PRESS_MS);
  });
  const cancelPress = () => clearTimeout(pressTimer);
  btn.addEventListener('pointerup', cancelPress);
  btn.addEventListener('pointerleave', cancelPress);
  btn.addEventListener('pointercancel', cancelPress);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    if (longPressed) { longPressed = false; return; }
    api.toggle();
  });

  const renderDock = () => {
    const t = info(current);
    setToolIcon(btnIco, current, 34);
    btn.dataset.tool = current;
    btn.setAttribute('aria-label', `Toolbox. Equipped: ${t?.name ?? current}${last ? '. Long-press to swap back' : ''}`);
    btn.title = `Toolbox (T)${last ? ' · long-press to swap' : ''}`;
    if (last) {
      setToolIcon(lastIco, last, 26);
      lastChip.hidden = false;
      lastChip.setAttribute('aria-label', `Swap back to ${info(last)?.name ?? last}`);
      lastChip.title = `Swap back to ${info(last)?.name ?? last}`;
    } else lastChip.hidden = true;
  };

  // ---- Overlay ---------------------------------------------------------------
  const grid = h('div', { class: 'toolbox__grid' });
  const closeBtn = h('button', { type: 'button', class: 'btn btn--secondary btn--icon btn--round toolbox__close', 'aria-label': 'Close toolbox', 'data-testid': 'toolbox-close', onClick: () => api.close() }, icon('close', 24));
  const tray = h('div', { class: 'toolbox__tray' },
    h('header', { class: 'toolbox__head' },
      h('span', { class: 'toolbox__badge', 'aria-hidden': 'true' }, icon('toolbox', 26)),
      h('div', { class: 'toolbox__titles' },
        h('h2', { class: 'toolbox__title', id: 'toolbox-title' }, 'Toolbox'),
        h('p', { class: 'toolbox__sub' }, 'Pick your weapon of mass venting',
          h('span', { class: 'toolbox__keys' }, ' · ', h('kbd', null, '['), ' ', h('kbd', null, ']'), ' cycle tools'))),
      closeBtn),
    grid);
  const lid = h('div', { class: 'toolbox__lid', 'aria-hidden': 'true' }, h('span', { class: 'toolbox__lid-handle' }), h('span', { class: 'toolbox__lid-latch' }));
  const panel = h('div', { class: 'toolbox__panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'toolbox-title', 'data-testid': 'toolbox' }, tray, lid);
  const scrim = h('div', { class: 'toolbox__scrim', 'data-testid': 'toolbox-scrim', onClick: () => api.close() });
  const el = h('div', { class: 'toolbox', hidden: true }, scrim, panel);

  // ---- Tool belt (phone portrait): every tool one tap away, without covering the room -----
  const beltRow = h('div', { class: 'tool-belt__row' });
  const belt = h('nav', { class: 'tool-belt', 'aria-label': 'Quick tools', 'data-testid': 'tool-belt' }, beltRow);
  // Built once and updated in place, so keyboard focus stays on the button you just pressed.
  let beltKey = '';
  const updateFades = () => {
    const max = beltRow.scrollWidth - beltRow.clientWidth;
    belt.classList.toggle('is-more-left', max > 2 && beltRow.scrollLeft > 2);
    belt.classList.toggle('is-more-right', max > 2 && beltRow.scrollLeft < max - 2);
  };
  beltRow.addEventListener('scroll', updateFades, { passive: true });
  const renderBelt = () => {
    const tools = groupedTools(app.world.tools);
    const key = tools.map((t) => t.id).join(',');
    if (key !== beltKey) {
      beltKey = key;
      clear(beltRow);
      belt.style.setProperty('--n', String(tools.length));
      tools.forEach((t, i) => {
        if (i > 0 && groupOf(t) !== groupOf(tools[i - 1])) beltRow.appendChild(h('span', { class: 'tool-belt__sep', 'aria-hidden': 'true' }));
        beltRow.appendChild(h('button', {
          type: 'button', class: 'tool-belt__btn', 'aria-pressed': 'false', 'aria-label': t.name,
          title: t.name, 'data-testid': 'belt-tool', 'data-tool': t.id, style: `--tint:${TOOL_TINT[t.id] ?? 'var(--paper)'}`,
          onClick: () => { if (t.id !== current) { buzz([8, 30, 14]); app.world.setTool(t.id); } },
        }, toolIcon(t.id, 30)));
      });
    }
    for (const b of beltRow.querySelectorAll<HTMLElement>('.tool-belt__btn')) {
      const on = b.dataset.tool === current;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const sel = beltRow.querySelector<HTMLElement>('.is-on');
    if (sel && belt.isConnected && belt.offsetParent) {
      const r = beltRow.getBoundingClientRect(), b = sel.getBoundingClientRect();
      // keep the equipped tool clear of the edge fades (about a button's width of margin)
      const m = Math.min(r.width / 3, b.width * 1.2);
      if (b.left < r.left + m || b.right > r.right - m) beltRow.scrollBy({ left: b.left - r.left - (r.width - b.width) / 2, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    requestAnimationFrame(updateFades);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => updateFades()).observe(beltRow);

  const renderGrid = () => {
    clear(grid);
    const mouse = isMouseDevice();
    let i = 0;
    for (const g of TOOL_GROUPS) {
      const list = app.world.tools.filter((t) => groupOf(t) === g.id);
      if (!list.length) continue;
      const cards = h('div', { class: 'toolbox__cards', role: 'list' });
      grid.appendChild(h('section', { class: 'toolbox__group', 'aria-labelledby': `toolbox-g-${g.id}`, 'data-group': g.id },
        h('h3', { class: 'toolbox__group-title', id: `toolbox-g-${g.id}` }, g.label),
        cards));
      for (const t of list) cards.appendChild(card(t, i++, mouse));
    }
  };
  const card = (t: ToolInfo, i: number, mouse: boolean) => {
      const on = t.id === current;
      const parts = howParts(howTo(t));
      const copy = CARD_COPY[t.id];
      const verb = copy ? (mouse ? copy.mouse : copy.touch) : parts[0] ?? '';
      const key = keyFor(t.id);
      return h('button', {
        type: 'button', role: 'listitem', class: `tool-card${on ? ' is-on' : ''}`, 'aria-pressed': String(on),
        title: `${t.name}: ${t.blurb}\n${parts.join('\n')}`,
        'data-testid': 'tool-card', 'data-tool': t.id, style: `--tint:${TOOL_TINT[t.id] ?? 'var(--paper)'};--i:${i}`,
        onClick: () => api.pick(t.id),
      },
      h('span', { class: 'tool-card__art' }, toolIcon(t.id, 48)),
      mouse && key ? h('kbd', { class: 'tool-card__key', 'aria-label': `key ${key}` }, key) : null,
      on ? h('span', { class: 'tool-card__on' }, icon('check', 14), 'On') : null,
      h('span', { class: 'tool-card__name' }, t.name),
      h('span', { class: 'tool-card__blurb' }, copy?.blurb ?? t.blurb),
      h('span', { class: 'tool-card__how' }, verb));
  };

  const onKey = (e: KeyboardEvent) => {
    if (app.current !== 'play' || e.ctrlKey || e.metaKey || e.altKey) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.closest('input, textarea, [contenteditable]') || (tgt.closest('[role=dialog]') && !panel.contains(tgt)))) return;
    if (document.querySelector('.modal-root, .ko-host:not(:empty)') && !isOpen) return;
    if (e.key === 'Escape' && isOpen) { e.preventDefault(); api.close(); return; }
    if (e.key === 't' || e.key === 'T') { e.preventDefault(); api.toggle(); return; }
    if (/^[0-9]$/.test(e.key)) {
      const id = KEY_TOOLS[(Number(e.key) + 9) % 10];
      if (id && info(id)) { e.preventDefault(); api.pick(id); }
      return;
    }
    if (e.key === '[' || e.key === ']') {
      // step through every tool in toolbox order (wraps), new ones included
      const list = groupedTools(app.world.tools);
      const i = list.findIndex((t) => t.id === current);
      const t = list[(i + (e.key === ']' ? 1 : -1) + list.length) % list.length];
      if (t) { e.preventDefault(); if (isOpen) api.pick(t.id); else if (t.id !== current) { buzz(8); app.world.setTool(t.id); } }
      return;
    }
    if (isOpen && e.key === 'Tab') {
      // Keep focus in the panel.
      const items = [...panel.querySelectorAll<HTMLElement>('button')];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1]?.focus(); }
      else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0]?.focus(); }
    }
  };

  const tagIco = toolIcon('hand', 30);
  const tagText = h('span', { class: 'tool-tag__text' });
  const tag = h('div', { class: 'tool-tag', role: 'status', 'aria-live': 'polite', 'data-testid': 'tool-tag', hidden: true }, tagIco, tagText);
  let tagTimer = 0;
  let tagUnsub: (() => void) | null = null;
  const hideTag = () => {
    tagUnsub?.(); tagUnsub = null;
    clearTimeout(tagTimer);
    tag.classList.remove('is-in');
    tagTimer = window.setTimeout(() => { tag.hidden = true; }, 250);
  };
  /**
   * The equip tag. A tool's first equip on this device keeps it up longer (5 s) and takes it down as soon as the
   * tool lands a hit (the coach's gesture ring shows where); after that, the usual 2.6 s.
   */
  const showTag = (id: ToolId, text: string) => {
    // The help card (same spot) already shows the new tool's how-to.
    if (el.closest('.screen')?.querySelector('.controls-help:not([hidden])')) return;
    // The first-play coach's first step says how to use whatever is equipped (same spot): no second line.
    if (el.closest('.screen')?.querySelector('.coach:not([hidden])[data-step="punch"]')) return;
    setToolIcon(tagIco, id, 30);
    tagText.replaceChildren(...text.split('\n').map((line, i) => h(i ? 'span' : 'strong', null, line)));
    tag.hidden = false;
    tag.classList.remove('is-in');
    void tag.offsetWidth;
    tag.classList.add('is-in');
    clearTimeout(tagTimer);
    tagUnsub?.(); tagUnsub = null;
    const first = id !== 'hand' && !prefs.get(`tagSeen.${id}`);
    if (first) {
      prefs.set(`tagSeen.${id}`, '1');
      // once it has been tried, the tag has done its job (a beat later, so the hit itself is seen)
      tagUnsub = app.world.onHit((r) => { if (r.tool === id && r.kind !== 'smash') { tagUnsub?.(); tagUnsub = null; clearTimeout(tagTimer); tagTimer = window.setTimeout(hideTag, 700); } });
    }
    tagTimer = window.setTimeout(hideTag, first ? 5000 : 2600);
  };
  let lastToastFor: ToolId | null = null;
  const onTool = (id: ToolId) => {
    if (id === current) return;
    last = current;
    current = id;
    renderDock();
    renderBelt();
    if (isOpen) renderGrid();
    sfx.equip(id);
    btn.classList.remove('is-equip');
    void btn.offsetWidth;
    btn.classList.add('is-equip');
    if (app.current === 'play' && lastToastFor !== id) {
      lastToastFor = id;
      setTimeout(() => { if (lastToastFor === id) lastToastFor = null; }, 600);
      const t = info(id);
      if (t) showTag(id, `${t.name}${id === 'hand' ? ' — back to basics' : ' equipped'}\n${howParts(howTo(t))[0] ?? ''}`);
    }
  };
  let unsubTool: (() => void) | null = null;

  // ---- Cooldown (the Overkill Fist): the equipped tool's belt button and the toolbox window dim and
  // a sweep fills round them until it's ready again (the cursor shows the same sweep) ----------------
  let coolRaf = 0;
  let coolShown = 0;
  let coolEls: HTMLElement[] = [];
  const coolTick = () => {
    coolRaf = requestAnimationFrame(coolTick);
    const c = app.world.toolCooldown;
    if (Math.abs(c - coolShown) < 0.008 && (c > 0) === (coolShown > 0)) return;
    coolShown = c;
    const targets = c > 0 ? [btn, beltRow.querySelector<HTMLElement>(`.tool-belt__btn[data-tool="${current}"]`)].filter((e): e is HTMLElement => !!e) : [];
    for (const e of coolEls) if (!targets.includes(e)) { e.classList.remove('is-cooling'); e.style.removeProperty('--cool'); }
    for (const e of targets) { e.classList.add('is-cooling'); e.style.setProperty('--cool', c.toFixed(3)); }
    coolEls = targets;
  };

  const api: Toolbox = {
    dock,
    el,
    tag,
    belt,
    get isOpen() { return isOpen; },
    open() {
      if (isOpen) return;
      isOpen = true;
      clearTimeout(closeTimer);
      returnFocus = document.activeElement as HTMLElement | null;
      renderGrid();
      el.hidden = false;
      el.classList.remove('is-open', 'is-closing');
      void el.offsetWidth;
      el.classList.add('is-open');
      el.closest('.screen')?.classList.add('toolbox-open');
      btn.setAttribute('aria-expanded', 'true');
      sfx.stopToolLoops();
      sfx.toolbox(true);
      buzz(10);
      const sel = grid.querySelector<HTMLElement>('.tool-card.is-on') ?? grid.querySelector<HTMLElement>('.tool-card');
      setTimeout(() => { sel?.focus({ preventScroll: true }); sel?.scrollIntoView({ block: 'nearest' }); }, reducedMotion() ? 0 : 260);
    },
    close() {
      if (!isOpen) return;
      isOpen = false;
      el.classList.remove('is-open');
      el.classList.add('is-closing');
      el.closest('.screen')?.classList.remove('toolbox-open');
      btn.setAttribute('aria-expanded', 'false');
      sfx.toolbox(false);
      closeTimer = window.setTimeout(() => { el.hidden = true; el.classList.remove('is-closing'); }, reducedMotion() ? 0 : 240);
      if (returnFocus && panel.contains(document.activeElement)) btn.focus({ preventScroll: true });
      returnFocus = null;
    },
    toggle() { if (isOpen) api.close(); else api.open(); },
    swap() {
      if (!last) return;
      api.pick(last);
    },
    pick(id) {
      api.close();
      buzz([8, 30, 14]);
      if (id === current) return;
      app.world.setTool(id);
    },
    attach() {
      if (attached) return;
      attached = true;
      current = app.world.tool;
      renderDock();
      renderBelt();
      window.addEventListener('keydown', onKey);
      unsubTool = app.world.onTool(onTool);
      cancelAnimationFrame(coolRaf);
      coolRaf = requestAnimationFrame(coolTick);
    },
    detach() {
      if (!attached) return;
      attached = false;
      api.close();
      sfx.stopAllLoops();
      window.removeEventListener('keydown', onKey);
      unsubTool?.();
      unsubTool = null;
      tagUnsub?.(); tagUnsub = null;
      cancelAnimationFrame(coolRaf);
      for (const e of coolEls) { e.classList.remove('is-cooling'); e.style.removeProperty('--cool'); }
      coolEls = [];
      coolShown = 0;
    },
  };
  renderDock();
  return api;
}
