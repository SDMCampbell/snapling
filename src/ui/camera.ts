/** Live camera via getUserMedia, with friendly failure reasons for the fallback UI. */

export type Facing = 'environment' | 'user';

export interface CameraFailure {
  reason: 'insecure' | 'unsupported' | 'denied' | 'no-camera' | 'busy' | 'unknown';
  message: string;
}

export function cameraSupport(): CameraFailure | null {
  if (!window.isSecureContext) {
    return { reason: 'insecure', message: 'The live camera needs a secure (https) connection. You can still take or pick a photo below.' };
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return { reason: 'unsupported', message: "This browser can't show a live camera here. You can still take or pick a photo below." };
  }
  return null;
}

export function describeCameraError(err: unknown): CameraFailure {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return { reason: 'denied', message: 'Camera access was blocked. Allow it in your browser settings, or take a photo below.' };
    case 'NotFoundError':
    case 'OverconstrainedError':
      return { reason: 'no-camera', message: "We couldn't find a camera. You can pick a photo instead." };
    case 'NotReadableError':
    case 'AbortError':
      return { reason: 'busy', message: 'Another app is using the camera. Close it, or take a photo below.' };
    default:
      return { reason: 'unknown', message: "The camera didn't wake up. You can still take or pick a photo below." };
  }
}

export async function openCamera(facing: Facing, timeoutMs = 10000): Promise<MediaStream> {
  const constraints: MediaStreamConstraints = {
    audio: false,
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1280 } },
  };
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new DOMException('Camera timed out', 'AbortError')), timeoutMs);
  });
  try {
    return await Promise.race([navigator.mediaDevices.getUserMedia(constraints), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

export async function countCameras(): Promise<number> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput').length;
  } catch { return 1; }
}

/** Grab the current video frame as a JPEG blob (mirrored for the selfie camera, matching the preview). */
export async function snapFrame(video: HTMLVideoElement, mirror: boolean, maxSide = 1280): Promise<Blob> {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) throw new Error('Camera is not ready yet');
  const k = Math.min(1, maxSide / Math.max(vw, vh));
  const w = Math.round(vw * k), hgt = Math.round(vh * k);
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  const ctx = c.getContext('2d')!;
  if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(video, 0, 0, w, hgt);
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not capture photo'))), 'image/jpeg', 0.92));
}
