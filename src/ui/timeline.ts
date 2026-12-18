/**
 * Version timeline viewer (Agile Loops). Reads /versions/timeline.json and shows how the game changed
 * round by round: turning points with their notes, every experiment (losers included, labelled),
 * a link to open each saved version (/versions/v<N>/), previous / next, direct pick, and one action
 * back to the live game (always the strongest version).
 *
 * Opened from the small "Versions" link on the home screen, or on load with ?timeline=<N>.
 */
import { button, sheet } from './components';
import { append, clear, h } from './dom';
import { icon } from './icons';

export interface TimelineEntry {
  version: number;
  cycle: number;
  title: string;
  direction: string;
  hypothesis: string | null;
  outcome: 'kept' | 'combined' | 'discarded';
  featured: boolean;
  note: string;
  path: string;
  date: string;
}
interface TimelineData { current_best: number; versions: TimelineEntry[] }

/** Timeline data lives next to the snapshots, always at the site root (snapshots use a relative base). */
const TIMELINE_URL = '/versions/timeline.json';

const OUTCOME_LABEL: Record<TimelineEntry['outcome'], string> = {
  kept: 'Kept',
  combined: 'Combined',
  discarded: 'Experiment, not kept',
};

const DIRECTION_LABEL: Record<string, string> = {
  baseline: 'Starting point',
  'core-interaction': 'Gameplay',
  'visual-style': 'Art',
  layout: 'Layout',
  navigation: 'Navigation',
  polish: 'Feel',
  content: 'Content',
  performance: 'Performance',
  onboarding: 'Onboarding',
};

const versionHref = (e: TimelineEntry) => '/' + e.path.replace(/^\/+/, '').replace(/index\.html$/, '');
const isLive = () => location.pathname === '/' || location.pathname === '/index.html';

let openNow = false;

export async function openTimeline(preselect?: number): Promise<void> {
  if (openNow) return;
  openNow = true;
  const body = h('div', { class: 'tl', 'data-testid': 'timeline' },
    h('div', { class: 'tl__loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Loading the timeline...'));
  const cleanup = () => { openNow = false; dropQuery(); };
  const closeSheet = sheet('Version timeline', body, cleanup);
  const close = () => { closeSheet(); cleanup(); };

  let data: TimelineData;
  try {
    const res = await fetch(TIMELINE_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json() as TimelineData;
    if (!Array.isArray(data.versions) || !data.versions.length) throw new Error('no versions yet');
  } catch (err) {
    clear(body);
    body.appendChild(h('p', { class: 'tl__empty', role: 'alert' }, `Couldn't load the timeline (${err instanceof Error ? err.message : err}).`));
    return;
  }
  render(body, data, preselect, close);
}

function dropQuery() {
  try {
    const u = new URL(location.href);
    if (!u.searchParams.has('timeline')) return;
    u.searchParams.delete('timeline');
    history.replaceState(history.state, '', u.pathname + (u.search ? u.search : '') + u.hash);
  } catch { /* ignore */ }
}

function render(body: HTMLElement, data: TimelineData, preselect: number | undefined, close: () => void) {
  const all = [...data.versions].sort((a, b) => a.version - b.version);
  const best = all.find((v) => v.version === data.current_best) ?? all[all.length - 1];
  const featuredCount = all.filter((v) => v.featured).length;
  let filter: 'all' | 'featured' = 'all';
  let sel = all.find((v) => v.version === preselect) ?? best;

  const list = () => (filter === 'featured' ? all.filter((v) => v.featured || v.version === sel.version) : all);

  // ---- Filter (segmented) ------------------------------------------------------
  const segBtn = (id: 'all' | 'featured', label: string, n: number) => h('button', {
    type: 'button', class: 'tl-seg__btn', 'aria-pressed': 'false', 'data-filter': id,
    onClick: () => { filter = id; draw(true); },
  }, label, h('span', { class: 'tl-seg__n' }, String(n)));
  const segAll = segBtn('all', 'Every version', all.length);
  const segFeat = segBtn('featured', 'Turning points', featuredCount);
  const seg = h('div', { class: 'tl-seg', role: 'group', 'aria-label': 'Show' }, segAll, segFeat);

  // ---- Track: one node per version, roving focus with arrow keys --------------
  const track = h('div', { class: 'tl-track', role: 'listbox', 'aria-label': 'Versions', 'aria-orientation': 'horizontal', 'data-testid': 'timeline-track' });
  track.addEventListener('keydown', (e) => {
    const vs = list();
    const i = vs.findIndex((v) => v.version === sel.version);
    let j = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = Math.min(vs.length - 1, i + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = vs.length - 1;
    else if (e.key === 'Enter') { location.href = versionHref(sel); return; }
    if (j < 0) return;
    e.preventDefault();
    select(vs[j], true);
  });

  // ---- Detail card ---------------------------------------------------------------
  const detail = h('div', { class: 'tl-detail card', 'aria-live': 'polite', 'data-testid': 'timeline-detail' });
  const prevBtn = button({ icon: 'back', size: 'icon', variant: 'secondary', aria: 'Previous version', className: 'btn--round', testid: 'timeline-prev', onClick: () => step(-1) });
  const nextBtn = button({ icon: 'fwd', size: 'icon', variant: 'secondary', aria: 'Next version', className: 'btn--round', testid: 'timeline-next', onClick: () => step(1) });
  const openLink = h('a', { class: 'btn btn--primary btn--md tl-open', 'data-testid': 'timeline-open' });
  const nav = h('div', { class: 'tl-nav' }, prevBtn, openLink, nextBtn);

  const backBest = h('a', {
    class: 'btn btn--sky btn--md btn--block tl-best', href: '/', 'data-testid': 'timeline-best',
    onClick: (e: Event) => { if (isLive()) { e.preventDefault(); close(); } },
  }, icon('play', 22), h('span', { class: 'btn__label' }, `Back to the live game (v${best.version})`));

  body.replaceChildren(
    h('p', { class: 'tl__intro' }, 'How Snapling changed, one experiment at a time. The live game is always the best version so far.'),
    seg, track, detail, nav, backBest,
  );

  function step(d: number) {
    const vs = list();
    const i = vs.findIndex((v) => v.version === sel.version);
    const j = i + d;
    if (j >= 0 && j < vs.length) select(vs[j], false);
  }

  function select(v: TimelineEntry, focusNode: boolean) {
    sel = v;
    draw(false);
    const node = track.querySelector<HTMLElement>(`[data-version="${v.version}"]`);
    node?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    if (focusNode) node?.focus({ preventScroll: true });
  }

  function draw(rebuildTrack: boolean) {
    segAll.setAttribute('aria-pressed', String(filter === 'all'));
    segFeat.setAttribute('aria-pressed', String(filter === 'featured'));
    if (rebuildTrack || !track.childElementCount || filter === 'featured') {
      clear(track);
      for (const v of list()) {
        const cls = ['tl-node', `tl-node--${v.outcome}`, v.featured ? 'is-featured' : '', v.version === best.version ? 'is-best' : ''].filter(Boolean).join(' ');
        track.appendChild(h('button', {
          type: 'button', class: cls, role: 'option', 'data-version': String(v.version), 'data-testid': 'timeline-node',
          'aria-label': `v${v.version}: ${v.title}. ${OUTCOME_LABEL[v.outcome]}${v.featured ? ', turning point' : ''}${v.version === best.version ? ', live now' : ''}`,
          onClick: () => select(v, false),
        },
        h('span', { class: 'tl-node__dot', 'aria-hidden': 'true' }, v.featured ? icon('star', 16) : v.outcome === 'discarded' ? icon('close', 14) : null),
        h('span', { class: 'tl-node__v' }, `v${v.version}`),
        v.version === best.version ? h('span', { class: 'tl-node__live' }, 'LIVE') : null));
      }
    }
    for (const n of track.querySelectorAll<HTMLElement>('.tl-node')) {
      const on = Number(n.dataset.version) === sel.version;
      n.setAttribute('aria-selected', String(on));
      n.tabIndex = on ? 0 : -1;
    }
    const vs = list();
    const i = vs.findIndex((v) => v.version === sel.version);
    prevBtn.disabled = i <= 0;
    nextBtn.disabled = i >= vs.length - 1;

    const v = sel;
    clear(detail);
    detail.classList.toggle('is-discarded', v.outcome === 'discarded');
    append(detail, [
      h('div', { class: 'tl-detail__meta' },
        h('span', { class: 'tl-detail__v' }, `v${v.version}`),
        h('span', { class: `tl-badge tl-badge--${v.outcome}` }, OUTCOME_LABEL[v.outcome]),
        v.featured ? h('span', { class: 'tl-badge tl-badge--featured' }, icon('star', 14), 'Turning point') : null,
        v.version === best.version ? h('span', { class: 'tl-badge tl-badge--best' }, 'Live now') : null,
      ),
      h('h3', { class: 'tl-detail__title' }, v.title),
      v.note ? h('p', { class: 'tl-detail__note' }, v.note) : null,
      v.hypothesis ? h('p', { class: 'tl-detail__hyp' }, h('strong', null, 'Tried: '), v.hypothesis) : null,
      h('p', { class: 'tl-detail__foot' },
        [DIRECTION_LABEL[v.direction] ?? v.direction, v.cycle ? `cycle ${v.cycle}` : null, v.date].filter(Boolean).join(' · ')),
    ]);
    openLink.setAttribute('href', versionHref(v));
    clear(openLink);
    openLink.append(icon('open', 22), h('span', { class: 'btn__label' }, `Play v${v.version}`));
    openLink.setAttribute('aria-label', `Open version ${v.version}: ${v.title}`);
  }

  draw(true);
  requestAnimationFrame(() => {
    const node = track.querySelector<HTMLElement>(`[data-version="${sel.version}"]`);
    node?.scrollIntoView({ block: 'nearest', inline: 'center' });
    node?.focus({ preventScroll: true });
  });
}

/** ?timeline=<N> on load opens the viewer with version N selected. */
export function timelineFromQuery(): number | null {
  try {
    const q = new URLSearchParams(location.search).get('timeline');
    if (q === null) return null;
    const n = parseInt(q, 10);
    return Number.isFinite(n) ? n : -1;
  } catch { return null; }
}
