import type {
  PlaybackCommand,
  PlaybackState,
  SoundtrackDecision
} from "./domain";

export function createPlaybackPlan(
  currentState: PlaybackState,
  decision: SoundtrackDecision
): readonly PlaybackCommand[] {
  const musicCommands = createMusicCommands(currentState, decision);
  const ambienceCommands = createAmbienceCommands(currentState, decision);
  const stingerCommands = createStingerCommands(decision);
  return [...musicCommands, ...ambienceCommands, ...stingerCommands];
}

export function derivePlaybackState(
  currentState: PlaybackState,
  decision: SoundtrackDecision,
  nowEpochMs: number
): PlaybackState {
  const musicChanged = currentState.musicTrackId !== decision.musicTrackId;
  return {
    musicTrackId: decision.musicTrackId,
    ambienceTrackIds: [...decision.ambienceTrackIds],
    musicStartedAtEpochMs:
      decision.musicTrackId === null
        ? null
        : musicChanged
          ? nowEpochMs
          : currentState.musicStartedAtEpochMs,
    lastTension: decision.scene.tension,
    lastSceneSummary: `${decision.scene.location}｜${decision.scene.mood}｜${decision.scene.purpose}`
  };
}

function createMusicCommands(
  currentState: PlaybackState,
  decision: SoundtrackDecision
): readonly PlaybackCommand[] {
  if (currentState.musicTrackId === decision.musicTrackId) {
    return decision.musicTrackId === null
      ? []
      : [
          {
            type: "set_music_volume",
            trackId: decision.musicTrackId,
            targetVolume: decision.musicVolume
          }
        ];
  }
  if (decision.musicTrackId === null) {
    return currentState.musicTrackId === null
      ? []
      : [
          {
            type: "stop_music",
            trackId: currentState.musicTrackId,
            fadeSeconds: decision.fadeSeconds
          }
        ];
  }
  return [
    {
      type: "crossfade_music",
      fromTrackId: currentState.musicTrackId,
      toTrackId: decision.musicTrackId,
      fadeSeconds: decision.fadeSeconds,
      targetVolume: decision.musicVolume
    }
  ];
}

function createAmbienceCommands(
  currentState: PlaybackState,
  decision: SoundtrackDecision
): readonly PlaybackCommand[] {
  const removed: readonly PlaybackCommand[] = currentState.ambienceTrackIds
    .filter((trackId) => !decision.ambienceTrackIds.includes(trackId))
    .map((trackId) => ({
      type: "stop_ambience" as const,
      trackId,
      fadeSeconds: decision.fadeSeconds
    }));
  const retained: readonly PlaybackCommand[] = currentState.ambienceTrackIds
    .filter((trackId) => decision.ambienceTrackIds.includes(trackId))
    .map((trackId) => ({
      type: "set_ambience_volume" as const,
      trackId,
      targetVolume: decision.ambienceVolume
    }));
  const added: readonly PlaybackCommand[] = decision.ambienceTrackIds
    .filter((trackId) => !currentState.ambienceTrackIds.includes(trackId))
    .map((trackId) => ({
      type: "start_ambience" as const,
      trackId,
      fadeSeconds: decision.fadeSeconds,
      targetVolume: decision.ambienceVolume
    }));
  return [...removed, ...retained, ...added];
}

function createStingerCommands(decision: SoundtrackDecision): readonly PlaybackCommand[] {
  return decision.stingerTrackId === null
    ? []
    : [
        {
          type: "play_stinger",
          trackId: decision.stingerTrackId,
          targetVolume: decision.stingerVolume
        }
      ];
}
