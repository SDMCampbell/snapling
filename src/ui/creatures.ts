/**
 * The player's creature collection: Bean (the built-in demo, always present) + saved photo creatures.
 * Keeps a small in-memory index for fast rendering; models are decoded on demand.
 */
import type { EyeHint, VoxelModel, VoxelModelMeta } from '../core/contracts';
import { createDemoModel } from '../voxel/demo';
import { uid } from './dom';
import { flattenModel } from './flatten';
import { prefs } from './platform';
import { portraitDataUrl } from './portrait';
import { modelToRecord, openCreatureStore, recordToModel, type CreatureStore } from './storage';

export const BEAN_ID = 'bean';

export interface CreatureEntry {
  id: string;
  name: string;
  portrait: string;
  createdAt: number;
  demo: boolean;
  /** "What did it do to you?" (optional venting flavour). */
  grudge: string;
}

export interface Creatures {
  readonly persistent: boolean;
  readonly entries: readonly CreatureEntry[];
  readonly activeId: string;
  readonly active: CreatureEntry;
  load(): Promise<void>;
  model(id: string): Promise<VoxelModel>;
  add(model: VoxelModel): Promise<CreatureEntry>;
  rename(id: string, name: string): Promise<void>;
  /** Set or clear the grudge text. */
  setGrudge(id: string, grudge: string): Promise<void>;
  /**
   * Where the eyes go: a placement the player chose, or null for the automatic one. Saves it (Bean's in
   * prefs, photo creatures in IndexedDB), refreshes the portrait, and resolves the updated model.
   */
  setEyes(id: string, eyes: EyeHint | null): Promise<VoxelModel>;
  remove(id: string): Promise<void>;
  setActive(id: string): void;
  onChange(cb: () => void): () => void;
}

const NAMES = [
  'Pip', 'Mochi', 'Biscuit', 'Noodle', 'Pickle', 'Bloop', 'Waffles', 'Tofu', 'Gizmo', 'Sprout',
  'Nugget', 'Bubbles', 'Pudding', 'Zuzu', 'Dumpling', 'Chonk', 'Sprocket', 'Jellybean', 'Muffin', 'Boop',
];
const GENERIC = /^(|creature|untitled|unnamed|photo|image|thing|object|subject)$/i;

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 24);
}

export function cleanGrudge(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 80);
}

/**
 * Meta with the eyes the player chose (null = back to the automatic placement). The placement the
 * creature was born with is kept in eyeHintAuto (null when it had none) so "Auto" can restore it.
 */
export function withEyes(meta: VoxelModelMeta, eyes: EyeHint | null): VoxelModelMeta {
  const m = { ...meta };
  const born = m.eyeHintAuto !== undefined ? m.eyeHintAuto : (m.eyeHint ?? null);
  m.eyeHintAuto = born;
  if (eyes) m.eyeHint = eyes;
  else if (born) m.eyeHint = born;
  else delete m.eyeHint;
  return m;
}

/** Bean's eyes if the player moved them (prefs 'beanEyes'), else null. */
function beanEyes(): EyeHint | null {
  try {
    const raw = prefs.get('beanEyes');
    if (!raw) return null;
    const e = JSON.parse(raw) as EyeHint;
    const ok = (v: unknown): v is { x: number; y: number } => !!v && Number.isFinite((v as { x: number }).x) && Number.isFinite((v as { y: number }).y);
    if (!ok(e?.left) || !ok(e?.right)) return null;
    return { left: { x: e.left.x, y: e.left.y, z: 0 }, right: { x: e.right.x, y: e.right.y, z: 0 }, ...(Number.isFinite(e.radius) ? { radius: e.radius } : {}) };
  } catch { return null; }
}

export async function createCreatures(): Promise<Creatures> {
  const store: CreatureStore = await openCreatureStore();
  let saved: CreatureEntry[] = [];
  let beanPortrait = '';
  let activeId = prefs.get('active') ?? BEAN_ID;
  const cbs = new Set<() => void>();
  const emit = () => cbs.forEach((cb) => cb());

  const beanModel = () => {
    const m = createDemoModel();
    const n = prefs.get('beanName');
    if (n) m.meta.name = n;
    const g = prefs.get('beanGrudge');
    if (g) m.meta.grudge = g;
    const eyes = beanEyes();
    if (eyes) { m.meta.eyeHintAuto = m.meta.eyeHint ?? null; m.meta.eyeHint = eyes; }
    return m;
  };
  const bean = (): CreatureEntry => {
    if (!beanPortrait) beanPortrait = portraitDataUrl(beanModel(), 192);
    return { id: BEAN_ID, name: prefs.get('beanName') || 'Bean', portrait: beanPortrait, createdAt: 0, demo: true, grudge: prefs.get('beanGrudge') ?? '' };
  };
  const all = () => [bean(), ...saved];

  return {
    get persistent() { return store.persistent; },
    get entries() { return all(); },
    get activeId() { return activeId; },
    get active() { return all().find((e) => e.id === activeId) ?? bean(); },
    async load() {
      try {
        const recs = await store.list();
        // One-time 2D migration of creatures saved by the 3D version: flatten + fresh flat portrait.
        for (const r of recs) {
          if (r.size[2] <= 1) continue;
          try {
            const m = flattenModel(recordToModel(r));
            const next = modelToRecord(m, r.id, portraitDataUrl(m, 192));
            next.createdAt = r.createdAt;
            Object.assign(r, next);
            await store.put(r);
          } catch (err) { console.warn('[ui] 2D migration failed for', r.id, err); }
        }
        saved = recs.map((r) => ({
          id: r.id,
          name: r.meta.name,
          portrait: r.portrait || r.meta.thumbnail || '',
          createdAt: r.createdAt,
          demo: false,
          grudge: r.meta.grudge ?? '',
        }));
      } catch (err) {
        console.warn('[ui] gallery load failed:', err);
        saved = [];
      }
      if (!all().some((e) => e.id === activeId)) activeId = BEAN_ID;
      emit();
    },
    async model(id) {
      if (id === BEAN_ID) return beanModel();
      const r = await store.get(id);
      if (!r) throw new Error('That creature has wandered off (not found).');
      return flattenModel(recordToModel(r));
    },
    async add(model) {
      if (GENERIC.test(model.meta.name ?? '')) model.meta.name = NAMES[(Math.random() * NAMES.length) | 0];
      model.meta.name = cleanName(model.meta.name);
      if (model.meta.grudge) model.meta.grudge = cleanGrudge(model.meta.grudge);
      const id = uid();
      model = flattenModel(model);
      const portrait = portraitDataUrl(model, 192);
      const rec = modelToRecord(model, id, portrait);
      const entry: CreatureEntry = { id, name: model.meta.name, portrait: portrait || model.meta.thumbnail || '', createdAt: rec.createdAt, demo: false, grudge: model.meta.grudge ?? '' };
      try {
        await store.put(rec);
      } catch (err) {
        // Keep the creature for this session even if storage is full.
        console.warn('[ui] could not save creature:', err);
      }
      saved = [entry, ...saved.filter((e) => e.id !== id)];
      emit();
      return entry;
    },
    async rename(id, name) {
      const n = cleanName(name);
      if (!n) return;
      if (id === BEAN_ID) prefs.set('beanName', n);
      else {
        const r = await store.get(id);
        if (r) {
          r.meta = { ...r.meta, name: n };
          r.updatedAt = Date.now();
          await store.put(r);
        }
        saved = saved.map((e) => (e.id === id ? { ...e, name: n } : e));
      }
      emit();
    },
    async setGrudge(id, grudge) {
      const g = cleanGrudge(grudge);
      if (id === BEAN_ID) {
        if (g) prefs.set('beanGrudge', g); else prefs.remove('beanGrudge');
      } else {
        const r = await store.get(id);
        if (r) {
          r.meta = { ...r.meta, grudge: g || undefined };
          r.updatedAt = Date.now();
          await store.put(r);
        }
        saved = saved.map((e) => (e.id === id ? { ...e, grudge: g } : e));
      }
      emit();
    },
    async setEyes(id, eyes) {
      if (id === BEAN_ID) {
        if (eyes) prefs.set('beanEyes', JSON.stringify(eyes)); else prefs.remove('beanEyes');
        const m = beanModel();
        beanPortrait = portraitDataUrl(m, 192);
        emit();
        return m;
      }
      const r = await store.get(id);
      if (!r) throw new Error('That creature has wandered off (not found).');
      r.meta = withEyes(r.meta, eyes);
      const model = flattenModel(recordToModel(r));
      const portrait = portraitDataUrl(model, 192);
      if (portrait) r.portrait = portrait;
      r.updatedAt = Date.now();
      await store.put(r);
      saved = saved.map((e) => (e.id === id ? { ...e, portrait: portrait || e.portrait } : e));
      emit();
      return model;
    },
    async remove(id) {
      if (id === BEAN_ID) return;
      await store.delete(id);
      saved = saved.filter((e) => e.id !== id);
      if (activeId === id) { activeId = BEAN_ID; prefs.set('active', BEAN_ID); }
      emit();
    },
    setActive(id) {
      activeId = id;
      prefs.set('active', id);
      emit();
    },
    onChange(cb) { cbs.add(cb); return () => cbs.delete(cb); },
  };
}
