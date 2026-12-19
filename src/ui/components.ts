/** Reusable chunky UI pieces: buttons, modals (confirm / prompt / sheet), toasts, error cards. */
import { errorMessage, h, nextFrame, type Child } from './dom';
import { icon, type IconName } from './icons';

export type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'sky' | 'mint' | 'pink';

export function button(opts: {
  label?: string;
  icon?: IconName;
  variant?: BtnVariant;
  size?: 'lg' | 'md' | 'icon';
  aria?: string;
  onClick?: (e: MouseEvent) => void;
  className?: string;
  testid?: string;
}): HTMLButtonElement {
  const cls = ['btn', `btn--${opts.variant ?? 'secondary'}`, opts.size ? `btn--${opts.size}` : '', opts.className ?? '']
    .filter(Boolean).join(' ');
  return h('button', {
    type: 'button',
    class: cls,
    'aria-label': opts.aria ?? (opts.label ? undefined : opts.icon),
    'data-testid': opts.testid,
    onClick: opts.onClick,
  },
  opts.icon ? icon(opts.icon, opts.size === 'lg' ? 30 : 24) : null,
  opts.label ? h('span', { class: 'btn__label' }, opts.label) : null);
}

// ---------------------------------------------------------------------------
// Modal layer
// ---------------------------------------------------------------------------

let layer: HTMLElement | null = null;
export function setModalLayer(el: HTMLElement) { layer = el; }

export interface ModalHandle { el: HTMLElement; close(): void }

export function openModal(content: HTMLElement, opts: { sheet?: boolean; onDismiss?: () => void; label?: string; className?: string } = {}): ModalHandle {
  const host = layer ?? document.body;
  const prevFocus = document.activeElement as HTMLElement | null;
  const backdrop = h('div', { class: 'modal-backdrop' });
  const box = h('div', {
    class: [opts.sheet ? 'modal modal--sheet' : 'modal', opts.className ?? ''].join(' ').trim(),
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': opts.label,
  }, content);
  const root = h('div', { class: opts.sheet ? 'modal-root modal-root--sheet' : 'modal-root' }, backdrop, box);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.classList.remove('is-open');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => root.remove(), 260);
    prevFocus?.focus?.();
  };
  const dismiss = () => { close(); opts.onDismiss?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(); };
  backdrop.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey);
  host.appendChild(root);
  nextFrame().then(() => {
    root.classList.add('is-open');
    const f = box.querySelector<HTMLElement>('[autofocus], input, .btn--primary, .btn--danger, button');
    f?.focus({ preventScroll: true });
  });
  return { el: box, close };
}

export function confirmDialog(opts: {
  title: string; body?: string; confirm: string; cancel?: string; danger?: boolean; art?: Child;
}): Promise<boolean> {
  return new Promise((resolve) => {
    let m: ModalHandle;
    const done = (v: boolean) => { m.close(); resolve(v); };
    const content = h('div', { class: 'dialog' },
      opts.art ? h('div', { class: 'dialog__art' }, opts.art) : null,
      h('h2', { class: 'dialog__title' }, opts.title),
      opts.body ? h('p', { class: 'dialog__body' }, opts.body) : null,
      h('div', { class: 'dialog__actions' },
        button({ label: opts.cancel ?? 'Never mind', variant: 'ghost', onClick: () => done(false), testid: 'dialog-cancel' }),
        button({ label: opts.confirm, variant: opts.danger ? 'danger' : 'primary', onClick: () => done(true), testid: 'dialog-confirm' }),
      ),
    );
    m = openModal(content, { onDismiss: () => resolve(false), label: opts.title });
  });
}

export function promptDialog(opts: { title: string; value: string; confirm: string; placeholder?: string; maxLength?: number }): Promise<string | null> {
  return new Promise((resolve) => {
    let m: ModalHandle;
    const input = h('input', {
      class: 'field',
      type: 'text',
      value: opts.value,
      maxlength: opts.maxLength ?? 24,
      placeholder: opts.placeholder,
      autocomplete: 'off',
      autocapitalize: 'words',
      enterkeyhint: 'done',
      spellcheck: 'false',
      'aria-label': opts.title,
      'data-testid': 'rename-input',
    });
    const done = (v: string | null) => { m.close(); resolve(v); };
    const form = h('form', { class: 'dialog', onSubmit: (e: Event) => { e.preventDefault(); done(input.value); } },
      h('h2', { class: 'dialog__title' }, opts.title),
      input,
      h('div', { class: 'dialog__actions' },
        button({ label: 'Cancel', variant: 'ghost', onClick: () => done(null) }),
        h('button', { type: 'submit', class: 'btn btn--primary', 'data-testid': 'rename-save' }, h('span', { class: 'btn__label' }, opts.confirm)),
      ),
    );
    m = openModal(form, { onDismiss: () => resolve(null), label: opts.title });
    setTimeout(() => { input.focus(); input.select(); }, 80);
  });
}

export const GRUDGE_EXAMPLES = [
  'Broke down mid-spin cycle',
  'Stubbed my toe. Twice.',
  'Refuses to connect to wifi',
  'Ate my last sock',
  'Beeps at 3 a.m. for no reason',
  'Burnt my toast. Again.',
];

/** A labelled "What did it do to you?" input (optional venting flavour). */
export function grudgeField(value: string): HTMLInputElement {
  return h('input', {
    class: 'field field--grudge',
    type: 'text',
    value,
    maxlength: 80,
    placeholder: GRUDGE_EXAMPLES[(Math.random() * GRUDGE_EXAMPLES.length) | 0],
    autocomplete: 'off',
    autocapitalize: 'sentences',
    enterkeyhint: 'done',
    spellcheck: 'true',
    'aria-label': 'What did it do to you? (optional)',
    'data-testid': 'grudge-input',
  });
}

/**
 * Name + grudge editor. Resolves the new values, or null when cancelled. With `eyes`, it also offers
 * "Move eyes", which saves the fields and resolves with eyes: true (the caller opens the eye editor).
 */
export function creatureDialog(opts: { name: string; grudge: string; eyes?: boolean }): Promise<{ name: string; grudge: string; eyes?: boolean } | null> {
  return new Promise((resolve) => {
    let m: ModalHandle;
    const nameInput = h('input', {
      class: 'field', type: 'text', value: opts.name, maxlength: 24, placeholder: 'e.g. Sir Wobbles',
      autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'next', spellcheck: 'false',
      'aria-label': 'Name', 'data-testid': 'rename-input',
    });
    const grudge = grudgeField(opts.grudge);
    const done = (v: { name: string; grudge: string } | null) => { m.close(); resolve(v); };
    const form = h('form', { class: 'dialog', onSubmit: (e: Event) => { e.preventDefault(); done({ name: nameInput.value, grudge: grudge.value }); } },
      h('h2', { class: 'dialog__title' }, 'Your critter'),
      h('label', { class: 'dialog__label' }, h('span', null, 'Name'), nameInput),
      h('label', { class: 'dialog__label' }, h('span', null, 'What did it do to you?', h('em', null, ' (optional)')), grudge),
      opts.eyes ? button({
        label: 'Move eyes', icon: 'eyes', variant: 'secondary', size: 'md', className: 'btn--block dialog__eyes', testid: 'edit-eyes',
        onClick: () => { m.close(); resolve({ name: nameInput.value, grudge: grudge.value, eyes: true }); },
      }) : null,
      h('div', { class: 'dialog__actions' },
        button({ label: 'Cancel', variant: 'ghost', onClick: () => done(null) }),
        h('button', { type: 'submit', class: 'btn btn--primary', 'data-testid': 'rename-save' }, h('span', { class: 'btn__label' }, 'Save')),
      ),
    );
    m = openModal(form, { onDismiss: () => resolve(null), label: 'Your critter' });
    setTimeout(() => { if (!form.contains(document.activeElement)) { nameInput.focus(); nameInput.select(); } }, 80);
  });
}

/** Bottom sheet with arbitrary content. Returns a close function. */
export function sheet(title: string, body: HTMLElement, onClose?: () => void): () => void {
  let m: ModalHandle;
  const close = () => { m.close(); onClose?.(); };
  const content = h('div', { class: 'sheet' },
    h('div', { class: 'sheet__grip', 'aria-hidden': 'true' }),
    h('div', { class: 'sheet__head' },
      h('h2', { class: 'sheet__title' }, title),
      button({ icon: 'close', size: 'icon', variant: 'ghost', aria: 'Close', onClick: close, testid: 'sheet-close' }),
    ),
    body,
  );
  m = openModal(content, { sheet: true, onDismiss: onClose, label: title });
  return () => m.close();
}

/** Small action menu (bottom sheet of big buttons). Resolves the chosen id or null. */
export function actionSheet(title: string, actions: { id: string; label: string; icon: IconName; danger?: boolean }[]): Promise<string | null> {
  return new Promise((resolve) => {
    let m: ModalHandle;
    const done = (v: string | null) => { m.close(); resolve(v); };
    const content = h('div', { class: 'sheet sheet--actions' },
      h('div', { class: 'sheet__grip', 'aria-hidden': 'true' }),
      h('h2', { class: 'sheet__title sheet__title--center' }, title),
      h('div', { class: 'action-list' },
        actions.map((a) => button({
          label: a.label, icon: a.icon, variant: a.danger ? 'danger' : 'secondary', className: 'btn--block',
          onClick: () => done(a.id), testid: `action-${a.id}`,
        })),
        button({ label: 'Close', variant: 'ghost', className: 'btn--block', onClick: () => done(null) }),
      ),
    );
    m = openModal(content, { sheet: true, onDismiss: () => resolve(null), label: title });
  });
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

let toastHost: HTMLElement | null = null;
export function setToastHost(el: HTMLElement) { toastHost = el; }

export function toast(message: string, kind: 'info' | 'error' | 'success' = 'info', ms = 2800): void {
  if (!toastHost) return;
  const ico: IconName = kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'sparkle';
  const t = h('div', { class: `toast toast--${kind}`, role: 'status' }, icon(ico, 22), h('span', null, message));
  toastHost.appendChild(t);
  nextFrame().then(() => t.classList.add('is-in'));
  setTimeout(() => {
    t.classList.remove('is-in');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

// ---------------------------------------------------------------------------
// Error card
// ---------------------------------------------------------------------------

export function errorCard(opts: {
  title: string;
  body: string;
  error?: unknown;
  actions?: HTMLElement[];
  art?: Child;
  testid?: string;
}): HTMLElement {
  const detail = opts.error !== undefined && opts.error !== null ? errorMessage(opts.error) : '';
  return h('div', { class: 'card error-card', role: 'alert', 'data-testid': opts.testid ?? 'error-card' },
    h('div', { class: 'error-card__art' }, opts.art ?? sadBlock()),
    h('h2', { class: 'error-card__title' }, opts.title),
    h('p', { class: 'error-card__body' }, opts.body),
    detail ? h('details', { class: 'error-card__detail' }, h('summary', null, 'Nerdy details'), h('code', null, detail)) : null,
    opts.actions?.length ? h('div', { class: 'error-card__actions' }, opts.actions) : null,
  );
}

/** A little sad voxel block with a sweat drop, drawn in SVG. */
export function sadBlock(): HTMLElement {
  return h('div', {
    class: 'art-sad',
    html: `<svg viewBox="0 0 96 96" width="88" height="88" aria-hidden="true">
      <ellipse cx="48" cy="86" rx="28" ry="5" fill="rgba(42,33,64,.15)"/>
      <path d="M22 36 L48 24 L74 36 L74 70 L48 82 L22 70 Z" fill="#ffb3cf" stroke="#2a2140" stroke-width="4" stroke-linejoin="round"/>
      <path d="M22 36 L48 48 L74 36" fill="none" stroke="#2a2140" stroke-width="4" stroke-linejoin="round"/>
      <path d="M48 48 L48 82" stroke="#2a2140" stroke-width="4"/>
      <path d="M22 36 L48 24 L74 36 L48 48 Z" fill="#ffd6e5" stroke="#2a2140" stroke-width="4" stroke-linejoin="round"/>
      <circle cx="29" cy="54" r="5" fill="#fff" stroke="#2a2140" stroke-width="3"/><circle cx="29" cy="56" r="2.2" fill="#2a2140"/>
      <circle cx="41" cy="59.5" r="5" fill="#fff" stroke="#2a2140" stroke-width="3"/><circle cx="41" cy="61.5" r="2.2" fill="#2a2140"/>
      <path d="M29 71 q5 -4 10 1" fill="none" stroke="#2a2140" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M64 50 L64 64" stroke="rgba(42,33,64,.18)" stroke-width="6" stroke-linecap="round"/>
      <path d="M80 26 q5 8 0 11 q-5 -3 0 -11 z" fill="#6ec6ff" stroke="#2a2140" stroke-width="2.6" stroke-linejoin="round"/>
    </svg>`,
  });
}
