/** Gallery bottom sheet: all critters; tap to switch, "..." to rename / move eyes / delete. */
import type { App } from '../app';
import { actionSheet, button, sheet } from '../components';
import { clear, h } from '../dom';
import { icon } from '../icons';
import { creatureCard } from './home';

export function openGallerySheet(app: App): void {
  const grid = h('div', { class: 'gallery-grid', role: 'list', 'data-testid': 'gallery-grid' });
  const note = h('p', { class: 'gallery-note' });
  let close: () => void = () => {};

  const render = () => {
    clear(grid);
    const entries = app.creatures.entries;
    for (const e of entries) {
      const more = h('button', {
        type: 'button', class: 'ccard__more', 'aria-label': `More for ${e.name}`, 'data-testid': 'card-more',
        onClick: async (ev: Event) => {
          ev.stopPropagation();
          const choice = await actionSheet(e.name, [
            { id: 'play', label: 'Play', icon: 'play' },
            { id: 'rename', label: 'Rename', icon: 'pencil' },
            { id: 'eyes', label: 'Move eyes', icon: 'eyes' },
            ...(e.demo ? [] : [{ id: 'delete', label: 'Delete', icon: 'trash' as const, danger: true }]),
          ]);
          if (choice === 'play') pick(e.id);
          else if (choice === 'rename') await app.renameCreature(e.id);
          else if (choice === 'eyes') await app.editEyes(e.id);
          else if (choice === 'delete') await app.deleteCreature(e.id);
        },
      }, icon('more', 22));
      grid.appendChild(h('div', { class: 'gallery-grid__item', role: 'listitem' },
        creatureCard(e, { active: e.id === app.creatures.activeId, onClick: () => pick(e.id), extra: more, testid: 'gallery-card' })));
    }
    note.textContent = app.creatures.persistent
      ? `${entries.length} critter${entries.length === 1 ? '' : 's'}, saved on this device`
      : "Private mode: new critters won't be saved after you leave";
  };

  const pick = (id: string) => {
    close();
    app.switchCreature(id);
    if (app.current !== 'play') app.go('play');
  };

  const body = h('div', { class: 'gallery' },
    grid,
    note,
    button({ label: 'Snap a new one', icon: 'camera', variant: 'primary', size: 'md', className: 'btn--block', onClick: () => { close(); app.go('capture'); }, testid: 'gallery-snap' }),
  );

  const unsub = app.creatures.onChange(render);
  render();
  close = sheet('Your critters', body, unsub);
  const origClose = close;
  close = () => { unsub(); origClose(); };
}
