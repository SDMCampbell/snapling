/**
 * Comfort settings. "Calmer hits": impact frames never flash (a short freeze with glowing line art and
 * streaks over the normal picture instead of the full-screen black / white frames). prefers-reduced-motion gets the
 * calm frames regardless (the engine checks it itself).
 */
import type { Game } from '../core/contracts';
import { prefs } from './platform';

const KEY = 'calmHits';
const listeners = new Set<(on: boolean) => void>();

export function calmHits(): boolean {
  return prefs.get(KEY) === '1';
}

/** Push the setting to the engine (call when the game boots). */
export function applyComfort(game: Game | null): void {
  try { game?.setImpactFrameLevel?.(calmHits() ? 'calm' : 'full'); } catch { /* older engine */ }
}

export function setCalmHits(on: boolean, game: Game | null): void {
  if (on) prefs.set(KEY, '1'); else prefs.remove(KEY);
  applyComfort(game);
  listeners.forEach((cb) => { try { cb(on); } catch (e) { console.error(e); } });
}

export function onCalmHits(cb: (on: boolean) => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
