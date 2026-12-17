/**
 * Creature gallery persistence: IndexedDB, no library.
 *
 * Record format (object store "creatures", keyPath "id"), version 1:
 *   {
 *     id, v: 1, createdAt, updatedAt,
 *     size: [x, y, z], voxelSize,
 *     palette: number[]              // 0xRRGGBB
 *     rle: Uint16Array               // [runLength, value, runLength, value, ...] over VoxelModel.data
 *     meta: VoxelModelMeta           // name, source, archetype, thumbnail, eyeHint ...
 *     portrait?: string              // PNG data URL of the voxel portrait used on gallery cards
 *   }
 * A 32^3 creature is ~32 KB raw; RLE typically brings it to 1-6 KB.
 * Falls back to an in-memory store when IndexedDB is unavailable (private mode, old WebViews).
 */
import type { VoxelModel } from '../core/contracts';

export interface CreatureRecord {
  id: string;
  v: 1;
  createdAt: number;
  updatedAt: number;
  size: [number, number, number];
  voxelSize: number;
  palette: number[];
  rle: Uint16Array;
  meta: VoxelModel['meta'];
  portrait?: string;
}

// ---------------------------------------------------------------------------
// Run-length encoding
// ---------------------------------------------------------------------------

export function rleEncode(data: Uint16Array): Uint16Array {
  const out: number[] = [];
  let i = 0;
  const n = data.length;
  while (i < n) {
    const v = data[i];
    let run = 1;
    while (i + run < n && data[i + run] === v && run < 0xffff) run++;
    out.push(run, v);
    i += run;
  }
  return Uint16Array.from(out);
}

export function rleDecode(rle: Uint16Array, length: number): Uint16Array {
  const out = new Uint16Array(length);
  let o = 0;
  for (let i = 0; i + 1 < rle.length; i += 2) {
    const run = rle[i], v = rle[i + 1];
    if (o + run > length) throw new Error('Corrupt creature data (overflow)');
    if (v !== 0) out.fill(v, o, o + run);
    o += run;
  }
  if (o !== length) throw new Error('Corrupt creature data (short)');
  return out;
}

export function modelToRecord(model: VoxelModel, id: string, portrait?: string): CreatureRecord {
  const now = Date.now();
  return {
    id,
    v: 1,
    createdAt: model.meta.createdAt || now,
    updatedAt: now,
    size: [model.size.x, model.size.y, model.size.z],
    voxelSize: model.voxelSize,
    palette: model.palette.slice(),
    rle: rleEncode(model.data),
    meta: { ...model.meta },
    portrait,
  };
}

export function recordToModel(r: CreatureRecord): VoxelModel {
  const [x, y, z] = r.size;
  // IndexedDB returns the typed array; guard against plain arrays from older/hand-made records.
  const rle = r.rle instanceof Uint16Array ? r.rle : Uint16Array.from(r.rle as ArrayLike<number>);
  return {
    size: { x, y, z },
    voxelSize: r.voxelSize,
    data: rleDecode(rle, x * y * z),
    palette: r.palette.slice(),
    meta: { ...r.meta },
  };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

const DB_NAME = 'snapling';
const STORE = 'creatures';

export interface CreatureStore {
  readonly persistent: boolean;
  list(): Promise<CreatureRecord[]>;
  get(id: string): Promise<CreatureRecord | undefined>;
  put(r: CreatureRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idbStore(db: IDBDatabase): CreatureStore {
  const tx = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);
  return {
    persistent: true,
    async list() {
      const all = await req(tx('readonly').getAll() as IDBRequest<CreatureRecord[]>);
      return all.sort((a, b) => b.createdAt - a.createdAt);
    },
    get: (id) => req(tx('readonly').get(id) as IDBRequest<CreatureRecord | undefined>),
    async put(r) {
      const t = db.transaction(STORE, 'readwrite');
      t.objectStore(STORE).put(r);
      await new Promise<void>((res, rej) => {
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error ?? new Error('Save aborted (storage full?)'));
      });
    },
    async delete(id) {
      const t = db.transaction(STORE, 'readwrite');
      t.objectStore(STORE).delete(id);
      await new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
    },
  };
}

function memoryStore(): CreatureStore {
  const m = new Map<string, CreatureRecord>();
  return {
    persistent: false,
    list: async () => [...m.values()].sort((a, b) => b.createdAt - a.createdAt),
    get: async (id) => m.get(id),
    put: async (r) => { m.set(r.id, r); },
    delete: async (id) => { m.delete(id); },
  };
}

export async function openCreatureStore(): Promise<CreatureStore> {
  try {
    const store = idbStore(await openDb());
    // Ask the browser not to evict the gallery under storage pressure (best effort).
    navigator.storage?.persist?.().catch(() => {});
    return store;
  } catch (err) {
    console.warn('[ui] gallery falls back to memory:', err);
    return memoryStore();
  }
}
