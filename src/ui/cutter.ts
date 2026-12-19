/**
 * The cut-out model as the UI sees it: warm it up when the player heads for a photo (camera screen
 * or photo picker, never on the home screen by itself), and remember whether they chose the sharp
 * cutter (prefs 'sharpCutter'; it is only used while it is still downloaded, see capture/models.ts).
 */
import { prefs } from './platform';

const SHARP_PREF = 'sharpCutter';

export const sharpCutterChosen = (): boolean => prefs.get(SHARP_PREF) === '1';
export const chooseSharpCutter = (): void => prefs.set(SHARP_PREF, '1');

let queued = false;

/**
 * Start downloading + starting the cutter in its worker, off the critical path: after the screen
 * has painted (idle callback), at most once (capture/index.ts dedupes per worker). Skipped when the
 * browser asks to save data; the photo then downloads it as before.
 */
export function warmCutter(): void {
  if (queued) return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  queued = true;
  const go = () => {
    queued = false;
    import('../capture')
      .then((cap) => cap.warmUpCapture?.({ sharp: sharpCutterChosen() }))
      .catch((e) => console.info('[ui] cutter warm-up skipped:', e));
  };
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(go, { timeout: 600 });
  else setTimeout(go, 200);
}
