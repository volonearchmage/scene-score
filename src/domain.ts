export const SCHEMA_VERSION = 1 as const;

export type UsageContext =
  | "private_session"
  | "noncommercial_stream"
  | "commercial_stream";

export type TrackRole = "music" | "ambience" | "stinger";

export type ScenePurpose =
  | "exploration"
  | "social"
  | "stealth"
  | "chase"
  | "combat"
  | "reveal"
  | "aftermath"
  | "travel"
  | "rest"
  | "other";

export interface PartyMember {
  readonly name: string;
  readonly role: string;
  readonly traits: readonly string[];
  readonly relationships: readonly string[];
}

export interface MusicPolicy {
  readonly minMusicHoldSeconds: number;
  readonly meaningfulTensionDelta: number;
  readonly dialogueVolumeCeiling: number;
  readonly allowSilence: boolean;
  readonly avoidVocalsDuringDialogue: boolean;
  readonly preferredStyles: readonly string[];
  readonly avoidedStyles: readonly string[];
}

export interface CampaignProfile {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly campaignName: string;
  readonly gameSystem: string;
  readonly usageContext: UsageContext;
  readonly partyGoal: string;
  readonly storyBackground: string;
  readonly currentArc: string;
  readonly toneKeywords: readonly string[];
  readonly contentBoundaries: readonly string[];
  readonly members: readonly PartyMember[];
  readonly musicPolicy: MusicPolicy;
}

export interface TrackLicense {
  readonly source: string;
  readonly allowedUses: readonly UsageContext[];
  readonly attributionRequired: boolean;
  readonly attributionText: string | null;
}

export interface MusicTrack {
  readonly id: string;
  readonly title: string;
  readonly file: string;
  readonly role: TrackRole;
  readonly moods: readonly string[];
  readonly locations: readonly string[];
  readonly purposes: readonly ScenePurpose[];
  readonly styles: readonly string[];
  readonly energy: number;
  readonly tension: number;
  readonly vocals: boolean;
  readonly loop: boolean;
  readonly notes: string;
  readonly license: TrackLicense;
}

export interface MusicCatalog {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly tracks: readonly MusicTrack[];
}

export type ScenePace = "still" | "slow" | "steady" | "fast";
export type DialoguePriority = "low" | "medium" | "high";
export type TransitionKind = "keep" | "crossfade" | "layer" | "silence";

export interface SceneAnalysis {
  readonly location: string;
  readonly mood: string;
  readonly purpose: ScenePurpose;
  readonly tension: number;
  readonly pace: ScenePace;
  readonly dialoguePriority: DialoguePriority;
}

export interface SoundtrackDecision {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly scene: SceneAnalysis;
  readonly transition: TransitionKind;
  readonly musicTrackId: string | null;
  readonly ambienceTrackIds: readonly string[];
  readonly stingerTrackId: string | null;
  readonly fadeSeconds: number;
  readonly musicVolume: number;
  readonly ambienceVolume: number;
  readonly stingerVolume: number;
  readonly reason: string;
}

export interface PlaybackState {
  readonly musicTrackId: string | null;
  readonly ambienceTrackIds: readonly string[];
  readonly musicStartedAtEpochMs: number | null;
  readonly lastTension: number | null;
  readonly lastSceneSummary: string | null;
}

export interface ModelIdentity {
  readonly id: string;
  readonly family: string;
  readonly name: string;
  readonly vendor: string;
}

export interface DecisionEnvelope {
  readonly decision: SoundtrackDecision;
  readonly model: ModelIdentity;
  readonly narrative: string;
}

export type PlaybackCommand =
  | {
      readonly type: "crossfade_music";
      readonly fromTrackId: string | null;
      readonly toTrackId: string;
      readonly fadeSeconds: number;
      readonly targetVolume: number;
    }
  | {
      readonly type: "stop_music";
      readonly trackId: string;
      readonly fadeSeconds: number;
    }
  | {
      readonly type: "set_music_volume";
      readonly trackId: string;
      readonly targetVolume: number;
    }
  | {
      readonly type: "start_ambience";
      readonly trackId: string;
      readonly fadeSeconds: number;
      readonly targetVolume: number;
    }
  | {
      readonly type: "stop_ambience";
      readonly trackId: string;
      readonly fadeSeconds: number;
    }
  | {
      readonly type: "set_ambience_volume";
      readonly trackId: string;
      readonly targetVolume: number;
    }
  | {
      readonly type: "play_stinger";
      readonly trackId: string;
      readonly targetVolume: number;
    };

export interface TrackResource {
  readonly id: string;
  readonly title: string;
  readonly role: TrackRole;
  readonly loop: boolean;
  readonly uri: string;
}

export interface PlayingTrackState {
  readonly trackId: string;
  readonly role: "music" | "ambience";
  readonly volume: number;
  readonly paused: boolean;
  readonly locked: boolean;
  readonly startedAtEpochMs: number;
}

export interface MixerSnapshot {
  readonly revision: number;
  readonly music: PlayingTrackState | null;
  readonly ambience: readonly PlayingTrackState[];
  readonly masterVolume: number;
  readonly lastStingerTrackId: string | null;
}

export interface SoundtrackSuggestion {
  readonly analysisRequestId: string;
  readonly suggestionId: string;
  readonly baseRevision: number;
  readonly options: readonly DecisionEnvelope[];
}

export interface PresentSuggestionMessage {
  readonly type: "present_suggestion";
  readonly suggestion: SoundtrackSuggestion;
  readonly resources: readonly TrackResource[];
}

export interface ApplyDecisionMessage {
  readonly type: "apply_decision";
  readonly playbackRequestId: string;
  readonly suggestionId: string;
  readonly baseRevision: number;
  readonly envelope: DecisionEnvelope;
  readonly commands: readonly PlaybackCommand[];
  readonly resources: readonly TrackResource[];
}

export interface PlayerStatusMessage {
  readonly type: "set_status";
  readonly status: "idle" | "analyzing" | "ready" | "error";
  readonly text: string;
}

export interface StopAllMessage {
  readonly type: "emergency_stop";
}

export type ExtensionToPlayerMessage =
  | PresentSuggestionMessage
  | ApplyDecisionMessage
  | PlayerStatusMessage
  | StopAllMessage
  | {
      readonly type: "suggestion_expired";
      readonly suggestionId: string;
    };

export type PlayerToExtensionMessage =
  | {
      readonly type: "player_ready";
    }
  | {
      readonly type: "apply_suggestion";
      readonly suggestionId: string;
      readonly optionIndex: number;
      readonly baseRevision: number;
    }
  | {
      readonly type: "dismiss_suggestion";
      readonly suggestionId: string;
    }
  | {
      readonly type: "mixer_snapshot";
      readonly cause: "manual" | "emergency_stop";
      readonly snapshot: MixerSnapshot;
    }
  | {
      readonly type: "playback_applied";
      readonly playbackRequestId: string;
      readonly snapshot: MixerSnapshot;
    }
  | {
      readonly type: "playback_failed";
      readonly playbackRequestId: string;
      readonly message: string;
      readonly snapshot: MixerSnapshot;
    };

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export const EMPTY_PLAYBACK_STATE: PlaybackState = {
  musicTrackId: null,
  ambienceTrackIds: [],
  musicStartedAtEpochMs: null,
  lastTension: null,
  lastSceneSummary: null
};

export const EMPTY_MIXER_SNAPSHOT: MixerSnapshot = {
  revision: 0,
  music: null,
  ambience: [],
  masterVolume: 1,
  lastStingerTrackId: null
};
