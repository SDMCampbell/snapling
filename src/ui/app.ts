/** Shared app context passed to every screen. */
import type { Creatures } from './creatures';
import type { World } from './world';

export type ScreenName = 'home' | 'capture' | 'making' | 'play';

export interface Screen {
  readonly el: HTMLElement;
  enter(params?: unknown): void;
  leave(): void;
  /** Hardware/browser back while this screen is active. Return true if handled. */
  back?(): boolean;
}

export interface App {
  readonly world: World;
  readonly creatures: Creatures;
  readonly current: ScreenName;
  go(name: ScreenName, params?: unknown): void;
  /** Make `id` the active creature and put it in the room. */
  switchCreature(id: string): Promise<void>;
  /** Run the photo -> creature pipeline on this image. */
  startMaking(photo: Blob): void;
  /** Open the OS picker. capture=true asks for the camera directly on phones. */
  pickPhoto(capture: boolean): void;
  openGallery(): void;
  renameCreature(id: string): Promise<void>;
  deleteCreature(id: string): Promise<boolean>;
  showEngineError(): void;
}
