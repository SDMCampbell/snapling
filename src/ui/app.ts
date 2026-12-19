/** Shared app context passed to every screen. */
import type { VoxelModel } from '../core/contracts';
import type { Creatures } from './creatures';
import type { StageLayout } from './stagebox';
import type { World } from './world';

export type ScreenName = 'home' | 'capture' | 'making' | 'play';

export interface Screen {
  readonly el: HTMLElement;
  enter(params?: unknown): void;
  leave(): void;
  /** Hardware/browser back while this screen is active. Return true if handled. */
  back?(): boolean;
  /** Part of the viewport the room may use while this screen is active (default: full bleed). */
  stage?(): StageLayout | null;
  /** Elements whose size changes should re-run stage(). */
  readonly stageWatch?: readonly Element[];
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
  /** Open the eye editor for `id`; saves the choice and respawns the live creature. Resolves the updated model, or null if nothing changed. */
  editEyes(id: string): Promise<VoxelModel | null>;
  deleteCreature(id: string): Promise<boolean>;
  showEngineError(): void;
  /** Re-fit the room area to the active screen's HUD (call after the HUD changes size). */
  layoutStage(): void;
  /** The room's current box in viewport px. */
  readonly stageBox: { top: number; right: number; bottom: number; left: number };
}
