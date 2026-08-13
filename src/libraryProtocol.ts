import type { MusicCatalog, MusicTrack, ScenePurpose, UsageContext } from "./domain";

export interface LibraryTrackItem {
  readonly track: MusicTrack;
  readonly previewUri: string;
}

export type ExtensionToLibraryMessage =
  | {
      readonly type: "library_state";
      readonly catalog: MusicCatalog;
      readonly items: readonly LibraryTrackItem[];
      readonly message: string;
    }
  | {
      readonly type: "append_tracks";
      readonly items: readonly LibraryTrackItem[];
      readonly message: string;
    }
  | {
      readonly type: "library_error";
      readonly message: string;
    };

export type LibraryToExtensionMessage =
  | { readonly type: "library_ready" }
  | { readonly type: "choose_files" }
  | { readonly type: "choose_folder" }
  | { readonly type: "save_catalog"; readonly catalog: MusicCatalog };

export const SCENE_PURPOSE_OPTIONS: readonly ScenePurpose[] = [
  "exploration",
  "social",
  "stealth",
  "chase",
  "combat",
  "reveal",
  "aftermath",
  "travel",
  "rest",
  "other"
];

export const USAGE_CONTEXT_OPTIONS: readonly UsageContext[] = [
  "private_session",
  "noncommercial_stream",
  "commercial_stream"
];
